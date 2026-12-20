import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { ProductCatalogController, ProductCatalogService, combinations, csvCell, parseCsv, parseMoneyCell } from "./product-catalog";
import { PrismaService } from "../prisma/prisma.service";
import { SalesOrdersService } from "./sales-orders";
import { PurchasesService } from "./purchases";
import { CommerceService } from "./commerce.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("CSV helpers", () => {
  it("parses quotes, escaped quotes, BOM, CRLF and detects the delimiter", () => {
    expect(parseCsv('﻿sku;nome\r\nA;"Cabo; 2,5 ""flex"""\r\n\r\n')).toEqual([["sku", "nome"], ["A", 'Cabo; 2,5 "flex"']]);
    expect(parseCsv("sku,nome\nA,B")).toEqual([["sku", "nome"], ["A", "B"]]);
    expect(() => parseCsv('sku;nome\nA;"aberto')).toThrow("aspas");
  });
  it("neutralizes spreadsheet formulas on export", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+55 11")).toBe("'+55 11");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@SUM")).toBe("'@SUM");
    expect(csvCell("Cabo; flex")).toBe('"Cabo; flex"');
    expect(csvCell(12)).toBe("12");
  });
  it("parses Brazilian and dotted money", () => {
    expect(parseMoneyCell("1.234,56")).toBe(123456);
    expect(parseMoneyCell("R$ 12,3")).toBe(1230);
    expect(parseMoneyCell("12.50")).toBe(1250);
    expect(parseMoneyCell("")).toBe(0);
    expect(parseMoneyCell("12,345")).toBeNull();
    expect(parseMoneyCell("-1")).toBeNull();
    expect(parseMoneyCell("99999999999")).toBeNull();
  });
  it("builds every combination in order", () => {
    expect(combinations([{ name: "Cor", values: ["Azul", "Preto"] }, { name: "Tensão", values: ["110V", "220V"] }])).toHaveLength(4);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.PRODUCT_CATALOG_TEST_DATABASE_URL === url ? describe : describe.skip)("Product import and variants with isolated PostgreSQL (ECOM-02)", () => {
  let app: any, db: PrismaClient;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const api = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer())[method]("/commerce/products/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const header = "sku;nome;tipo;sku_pai;variacao;codigo_barras;estoque_minimo;custo;preco";
  const valid = [
    header,
    "FIO-10;Fio 10mm;simples;;;789000000001;5;12,50;25,00",
    "LUVA;Luva de proteção;pai;;;;;;",
    "LUVA-P;Luva P;variacao;LUVA;P;;2;3,00;9,90",
    "LUVA-G;Luva G;variacao;LUVA;G;;2;3,00;9,90",
  ].join("\n");
  const preview = async (csv: string, tenant = org) => (await api("post", "import/preview", "ADMIN", tenant).send({ csv }).expect(201)).body;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [
        { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
        { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
      ],
    });
    await db.inventoryProduct.create({ data: { orgId: org, sku: "EXISTE", name: "Existente", currency: "BRL", costCents: 100, saleCents: 200, onHand: 7 } });
    await db.inventoryProduct.create({ data: { orgId: foreign, sku: "LUVA", name: "Luva B", kind: "PARENT", currency: "BRL" } });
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
    await db.auditEvent.deleteMany({ where });
    await db.stockReservation.deleteMany({ where });
    await db.serviceOrder.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.supplier.deleteMany({ where });
    await db.productImport.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, kind: "VARIANT" } });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("guards roles and authentication", async () => {
    await request(app.getHttpServer()).get("/commerce/products/export").expect(401);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
      await api("post", "import/preview", role).send({ csv: valid }).expect(403);
      await api("get", "export", role).expect(403);
    }
  });

  it("previews without writing and reports every row error", async () => {
    const bad = [
      header,
      "ok-1;Produto ok;simples;;;;0;1,00;2,00",
      "ok-1;Duplicado;simples;;;;0;1,00;2,00",
      "sku inválido;X;simples;;;;0;1;1",
      "V1;Variação órfã;variacao;NAO-EXISTE;Azul;;0;1;1",
      "K1;Kit;kit;;;;0;1;1",
      "P1;Pai com preço;pai;;;;0;1,00;2,00",
      "M1;Dinheiro ruim;simples;;;;0;12,345;1",
      "EXISTE;Outro nome;simples;;;;0;1,00;2,00",
      "=CMD;Injeção;simples;;;;0;1;1",
    ].join("\n");
    const before = await db.inventoryProduct.count({ where: { orgId: org } });
    const result = await preview(bad);
    expect(result.summary).toEqual({ total: 9, new: 1, unchanged: 0, errors: 8 });
    expect(result.rows.find((r: any) => r.line === 3).errors[0]).toContain("repetido");
    expect(result.rows.find((r: any) => r.sku === "V1").errors[0]).toContain("pai não encontrado");
    expect(result.rows.find((r: any) => r.sku === "EXISTE").errors[0]).toContain("não altera produtos existentes");
    expect(result.balancesImported).toBe(false);
    expect(await db.inventoryProduct.count({ where: { orgId: org } })).toBe(before);
    await api("post", "import/preview").send({ csv: "sku;nome;saldo_inicial\nA;B;10" }).expect(400);
    await api("post", "import/preview").send({ csv: [header, ...Array.from({ length: 501 }, (_, i) => `S${i};Produto ${i};simples;;;;0;1;1`)].join("\n") }).expect(400);
    // Applying a file with errors is rejected as a whole.
    await api("post", "import")
      .send({ csv: bad, entryKey: "imp-" + uuid(), expectedCurrency: "BRL", previewHash: result.previewHash })
      .expect(400);
    expect(await db.inventoryProduct.count({ where: { orgId: org } })).toBe(before);
  });

  it("applies once, all or nothing, only the reviewed file and never balances", async () => {
    const reviewed = await preview(valid);
    expect(reviewed.summary).toEqual({ total: 4, new: 4, unchanged: 0, errors: 0 });
    const body = { csv: valid, entryKey: "imp-" + uuid(), expectedCurrency: "BRL", previewHash: reviewed.previewHash };
    // A different file with the reviewed hash is refused.
    await api("post", "import").send({ ...body, csv: valid + "\nOUTRO;Outro;simples;;;;0;1;1" }).expect(409);
    const replays = await Promise.all([1, 2, 3].map(() => api("post", "import").send(body)));
    expect(replays.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(replays.map((r) => r.body.id)).size).toBe(1);
    expect(replays[0].body).toMatchObject({ rowCount: 4, createdCount: 4, unchangedCount: 0 });
    const luva = await db.inventoryProduct.findFirstOrThrow({ where: { orgId: org, sku: "LUVA-P" }, include: { parent: true } });
    expect(luva).toMatchObject({ kind: "VARIANT", variant: "P", onHand: 0, reservedQuantity: 0, costCents: 300, saleCents: 990 });
    expect(luva.parent?.sku).toBe("LUVA");
    // Re-importing the same content reports unchanged rows and creates nothing.
    const again = await preview(valid);
    expect(again.summary).toEqual({ total: 4, new: 0, unchanged: 4, errors: 0 });
    const second = (await api("post", "import").send({ ...body, entryKey: "imp-" + uuid(), previewHash: again.previewHash }).expect(201)).body;
    expect(second).toMatchObject({ createdCount: 0, unchangedCount: 4 });
    await api("post", "import").send({ ...body, entryKey: body.entryKey, csv: valid + "\n", previewHash: again.previewHash }).expect(201);
    // Tenant isolation: the foreign organization's LUVA parent is not ours and vice versa.
    expect((await preview("sku;nome;tipo;sku_pai;variacao\nLUVA-X;Luva X;variacao;LUVA;X", foreign)).summary.errors).toBe(0);
    expect(await db.inventoryProduct.count({ where: { orgId: foreign } })).toBe(1);
  });

  it("exports with neutralized formulas and the same columns used to import", async () => {
    await db.inventoryProduct.create({ data: { orgId: org, sku: "FORMULA", name: "=HYPERLINK(\"http://x\")", currency: "BRL" } });
    const { csv, filename } = (await api("get", "export").expect(200)).body;
    expect(filename).toBe("produtos.csv");
    expect(csv.startsWith("﻿sku;nome;tipo;sku_pai;variacao")).toBe(true);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toContain(";=HYPERLINK");
    expect(csv.indexOf("LUVA;Luva de proteção;pai")).toBeLessThan(csv.indexOf("LUVA-P;"));
    expect((await api("get", "export", "ADMIN", foreign).expect(200)).body.csv).not.toContain("FIO-10");
  });

  it("generates variant combinations idempotently and atomically", async () => {
    const parent = await db.inventoryProduct.create({ data: { orgId: org, sku: "CAMISA", name: "Camisa", kind: "PARENT", currency: "BRL" } });
    const body = {
      expectedCurrency: "BRL", costCents: 1000, saleCents: 2500, minQuantity: 1,
      axes: [{ name: "Cor", values: ["Azul", "Preto"] }, { name: "Tamanho", values: ["P", "M"] }],
    };
    const first = (await api("post", `${parent.id}/variants`).send(body).expect(201)).body;
    expect(first.created.sort()).toEqual(["CAMISA-AZUL-M", "CAMISA-AZUL-P", "CAMISA-PRETO-M", "CAMISA-PRETO-P"]);
    const variant = await db.inventoryProduct.findFirstOrThrow({ where: { orgId: org, sku: "CAMISA-AZUL-P" } });
    expect(variant).toMatchObject({ kind: "VARIANT", parentId: parent.id, variant: "Azul / P", attributes: { Cor: "Azul", Tamanho: "P" }, onHand: 0 });
    // Adding a value creates only the new combinations; concurrent calls do not duplicate.
    const more = { ...body, axes: [{ name: "Cor", values: ["Azul", "Preto", "Branco"] }, body.axes[1]] };
    const racing = await Promise.all([1, 2].map(() => api("post", `${parent.id}/variants`).send(more)));
    expect(racing.map((r) => r.status)).toEqual([201, 201]);
    expect(await db.inventoryProduct.count({ where: { orgId: org, parentId: parent.id } })).toBe(6);
    // A generated SKU already used by another product rejects the whole generation.
    await db.inventoryProduct.create({ data: { orgId: org, sku: "CAMISA-VERDE-P", name: "Outro", currency: "BRL" } });
    await api("post", `${parent.id}/variants`).send({ ...body, axes: [{ name: "Cor", values: ["Verde", "Roxo"] }, body.axes[1]] }).expect(409);
    expect(await db.inventoryProduct.count({ where: { orgId: org, parentId: parent.id } })).toBe(6);
    // Limits, invalid parents and other tenants.
    await api("post", `${parent.id}/variants`).send({ ...body, axes: [{ name: "A", values: Array.from({ length: 11 }, (_, i) => `a${i}`) }, { name: "B", values: Array.from({ length: 10 }, (_, i) => `b${i}`) }] }).expect(400);
    await api("post", `${parent.id}/variants`).send({ ...body, axes: [{ name: "Cor", values: ["X"] }, { name: "cor", values: ["Y"] }] }).expect(400);
    await api("post", `${parent.id}/variants`, "ADMIN", foreign).send(body).expect(404);
    const simple = await db.inventoryProduct.findFirstOrThrow({ where: { orgId: org, sku: "FIO-10" } });
    await api("post", `${simple.id}/variants`).send(body).expect(404);
    await expect(db.inventoryProduct.update({ where: { id: simple.id }, data: { attributes: { Cor: "Azul" } } })).rejects.toThrow();
  });

  it("edits catalog data with optimistic concurrency and audit, never SKU or type (ECOM-01)", async () => {
    const product = await db.inventoryProduct.create({ data: { orgId: org, sku: "EDITAVEL", name: "Editável", currency: "BRL", costCents: 100, saleCents: 300, onHand: 5 } });
    // Immutable fields are rejected by the contract.
    await api("post", `${product.id}/edit`).send({ expectedVersion: 0, sku: "OUTRO" }).expect(400);
    await api("post", `${product.id}/edit`).send({ expectedVersion: 0, onHand: 999 }).expect(400);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await api("post", `${product.id}/edit`, role).send({ expectedVersion: 0, name: "X" }).expect(403);
    await api("post", `${product.id}/edit`, "ADMIN", foreign).send({ expectedVersion: 0, name: "Invasor" }).expect(404);
    // Two editors starting from the same version: exactly one wins.
    const race = await Promise.all(
      ["Nome A", "Nome B"].map((name) => api("post", `${product.id}/edit`).send({ expectedVersion: 0, name, saleCents: 350 })),
    );
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    const saved = await db.inventoryProduct.findUniqueOrThrow({ where: { id: product.id } });
    expect(saved).toMatchObject({ sku: "EDITAVEL", kind: "SIMPLE", version: 1, saleCents: 350, onHand: 5 });
    const audit = await db.auditEvent.findMany({ where: { orgId: org, entityId: product.id } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "INVENTORY_PRODUCT_UPDATED", actorUserId: actor, context: "EDITAVEL" });
    expect((audit[0].metadata as any).changes.saleCents).toEqual({ before: 300, after: 350 });
    // No-op edit does not bump the version nor write audit.
    await api("post", `${product.id}/edit`).send({ expectedVersion: 1, saleCents: 350 }).expect(201);
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { id: product.id } })).version).toBe(1);
    // Parent rules.
    const parent = await db.inventoryProduct.findFirstOrThrow({ where: { orgId: org, sku: "LUVA" } });
    await api("post", `${parent.id}/edit`).send({ expectedVersion: parent.version, saleCents: 100 }).expect(400);
  });

  it("refuses to deactivate products with commitments and blocks inactive products in new operations (ECOM-01)", async () => {
    const reserved = await db.inventoryProduct.create({ data: { orgId: org, sku: "RESERVADO", name: "Reservado", currency: "BRL", onHand: 5, saleCents: 100 } });
    const customer = await db.customer.create({ data: { orgId: org, name: "Cliente", phone: "11900000006" } });
    const os = await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: "O.S." } });
    const commerce = new CommerceService(db as any);
    await commerce.reserve(org, actor, { entryKey: "res-" + uuid(), productId: reserved.id, serviceOrderId: os.id, quantity: 2 } as any);
    const blocked = await api("post", `${reserved.id}/edit`).send({ expectedVersion: 0, active: false }).expect(409);
    expect(blocked.body.message).toContain("2 unidade(s) reservada(s)");
    // Parent with active variants cannot be deactivated before them.
    const parent = await db.inventoryProduct.findFirstOrThrow({ where: { orgId: org, sku: "LUVA" } });
    await api("post", `${parent.id}/edit`).send({ expectedVersion: parent.version, active: false }).expect(409);
    // A free product is deactivated and then refused by every new operation, but stays visible.
    const free = await db.inventoryProduct.create({ data: { orgId: org, sku: "LIVRE", name: "Livre", currency: "BRL", onHand: 5, saleCents: 100 } });
    await api("post", `${free.id}/edit`).send({ expectedVersion: 0, active: false }).expect(201);
    const sales = new SalesOrdersService(db as any, {} as any);
    await expect(
      sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: free.id, quantity: 1 }] } as any),
    ).rejects.toThrow("ativos");
    const supplier = await db.supplier.create({ data: { orgId: org, name: "Fornecedor" } });
    await expect(
      new PurchasesService(db as any).create(org, actor, {
        entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: free.id, quantity: 1, unitCostCents: 1 }],
      } as any),
    ).rejects.toThrow("ativos");
    await expect(
      commerce.reserve(org, actor, { entryKey: "res-" + uuid(), productId: free.id, serviceOrderId: os.id, quantity: 1 } as any),
    ).rejects.toThrow("inativo");
    expect(await db.inventoryProduct.findUniqueOrThrow({ where: { id: free.id } })).toMatchObject({ active: false, onHand: 5, version: 1 });
    // Reactivation works.
    await api("post", `${free.id}/edit`).send({ expectedVersion: 1, active: true }).expect(201);
  });
});
