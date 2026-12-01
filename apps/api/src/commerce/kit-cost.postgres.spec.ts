import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { KitCostController, KitCostService, currentKitCosts, knownCostProductIds, sumKitCost } from "./kit-cost";
import { CommerceService } from "./commerce.service";
import { PurchasesService } from "./purchases";
import { SalesOrdersService } from "./sales-orders";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("sumKitCost (ECOM-03)", () => {
  const c = (sku: string, quantity: number, unitCostCents: number | null) => ({
    componentId: sku, sku, name: sku, quantity, unitCostCents, lineCostCents: unitCostCents === null ? null : unitCostCents * quantity,
  });
  it("sums exactly, distinguishes zero from unknown and flags values that do not fit a sale line", () => {
    expect(sumKitCost([c("A", 3, 333), c("B", 1, 1)])).toEqual({ totalCents: 1000, complete: true, unknownComponents: [], fitsSaleLine: true });
    expect(sumKitCost([c("A", 2, 0)])).toMatchObject({ totalCents: 0, complete: true });
    expect(sumKitCost([c("B", 1, null), c("A", 2, 50)])).toEqual({ totalCents: 100, complete: false, unknownComponents: ["B"], fitsSaleLine: true });
    expect(sumKitCost([c("A", 2, 2147483647)])).toMatchObject({ totalCents: 4294967294, fitsSaleLine: false });
    expect(sumKitCost([])).toMatchObject({ totalCents: 0, complete: false });
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.KIT_COST_TEST_DATABASE_URL === url ? describe : describe.skip)("Kit cost with isolated PostgreSQL (ECOM-03)", () => {
  let app: any, db: PrismaClient, commerce: CommerceService, purchases: PurchasesService, sales: SalesOrdersService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const api = (path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer()).get("/commerce/products/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const product = (sku: string, costCents: number, extra: Record<string, unknown> = {}) =>
    commerce.createProduct(org, { sku, name: sku, expectedCurrency: "BRL", minQuantity: 0, costCents, saleCents: 1000, ...extra } as any, actor);
  const receive = async (target: any, quantity: number, unitCostCents: number) => {
    const supplier = await db.supplier.upsert({ where: { id: org }, update: {}, create: { id: org, orgId: org, name: "Fornecedor fictício" } });
    const po = await purchases.create(org, actor, {
      entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: target.id, quantity, unitCostCents }],
    } as any);
    return purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
  };
  const sell = (target: any, quantity = 1) =>
    sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: target.id, quantity }] } as any);

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    commerce = new CommerceService(db as any);
    purchases = new PurchasesService(db as any);
    sales = new SalesOrdersService(db as any, {} as any);
    const module = await Test.createTestingModule({
      controllers: [KitCostController],
      providers: [KitCostService, { provide: PrismaService, useValue: db }],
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
      "auditEvent", "stockMovement", "stockReservation", "salesOrderLine", "salesOrder", "productCostRevision", "purchaseReceiptLine", "purchaseReceipt",
      "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("tells a zero cost from an unknown one using the cost history", async () => {
    p.cabo = await product("CABO", 400);
    p.brinde = await product("BRINDE", 0); // informed zero (creation): known
    p.legado = await db.inventoryProduct.create({ data: { orgId: org, sku: "LEGADO", name: "Legado", currency: "BRL" } });
    await db.productCostRevision.create({ data: { orgId: org, productId: p.legado.id, costCents: 0, source: "BASELINE" } });
    p.semHistorico = await db.inventoryProduct.create({ data: { orgId: org, sku: "SEM-HISTORICO", name: "Sem histórico", currency: "BRL" } });
    p.baselineComValor = await db.inventoryProduct.create({ data: { orgId: org, sku: "BASE-VALOR", name: "Base com valor", currency: "BRL", costCents: 250 } });
    await db.productCostRevision.create({ data: { orgId: org, productId: p.baselineComValor.id, costCents: 250, source: "BASELINE" } });
    const known = await knownCostProductIds(db as any, org, [p.cabo.id, p.brinde.id, p.legado.id, p.semHistorico.id, p.baselineComValor.id]);
    expect([...known].sort()).toEqual([p.cabo.id, p.brinde.id, p.baselineComValor.id].sort());
    expect((await knownCostProductIds(db as any, foreign, [p.cabo.id])).size).toBe(0);
  });

  it("exposes composition, individual and total cost, flagging incomplete kits", async () => {
    p.plugue = await product("PLUGUE", 150);
    p.kit = await commerce.createKit(org, { sku: "KIT-INST", name: "Kit instalação", expectedCurrency: "BRL", saleCents: 2000, components: [{ sku: "CABO", quantity: 3 }, { sku: "PLUGUE", quantity: 2 }, { sku: "BRINDE", quantity: 1 }] } as any);
    const body = (await api(`${p.kit.id}/kit-cost`).expect(200)).body;
    expect(body.components.map((c: any) => [c.sku, c.quantity, c.unitCostCents, c.lineCostCents])).toEqual([
      ["BRINDE", 1, 0, 0], ["CABO", 3, 400, 1200], ["PLUGUE", 2, 150, 300],
    ]);
    expect(body).toMatchObject({ totalCents: 1500, complete: true, unknownComponents: [], marginCents: 500 });
    p.kitIncompleto = await commerce.createKit(org, { sku: "KIT-INC", name: "Kit incompleto", expectedCurrency: "BRL", saleCents: 900, components: [{ sku: "CABO", quantity: 1 }, { sku: "LEGADO", quantity: 2 }] } as any);
    const inc = (await api(`${p.kitIncompleto.id}/kit-cost`).expect(200)).body;
    expect(inc).toMatchObject({ totalCents: 400, complete: false, unknownComponents: ["LEGADO"], marginCents: null });
    expect(inc.components.find((c: any) => c.sku === "LEGADO")).toMatchObject({ unitCostCents: null, lineCostCents: null });
    // The product list carries the same summary for kits.
    const list = await commerce.products(org, 1, "KIT-");
    expect((list.items as any[]).find((i) => i.sku === "KIT-INC").kitCost).toEqual({ totalCents: 400, complete: false, unknownComponents: ["LEGADO"] });
    // ADMIN only, same organization only, kits only.
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await api(`${p.kit.id}/kit-cost`, role).expect(403);
    await api(`${p.kit.id}/kit-cost`, "ADMIN", foreign).expect(404);
    await api(`${p.cabo.id}/kit-cost`).expect(404);
    await api(`${p.kit.id}/kit-cost?at=ontem`).expect(400);
  });

  it("recalculates with component receipts while sales keep the cost of their time", async () => {
    await receive(p.cabo, 10, 400);
    await receive(p.plugue, 10, 150);
    await receive(p.brinde, 50, 0);
    const before = await sell(p.kit, 2);
    expect(before.lines[0].unitCostCents).toBe(1500);
    const instantBefore = new Date();
    await new Promise((r) => setTimeout(r, 20));
    // 10 more cables at R$ 7,00 → weighted average (10×400 + 10×700)/20 = 550, rounded by the existing rule.
    await receive(p.cabo, 10, 700);
    const caboCost = (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).costCents;
    expect(caboCost).toBe(550);
    const after = (await api(`${p.kit.id}/kit-cost`).expect(200)).body;
    expect(after.totalCents).toBe(3 * caboCost + 2 * 150 + 0);
    const later = await sell(p.kit, 1);
    expect(later.lines[0].unitCostCents).toBe(after.totalCents);
    // History: the first sale keeps 1500; the breakdown at the earlier instant also reports 1500.
    expect((await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: before.id } })).unitCostCents).toBe(1500);
    expect((await api(`${p.kit.id}/kit-cost?at=${encodeURIComponent(instantBefore.toISOString())}`).expect(200)).body.totalCents).toBe(1500);
    // Before the kit existed there is no composition (and no cost) to report.
    const ancient = (await api(`${p.kit.id}/kit-cost?at=2000-01-01T00:00:00Z`).expect(200)).body;
    // ECOM-03: the kit was created after that date, so it did not exist then (no invented composition).
    expect(ancient).toMatchObject({ complete: false, existed: false, components: [], totalCents: null });
    // Odd weighted average: 3 units at 101 over 20 at 550 → rounded component cost; the kit multiplies it exactly.
    await receive(p.plugue, 3, 101);
    const plugueCost = (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.plugue.id } })).costCents;
    expect((await api(`${p.kit.id}/kit-cost`).expect(200)).body.totalCents).toBe(3 * caboCost + 2 * plugueCost);
  });

  it("keeps every concurrent kit sale on a consistent snapshot of component costs", async () => {
    await receive(p.cabo, 30, 550);
    await receive(p.plugue, 30, 150);
    const start = (await api(`${p.kit.id}/kit-cost`).expect(200)).body.totalCents;
    const results = await Promise.all([
      sell(p.kit, 1), receive(p.cabo, 5, 1550), sell(p.kit, 1), receive(p.plugue, 5, 999), sell(p.kit, 1),
    ]);
    const end = (await api(`${p.kit.id}/kit-cost`).expect(200)).body.totalCents;
    const cabo = await db.productCostRevision.findMany({ where: { orgId: org, productId: p.cabo.id }, orderBy: { sequence: "asc" } });
    const plugue = await db.productCostRevision.findMany({ where: { orgId: org, productId: p.plugue.id }, orderBy: { sequence: "asc" } });
    // Each sale cost must equal 3×cabo + 2×plugue for SOME pair of committed component costs.
    const possible = new Set<number>();
    for (const c of cabo.slice(-3)) for (const g of plugue.slice(-3)) possible.add(3 * c.costCents + 2 * g.costCents);
    for (const r of [results[0], results[2], results[4]] as any[]) expect(possible.has(r.lines[0].unitCostCents)).toBe(true);
    expect(possible.has(start)).toBe(true);
    const finalCabo = (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cabo.id } })).costCents;
    const finalPlugue = (await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.plugue.id } })).costCents;
    expect(end).toBe(3 * finalCabo + 2 * finalPlugue);
  });

  it("refuses a sale whose kit cost does not fit the line and never reads another organization", async () => {
    const caro = await product("CARO", 2147483647);
    const kit = await commerce.createKit(org, { sku: "KIT-CARO", name: "Kit caro", expectedCurrency: "BRL", saleCents: 1, components: [{ sku: "CARO", quantity: 2 }] } as any);
    await expect(sell(kit, 1)).rejects.toThrow(/excede/);
    const other = await currentKitCosts(db as any, foreign, [p.kit.id]);
    expect(other.get(p.kit.id)).toMatchObject({ components: [], complete: false });
  });
});
