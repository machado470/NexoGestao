import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { PriceHistoryController, PriceHistoryService, priceAt } from "./price-history";
import { ProductCatalogController, ProductCatalogService } from "./product-catalog";
import { CommerceService } from "./commerce.service";
import { SalesOrdersService } from "./sales-orders";
import { PurchasesService } from "./purchases";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("priceAt (ECOM-06)", () => {
  const t = (iso: string) => new Date(iso);
  const revisions = [
    { priceCents: 1000, effectiveAt: t("2026-12-01T00:00:00Z"), sequence: 1 },
    { priceCents: 1200, effectiveAt: t("2026-12-05T00:00:00Z"), sequence: 2 },
    { priceCents: 1100, effectiveAt: t("2026-12-05T00:00:00Z"), sequence: 3 },
  ];
  it("returns the latest revision in effect, ties broken by sequence, null before the history", () => {
    expect(priceAt(revisions, t("2026-11-30T23:59:59Z"))).toBeNull();
    expect(priceAt(revisions, t("2026-12-02T00:00:00Z"))).toBe(1000);
    expect(priceAt([...revisions].reverse(), t("2026-12-05T00:00:00Z"))).toBe(1100);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.PRICE_HISTORY_TEST_DATABASE_URL === url ? describe : describe.skip)("Price history with isolated PostgreSQL (ECOM-06)", () => {
  let app: any, db: PrismaClient, commerce: CommerceService, catalog: ProductCatalogService, sales: SalesOrdersService, purchases: PurchasesService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer())[method]("/commerce/products/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const chain = (productId: string) =>
    db.productPriceRevision.findMany({ where: { orgId: org, productId }, orderBy: { sequence: "asc" } });
  const version = async (id: string) => (await db.inventoryProduct.findUniqueOrThrow({ where: { id } })).version;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    commerce = new CommerceService(db as any);
    catalog = new ProductCatalogService(db as any);
    sales = new SalesOrdersService(db as any, {} as any);
    purchases = new PurchasesService(db as any);
    const module = await Test.createTestingModule({
      controllers: [PriceHistoryController, ProductCatalogController],
      providers: [PriceHistoryService, ProductCatalogService, { provide: PrismaService, useValue: db }],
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
    for (const model of [
      "auditEvent", "stockMovement", "stockReservation", "salesOrderLine", "salesOrder", "productCostRevision", "purchaseReceiptLine",
      "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "productPriceRevision", "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent", "productImport",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, kind: "VARIANT" } });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("records creation, kit, import and variants, without duplicates on idempotent replays", async () => {
    const input = { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000 };
    p.cabo = await commerce.createProduct(org, input as any, actor);
    await commerce.createProduct(org, input as any, actor); // replay
    expect((await chain(p.cabo.id)).map((r) => [r.source, r.previousPriceCents, r.priceCents, r.actorUserId])).toEqual([["CREATED", null, 1000, actor]]);
    p.kit = await commerce.createKit(org, { sku: "KIT", name: "Kit", expectedCurrency: "BRL", saleCents: 2500, components: [{ sku: "CABO", quantity: 2 }] } as any, actor);
    expect((await chain(p.kit.id)).map((r) => [r.source, r.priceCents])).toEqual([["CREATED", 2500]]);
    const csv = "sku;nome;tipo;preco\nLUVA;Luva;pai;\nNOVO;Novo;simples;12,50";
    const preview = (await call("post", "import/preview").send({ csv }).expect(201)).body;
    await call("post", "import").send({ csv, entryKey: "imp-" + uuid(), expectedCurrency: "BRL", previewHash: preview.previewHash }).expect(201);
    const novo = await db.inventoryProduct.findUniqueOrThrow({ where: { orgId_sku: { orgId: org, sku: "NOVO" } } });
    expect((await chain(novo.id)).map((r) => [r.source, r.priceCents])).toEqual([["IMPORTED", 1250]]);
    const parent = await db.inventoryProduct.findUniqueOrThrow({ where: { orgId_sku: { orgId: org, sku: "LUVA" } } });
    expect(await chain(parent.id)).toEqual([]); // parents have no price
    await catalog.generateVariants(org, parent.id, { expectedCurrency: "BRL", axes: [{ name: "Tamanho", values: ["P", "M"] }], costCents: 100, saleCents: 990 } as any, actor);
    await catalog.generateVariants(org, parent.id, { expectedCurrency: "BRL", axes: [{ name: "Tamanho", values: ["P", "M"] }], costCents: 100, saleCents: 990 } as any, actor);
    const variants = await db.productPriceRevision.findMany({ where: { orgId: org, product: { parentId: parent.id } } });
    expect(variants.map((r) => [r.source, r.priceCents])).toEqual([["VARIANTS", 990], ["VARIANTS", 990]]);
  });

  it("chains manual edits atomically with the audit event and keeps sale prices historical", async () => {
    const supplier = await db.supplier.create({ data: { orgId: org, name: "Fornecedor fictício" } });
    const po = await purchases.create(org, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: p.cabo.id, quantity: 10, unitCostCents: 400 }] } as any);
    await purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity: 10 }] } as any);
    const early = await sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cabo.id, quantity: 1 }] } as any);
    await call("post", `${p.cabo.id}/edit`).send({ expectedVersion: await version(p.cabo.id), saleCents: 1300 }).expect(201);
    await call("post", `${p.cabo.id}/edit`).send({ expectedVersion: await version(p.cabo.id), name: "Cabo 2,5 mm" }).expect(201); // price unchanged
    const late = await sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cabo.id, quantity: 1 }] } as any);
    expect(early.lines[0].unitPriceCents).toBe(1000);
    expect(late.lines[0].unitPriceCents).toBe(1300);
    const revisions = await chain(p.cabo.id);
    expect(revisions.map((r) => [r.source, r.previousPriceCents, r.priceCents])).toEqual([["CREATED", null, 1000], ["MANUAL_EDIT", 1000, 1300]]);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: p.cabo.id, action: "INVENTORY_PRODUCT_UPDATED" }, orderBy: { createdAt: "asc" } });
    expect((audit.metadata as any).changes.saleCents).toEqual({ before: 1000, after: 1300 });
    expect((await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: early.id } })).unitPriceCents).toBe(1000);
  });

  it("serializes concurrent edits: one price wins per version and the chain stays consistent", async () => {
    const v = await version(p.cabo.id);
    const attempts = await Promise.all([1400, 1500, 1600].map((saleCents) => call("post", `${p.cabo.id}/edit`).send({ expectedVersion: v, saleCents })));
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const winner = attempts.find((r) => r.status === 201)!.body.saleCents;
    const revisions = await chain(p.cabo.id);
    for (let i = 1; i < revisions.length; i++) expect(revisions[i].previousPriceCents).toBe(revisions[i - 1].priceCents);
    expect(revisions.at(-1)!.priceCents).toBe(winner);
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).saleCents).toBe(winner);
  });

  it("refuses price changes without history, edits of revisions and backdated or scheduled revisions", async () => {
    const before = (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).saleCents;
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "saleCents" = "saleCents" + 1 WHERE id = ${p.cabo.id}`).rejects.toThrow(/sem revisão/);
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).saleCents).toBe(before);
    const first = (await chain(p.cabo.id))[0];
    await expect(db.$executeRaw`UPDATE "ProductPriceRevision" SET "priceCents" = 1 WHERE id = ${first.id}`).rejects.toThrow(/não podem ser alteradas/);
    // The application cannot choose the effective date: past and future values are replaced by the commit time.
    const now = Date.now();
    const backdated = await db.$transaction(async (tx) => {
      const r = await tx.productPriceRevision.create({
        data: { orgId: org, productId: p.cabo.id, priceCents: before + 50, previousPriceCents: before, source: "MANUAL_EDIT", effectiveAt: new Date("2020-01-01T00:00:00Z"), createdAt: new Date("2020-01-01T00:00:00Z") },
      });
      await tx.inventoryProduct.update({ where: { id: p.cabo.id }, data: { saleCents: before + 50 } });
      return r;
    });
    expect(Math.abs(backdated.effectiveAt.getTime() - now)).toBeLessThan(60_000);
    expect(backdated.effectiveAt.getTime()).toBe(backdated.createdAt.getTime());
  });

  it("serves the history and the price at a date only to ADMIN of the same organization", async () => {
    const created = (await chain(p.cabo.id))[0].effectiveAt;
    const body = (await call("get", `${p.cabo.id}/prices?at=${encodeURIComponent(new Date(created.getTime() - 1000).toISOString())}`).expect(200)).body;
    expect(body).toMatchObject({ tracked: true, historyStartsAt: created.toISOString(), priceAt: { priceCents: null } });
    expect(body.revisions.at(-1)).toMatchObject({ source: "CREATED", sourceLabel: "Cadastro do produto", priceCents: 1000 });
    const current = (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).saleCents;
    expect((await call("get", `${p.cabo.id}/prices?at=${new Date().toISOString()}`).expect(200)).body.priceAt.priceCents).toBe(current);
    await call("get", `${p.cabo.id}/prices?at=ontem`).expect(400);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await call("get", `${p.cabo.id}/prices`, role).expect(403);
    await call("get", `${p.cabo.id}/prices`, "ADMIN", foreign).expect(404);
    const parent = await db.inventoryProduct.findUniqueOrThrow({ where: { orgId_sku: { orgId: org, sku: "LUVA" } } });
    expect((await call("get", `${parent.id}/prices`).expect(200)).body).toMatchObject({ tracked: false, revisions: [] });
  });
});
