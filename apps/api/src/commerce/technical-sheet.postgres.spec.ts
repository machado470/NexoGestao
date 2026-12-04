import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { ProductCatalogController, ProductCatalogService } from "./product-catalog";
import { TechnicalSheetController, TechnicalSheetService } from "./technical-sheet";
import { effectiveSheet } from "./product-content";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("technical sheet inheritance rules (ECOM-02)", () => {
  const parent = [{ name: "Material", value: "Cobre" }, { name: "Tensão", value: "750", unit: "V" }, { name: "Cor", value: "Várias" }, { name: "Norma", value: "NBR 0000" }];
  it("uses the parent as base, overrides in place by canonical name, appends own entries and hides variation axes", () => {
    const own = [{ name: "Comprimento", value: "100", unit: "m" }, { name: "TENSAO", value: "1000", unit: "V" }];
    const r = effectiveSheet(parent, own, ["cor"]);
    expect(r.items.map((i) => [i.name, i.value, i.unit, i.origin])).toEqual([
      ["Material", "Cobre", null, "INHERITED"],
      ["TENSAO", "1000", "V", "OVERRIDDEN"],
      ["Norma", "NBR 0000", null, "INHERITED"],
      ["Comprimento", "100", "m", "OWN"],
    ]);
    expect(r.items[1].inherited).toEqual({ name: "Tensão", value: "750", unit: "V" });
    expect(r.hidden).toEqual(["Cor"]);
  });
  it("keeps every entry as own without a parent and tolerates empty or malformed sheets", () => {
    expect(effectiveSheet(null, [{ name: "A", value: "1" }]).items.map((i) => i.origin)).toEqual(["OWN"]);
    expect(effectiveSheet({ not: "a list" }, null)).toEqual({ items: [], hidden: [] });
    expect(effectiveSheet([{ name: 1 }, null, { name: "Ok", value: "1" }], [])).toMatchObject({ items: [{ name: "Ok", origin: "INHERITED" }] });
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.SHEET_INHERITANCE_TEST_DATABASE_URL === url ? describe : describe.skip)("Technical sheet inheritance with isolated PostgreSQL (ECOM-02)", () => {
  let app: any, db: PrismaClient;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, body?: object, tenant = org, role = "ADMIN") => {
    const r = request(app.getHttpServer())[method]("/commerce/products/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
    return body ? r.send(body) : r;
  };
  const version = async (id: string) => (await db.inventoryProduct.findUniqueOrThrow({ where: { id } })).version;
  const sheetOf = async (id: string) => (await call("get", `${id}/technical-sheet`).expect(200)).body;
  const edit = async (id: string, technicalSheet: unknown) => call("post", `${id}/edit`, { expectedVersion: await version(id), technicalSheet });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    p.parent = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO", name: "Cabo", kind: "PARENT", currency: "BRL", technicalSheet: [{ name: "Material", value: "Cobre" }, { name: "Tensão", value: "750", unit: "V" }, { name: "Cor", value: "Várias" }] } });
    p.azul = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO-AZUL", name: "Cabo azul", kind: "VARIANT", parentId: p.parent.id, variant: "Azul", attributes: { Cor: "Azul" }, currency: "BRL" } });
    p.preto = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO-PRETO", name: "Cabo preto", kind: "VARIANT", parentId: p.parent.id, variant: "Preto", attributes: { Cor: "Preto" }, currency: "BRL" } });
    p.alien = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "X", name: "X", kind: "PARENT", currency: "BRL", technicalSheet: [{ name: "Segredo", value: "1" }] } });
    const module = await Test.createTestingModule({
      controllers: [ProductCatalogController, TechnicalSheetController],
      providers: [ProductCatalogService, TechnicalSheetService, { provide: PrismaService, useValue: db }],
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

  it("shows the inherited sheet without copying it into the variant", async () => {
    const r = await sheetOf(p.azul.id);
    expect(r.parent).toMatchObject({ sku: "CABO" });
    expect(r.items.map((i: any) => [i.name, i.origin])).toEqual([["Material", "INHERITED"], ["Tensão", "INHERITED"]]);
    expect(r.hiddenParentItems).toEqual(["Cor"]); // variation attribute wins
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.azul.id } })).technicalSheet).toBeNull();
    expect((await sheetOf(p.parent.id)).items.map((i: any) => i.origin)).toEqual(["OWN", "OWN", "OWN"]);
  });

  it("overrides by canonical name, keeps order and units, restores by removing the override", async () => {
    await edit(p.azul.id, [{ name: "tensao", value: "1000", unit: "V" }, { name: "Comprimento", value: "100", unit: "m" }]).then((r) => expect(r.status).toBe(201));
    const r = await sheetOf(p.azul.id);
    expect(r.items.map((i: any) => [i.name, i.value, i.unit, i.origin, i.inherited])).toEqual([
      ["Material", "Cobre", null, "INHERITED", null],
      ["tensao", "1000", "V", "OVERRIDDEN", { name: "Tensão", value: "750", unit: "V" }],
      ["Comprimento", "100", "m", "OWN", null],
    ]);
    // Parent changes reach variants without an override only.
    await edit(p.parent.id, [{ name: "Material", value: "Alumínio" }, { name: "Tensão", value: "450", unit: "V" }, { name: "Cor", value: "Várias" }]).then((r) => expect(r.status).toBe(201));
    expect((await sheetOf(p.azul.id)).items.slice(0, 2).map((i: any) => i.value)).toEqual(["Alumínio", "1000"]);
    expect((await sheetOf(p.preto.id)).items.map((i: any) => i.value)).toEqual(["Alumínio", "450"]);
    // Restore: the variant's own sheet without the override.
    await edit(p.azul.id, [{ name: "Comprimento", value: "100", unit: "m" }]).then((r) => expect(r.status).toBe(201));
    expect((await sheetOf(p.azul.id)).items.map((i: any) => [i.name, i.value, i.origin])).toEqual([
      ["Material", "Alumínio", "INHERITED"], ["Tensão", "450", "INHERITED"], ["Comprimento", "100", "OWN"],
    ]);
    // The variant still cannot use a variation attribute name; SKU and attributes untouched.
    await edit(p.azul.id, [{ name: "cor", value: "Azul" }]).then((r) => expect(r.status).toBe(400));
    expect(await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.azul.id } })).toMatchObject({ sku: "CABO-AZUL", attributes: { Cor: "Azul" } });
  });

  it("keeps the CSV contract: only the product's own entries are exported", async () => {
    const csv = (await call("get", "export").expect(200)).body.csv as string;
    const azul = csv.split("\r\n").find((l) => l.startsWith("CABO-AZUL;"))!;
    expect(azul).toContain("Comprimento: 100 [m]");
    expect(azul).not.toContain("Alumínio");
  });

  it("is ADMIN-only and isolated per organization", async () => {
    await call("get", `${p.alien.id}/technical-sheet`).expect(404);
    await call("get", `${p.azul.id}/technical-sheet`, undefined, foreign).expect(404);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await call("get", `${p.azul.id}/technical-sheet`, undefined, org, role).expect(403);
  });
});
