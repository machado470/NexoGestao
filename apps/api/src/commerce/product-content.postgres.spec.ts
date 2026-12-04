import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { ProductCatalogController, ProductCatalogService } from "./product-catalog";
import { CommerceService } from "./commerce.service";
import { contentValue, normalizeSheet, sheetFromCsv, sheetToCsv, unsafeTextReason } from "./product-content";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("product content rules (ECOM-02)", () => {
  it("accepts plain text and refuses markup, script URLs and control characters", () => {
    for (const ok of ["Cabo flexível > 10 A", "Tensão < 250 V", "Linha 1\nLinha 2", "Preço: 3 x R$ 10,00"]) expect(unsafeTextReason(ok)).toBeNull();
    for (const bad of ["<script>alert(1)</script>", "<b>negrito</b>", "texto <!-- comentário -->", "<img src=x onerror=alert(1)>", "javascript:alert(1)", "a\u0000b"]) {
      expect(unsafeTextReason(bad)).not.toBeNull();
    }
    expect(contentValue("seoTitle", "  ")).toBeNull();
    expect(contentValue("seoTitle", undefined)).toBeUndefined();
    expect(() => contentValue("seoTitle", "x".repeat(71))).toThrow(/até 70/);
    expect(() => contentValue("seoTitle", "linha 1\nlinha 2")).toThrow(/única linha/);
    expect(() => contentValue("description", "<p>oi</p>")).toThrow(/HTML/);
  });

  it("validates the technical sheet and keeps it apart from variation attributes", () => {
    expect(normalizeSheet([{ name: " Tensão ", value: " 220 ", unit: "V" }, { name: "Material", value: "Cobre", unit: "" }])).toEqual([
      { name: "Tensão", value: "220", unit: "V" }, { name: "Material", value: "Cobre" },
    ]);
    expect(normalizeSheet([])).toBeNull();
    expect(() => normalizeSheet([{ name: "Cor", value: "a" }, { name: "cor", value: "b" }])).toThrow(/repetido/);
    expect(() => normalizeSheet([{ name: "Tensão", value: "220" }], ["Tensão"])).toThrow(/atributo da variação/);
    expect(() => normalizeSheet([{ name: "A|B", value: "1" }])).toThrow(/caracteres/);
    expect(() => normalizeSheet(Array.from({ length: 51 }, (_, i) => ({ name: `N${i}`, value: "v" })))).toThrow(/até 50/);
    expect(() => normalizeSheet([{ name: "Nota", value: "<script>" }])).toThrow(/HTML/);
  });

  it("round-trips the CSV format", () => {
    const sheet = [{ name: "Tensão", value: "220", unit: "V" }, { name: "Material", value: "Cobre" }];
    const cell = sheetToCsv(sheet);
    expect(cell).toBe("Tensão: 220 [V] | Material: Cobre");
    expect(sheetFromCsv(cell)).toEqual({ items: [{ name: "Tensão", value: "220", unit: "V" }, { name: "Material", value: "Cobre", unit: null }], error: null });
    expect(sheetFromCsv("")).toEqual({ items: null, error: null });
    expect(sheetFromCsv("sem dois pontos").error).toMatch(/Ficha técnica inválida/);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.PRODUCT_CONTENT_TEST_DATABASE_URL === url ? describe : describe.skip)("Product content and technical sheet with isolated PostgreSQL (ECOM-02)", () => {
  let app: any, db: PrismaClient, commerce: CommerceService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, body?: object, tenant = org) => {
    const r = request(app.getHttpServer())[method]("/commerce/products/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", "ADMIN");
    return body ? r.send(body) : r;
  };
  const version = async (id: string) => (await db.inventoryProduct.findUniqueOrThrow({ where: { id } })).version;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    commerce = new CommerceService(db as any);
    const module = await Test.createTestingModule({
      controllers: [ProductCatalogController],
      providers: [ProductCatalogService, { provide: PrismaService, useValue: db }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          if (!req.headers["x-test-actor"]) throw new UnauthorizedException();
          req.user = { sub: req.headers["x-test-actor"], orgId: req.headers["x-test-org"], role: req.headers["x-test-role"] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    for (const model of ["auditEvent", "productCostRevision", "productPriceRevision", "productImport"]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, kind: "VARIANT" } });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("creates with content and sheet, idempotently", async () => {
    const input = {
      sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000,
      shortDescription: "Cabo flexível fictício", technicalSheet: [{ name: "Tensão", value: "750", unit: "V" }],
    };
    p.cabo = await commerce.createProduct(org, input as any, actor);
    expect(p.cabo).toMatchObject({ shortDescription: "Cabo flexível fictício", description: null, technicalSheet: [{ name: "Tensão", value: "750", unit: "V" }] });
    expect((await commerce.createProduct(org, input as any, actor)).id).toBe(p.cabo.id); // replay with the same sheet
    await expect(commerce.createProduct(org, { ...input, sku: "OUTRO", description: "<script>x</script>" } as any, actor)).rejects.toThrow(/HTML/);
  });

  it("edits content and sheet with audit, clears them, and refuses unsafe or oversized text", async () => {
    const sheet = [{ name: "Tensão", value: "750", unit: "V" }, { name: "Seção", value: "2,5", unit: "mm²" }, { name: "Material", value: "Cobre" }];
    const edited = (await call("post", `${p.cabo.id}/edit`, {
      expectedVersion: await version(p.cabo.id), description: "Cabo para instalações.\nUso residencial.", additionalInfo: "Rolo de 100 m.",
      seoTitle: "Cabo flexível 2,5 mm", seoDescription: "Cabo fictício para testes.", technicalSheet: sheet,
    }).expect(201)).body;
    expect(edited.technicalSheet.map((i: any) => i.name)).toEqual(["Tensão", "Seção", "Material"]); // order kept
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: p.cabo.id, action: "INVENTORY_PRODUCT_UPDATED" } });
    expect(Object.keys((audit.metadata as any).changes).sort()).toEqual(["additionalInfo", "description", "seoDescription", "seoTitle", "technicalSheet"]);
    // Reordering is a change; the same order is not.
    const reordered = [sheet[2], sheet[0], sheet[1]];
    expect((await call("post", `${p.cabo.id}/edit`, { expectedVersion: await version(p.cabo.id), technicalSheet: reordered }).expect(201)).body.technicalSheet[0].name).toBe("Material");
    const v = await version(p.cabo.id);
    await call("post", `${p.cabo.id}/edit`, { expectedVersion: v, technicalSheet: reordered }).expect(201);
    expect(await version(p.cabo.id)).toBe(v);
    for (const bad of [
      { description: "<b>oi</b>" }, { seoTitle: "x".repeat(71) }, { shortDescription: "javascript:alert(1)" },
      { technicalSheet: [{ name: "A", value: "1" }, { name: "a", value: "2" }] }, { technicalSheet: [{ name: "", value: "1" }] },
    ]) await call("post", `${p.cabo.id}/edit`, { expectedVersion: await version(p.cabo.id), ...bad }).expect(400);
    const cleared = (await call("post", `${p.cabo.id}/edit`, { expectedVersion: await version(p.cabo.id), description: "", technicalSheet: null }).expect(201)).body;
    expect(cleared).toMatchObject({ description: null, technicalSheet: null, seoTitle: "Cabo flexível 2,5 mm" });
  });

  it("supports parents and variants, keeping variation attributes out of the sheet", async () => {
    const parent = await db.inventoryProduct.create({ data: { orgId: org, sku: "LUVA", name: "Luva", kind: "PARENT", currency: "BRL" } });
    await call("post", `${parent.id}/edit`, { expectedVersion: 0, shortDescription: "Família de luvas", technicalSheet: [{ name: "Material", value: "Nitrílica" }] }).expect(201);
    const variant = await db.inventoryProduct.create({ data: { orgId: org, sku: "LUVA-P", name: "Luva P", kind: "VARIANT", parentId: parent.id, variant: "P", attributes: { Tamanho: "P" }, currency: "BRL" } });
    expect((await call("post", `${variant.id}/edit`, { expectedVersion: 0, technicalSheet: [{ name: "tamanho", value: "P" }] }).expect(400)).body.message).toMatch(/atributo da variação/);
    await call("post", `${variant.id}/edit`, { expectedVersion: 0, technicalSheet: [{ name: "Comprimento", value: "24", unit: "cm" }] }).expect(201);
  });

  it("imports and exports content columns, keeping older files compatible", async () => {
    const legacy = "sku;nome;preco\nANTIGO;Arquivo antigo;5,00";
    const lp = (await call("post", "import/preview", { csv: legacy }).expect(201)).body;
    expect(lp.summary).toMatchObject({ new: 1, errors: 0 });
    const header = "sku;nome;descricao_curta;seo_titulo;ficha_tecnica";
    const bad = (await call("post", "import/preview", { csv: `${header}\nN1;Novo 1;<i>x</i>;;\nN2;Novo 2;;;sem formato\nN3;Novo 3;;;A: 1 | a: 2` }).expect(201)).body;
    expect(bad.rows.map((r: any) => r.errors.join(" "))).toEqual([expect.stringMatching(/HTML/), expect.stringMatching(/Ficha técnica inválida/), expect.stringMatching(/repetido/)]);
    const csv = `${header}\nN1;Novo 1;Resumo fictício;Título SEO;Tensão: 127 [V] | Cor: Branco`;
    const preview = (await call("post", "import/preview", { csv }).expect(201)).body;
    await call("post", "import", { csv, entryKey: "imp-" + uuid(), expectedCurrency: "BRL", previewHash: preview.previewHash }).expect(201);
    const created = await db.inventoryProduct.findUniqueOrThrow({ where: { orgId_sku: { orgId: org, sku: "N1" } } });
    expect(created).toMatchObject({ shortDescription: "Resumo fictício", seoTitle: "Título SEO", technicalSheet: [{ name: "Tensão", value: "127", unit: "V" }, { name: "Cor", value: "Branco" }] });
    expect((await call("post", "import/preview", { csv }).expect(201)).body.summary).toMatchObject({ unchanged: 1, errors: 0 });
    const exported = (await call("get", "export").expect(200)).body.csv as string;
    expect(exported.split("\r\n")[0]).toContain(";descricao_curta;descricao;informacoes_complementares;seo_titulo;seo_descricao;ficha_tecnica;saldo_vendavel");
    expect(exported.split("\r\n").find((l) => l.startsWith("N1;"))).toContain(";Resumo fictício;;;Título SEO;;Tensão: 127 [V] | Cor: Branco;");
  });

  it("enforces limits in the database and isolates organizations", async () => {
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "seoTitle" = ${"x".repeat(71)} WHERE id = ${p.cabo.id}`).rejects.toThrow(/content_check/);
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "seoTitle" = '' WHERE id = ${p.cabo.id}`).rejects.toThrow(/content_check/);
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "technicalSheet" = '{"a":1}'::jsonb WHERE id = ${p.cabo.id}`).rejects.toThrow(/technical_sheet_check/);
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "technicalSheet" = '[]'::jsonb WHERE id = ${p.cabo.id}`).rejects.toThrow(/technical_sheet_check/);
    await call("post", `${p.cabo.id}/edit`, { expectedVersion: await version(p.cabo.id), description: "Invasão" }, foreign).expect(404);
  });
});
