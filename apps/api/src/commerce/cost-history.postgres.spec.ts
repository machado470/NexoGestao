import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { CostHistoryController, CostHistoryService, costAt } from "./cost-history";
import { CommerceService } from "./commerce.service";
import { SalesOrdersService } from "./sales-orders";
import { PurchasesService } from "./purchases";
import { ProductCatalogService } from "./product-catalog";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("costAt", () => {
  const t = (iso: string) => new Date(iso);
  const revisions = [
    { costCents: 100, effectiveAt: t("2026-11-01T00:00:00Z"), sequence: 1 },
    { costCents: 150, effectiveAt: t("2026-11-10T00:00:00Z"), sequence: 2 },
    { costCents: 120, effectiveAt: t("2026-11-10T00:00:00Z"), sequence: 3 },
  ];
  it("returns the latest revision in effect, ties broken by sequence, null before history", () => {
    expect(costAt(revisions, t("2026-10-31T23:59:59Z"))).toBeNull();
    expect(costAt(revisions, t("2026-11-05T00:00:00Z"))).toBe(100);
    expect(costAt(revisions, t("2026-11-10T00:00:00Z"))).toBe(120);
    expect(costAt([...revisions].reverse(), t("2026-12-01T00:00:00Z"))).toBe(120);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.COST_HISTORY_TEST_DATABASE_URL === url ? describe : describe.skip)("Cost history with isolated PostgreSQL (ECOM-06)", () => {
  let app: any, db: PrismaClient;
  const org = uuid(), foreign = uuid(), actor = uuid();
  let commerce: CommerceService, sales: SalesOrdersService, purchases: PurchasesService, catalog: ProductCatalogService;
  let product: any, supplier: any;
  const api = (path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer()).get("/commerce/products/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const revisions = () => db.productCostRevision.findMany({ where: { orgId: org, productId: product.id }, orderBy: { sequence: "asc" } });
  const cost = async () => (await db.inventoryProduct.findUniqueOrThrow({ where: { id: product.id } })).costCents;
  const receive = async (quantity: number, unitCostCents: number) => {
    const po = await purchases.create(org, actor, {
      entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: product.id, quantity, unitCostCents }],
    } as any);
    return purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [
        { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
        { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
      ],
    });
    commerce = new CommerceService(db as any);
    sales = new SalesOrdersService(db as any, {} as any);
    purchases = new PurchasesService(db as any);
    catalog = new ProductCatalogService(db as any);
    supplier = await db.supplier.create({ data: { orgId: org, name: "Fornecedor" } });
    const module = await Test.createTestingModule({
      controllers: [CostHistoryController],
      providers: [CostHistoryService, { provide: PrismaService, useValue: db }],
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
    await db.stockMovement.deleteMany({ where });
    await db.productCostRevision.deleteMany({ where });
    await db.stockReservation.deleteMany({ where });
    await db.salesOrderLine.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.purchaseReceiptLine.deleteMany({ where });
    await db.purchaseReceipt.deleteMany({ where });
    await db.purchaseOrderLine.deleteMany({ where });
    await db.purchaseOrder.deleteMany({ where });
    await db.supplierProduct.deleteMany({ where });
    await db.supplier.deleteMany({ where });
    await db.kitCompositionRevisionComponent.deleteMany({ where });
    await db.kitCompositionRevision.deleteMany({ where });
    await db.inventoryKitComponent.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("records creation, receipts and edits as a consistent chain while sales keep their historical cost", async () => {
    product = await commerce.createProduct(org, { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 1000, saleCents: 3000 } as any, actor);
    // Idempotent replay of creation does not add a revision.
    await commerce.createProduct(org, { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 1000, saleCents: 3000 } as any, actor);
    expect((await revisions()).map((r) => [r.source, r.previousCostCents, r.costCents])).toEqual([["CREATED", null, 1000]]);
    // 10 units at R$ 10,00, then a sale snapshots cost 1000.
    await receive(10, 1000); // same average → no revision
    const early = await sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: product.id, quantity: 2 }] } as any);
    // 10 more at R$ 20,00 → average 1500.
    const receipt = await receive(10, 2000);
    const late = await sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: product.id, quantity: 1 }] } as any);
    expect(early.lines[0].unitCostCents).toBe(1000);
    expect(late.lines[0].unitCostCents).toBe(1500);
    // Manual edit, then a no-op edit.
    const current = await db.inventoryProduct.findUniqueOrThrow({ where: { id: product.id } });
    await catalog.update(org, actor, product.id, { expectedVersion: current.version, costCents: 1400 } as any);
    await catalog.update(org, actor, product.id, { expectedVersion: current.version + 1, costCents: 1400 } as any);
    const chain = await revisions();
    expect(chain.map((r) => [r.source, r.previousCostCents, r.costCents])).toEqual([
      ["CREATED", null, 1000],
      ["RECEIPT", 1000, 1500],
      ["MANUAL_EDIT", 1500, 1400],
    ]);
    expect(chain[1].purchaseReceiptId).toBe(receipt.receipts[0].id);
    expect(chain[1].reason).toBe("10 un. a R$\u00a020,00");
    expect(chain.at(-1)!.costCents).toBe(await cost());
    // Historical margins are untouched by later cost changes.
    const lines = await db.salesOrderLine.findMany({ where: { orgId: org, productId: product.id }, orderBy: { unitCostCents: "asc" } });
    expect(lines.map((l) => l.unitCostCents)).toEqual([1000, 1500]);
  });

  it("keeps the chain consistent under concurrent receipts", async () => {
    const before = await cost();
    await Promise.all([receive(5, 3000), receive(5, 500), receive(5, 2500)]);
    const chain = await revisions();
    for (let i = 1; i < chain.length; i++) expect(chain[i].previousCostCents).toBe(chain[i - 1].costCents);
    expect(chain.at(-1)!.costCents).toBe(await cost());
    expect(chain.filter((r) => r.source === "RECEIPT")).toHaveLength(4);
    expect(before).not.toBe(await cost());
  });

  it("refuses cost changes without history and edits of past revisions at the database level", async () => {
    const before = await cost();
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "costCents" = "costCents" + 1 WHERE id = ${product.id}`).rejects.toThrow(/sem revisão/);
    expect(await cost()).toBe(before);
    const first = (await revisions())[0];
    await expect(db.$executeRaw`UPDATE "ProductCostRevision" SET "costCents" = 1 WHERE id = ${first.id}`).rejects.toThrow(/não podem ser alteradas/);
    await expect(
      db.productCostRevision.create({ data: { orgId: org, productId: product.id, costCents: 1, source: "RECEIPT" } }),
    ).rejects.toThrow();
  });

  it("serves the history with cost at a date, only to ADMIN of the same organization", async () => {
    const created = (await revisions())[0].effectiveAt;
    const body = (await api(`${product.id}/costs?at=${encodeURIComponent(new Date(created.getTime() - 1000).toISOString())}`).expect(200)).body;
    expect(body.tracked).toBe(true);
    expect(body.costAt.costCents).toBeNull();
    expect(body.revisions[0].costCents).toBe(await cost());
    expect(body.revisions.at(-1)).toMatchObject({ source: "CREATED", sourceLabel: "Cadastro do produto" });
    expect(body.revisions.find((r: any) => r.source === "RECEIPT").supplierName).toBe("Fornecedor");
    expect((await api(`${product.id}/costs?at=${new Date().toISOString()}`).expect(200)).body.costAt.costCents).toBe(await cost());
    await api(`${product.id}/costs?at=ontem`).expect(400);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await api(`${product.id}/costs`, role).expect(403);
    await api(`${product.id}/costs`, "ADMIN", foreign).expect(404);
    const kit = await db.inventoryProduct.create({ data: { orgId: org, sku: "KIT", name: "Kit", kind: "KIT", currency: "BRL" } });
    expect((await api(`${kit.id}/costs`).expect(200)).body).toMatchObject({ tracked: false, revisions: [] });
  });
});
