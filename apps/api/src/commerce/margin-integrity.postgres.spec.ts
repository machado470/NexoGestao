import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { CommerceService } from "./commerce.service";
import { PurchasesService } from "./purchases";
import { SalesOrdersService } from "./sales-orders";

/**
 * Margin integrity — an unknown cost is never treated as zero: the sale line records whether its cost was known
 * (database trigger, immutable), and ABC margins add only known lines while reporting the unknown part.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.MARGIN_INTEGRITY_TEST_DATABASE_URL === url ? describe : describe.skip)("Margin integrity with isolated PostgreSQL", () => {
  let db: PrismaClient, commerce: CommerceService, purchases: PurchasesService, sales: SalesOrdersService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const month = new Date().toISOString().slice(0, 7);
  const stock = async (target: any, quantity: number, unitCostCents: number) => {
    const supplier = await db.supplier.upsert({ where: { id: org }, update: {}, create: { id: org, orgId: org, name: "Fornecedor fictício" } });
    const po = await purchases.create(org, actor, {
      entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: target.id, quantity, unitCostCents }],
    } as any);
    await purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
  };
  /** Stock for a product whose cost must stay UNKNOWN: a direct adjustment that does not touch the cost. */
  const rawStock = (target: any, quantity: number) => db.inventoryProduct.update({ where: { id: target.id }, data: { onHand: { increment: quantity } } });
  const sellAndShip = async (lines: Array<{ product: any; quantity: number; price: number }>, customerId?: string) => {
    const order = await sales.create(org, actor, {
      entryKey: "so-" + uuid(), expectedCurrency: "BRL", customerId,
      lines: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity, unitPriceCents: l.price })),
    } as any);
    await sales.fulfill(org, actor, order.id);
    return db.salesOrderLine.findMany({ where: { salesOrderId: order.id }, orderBy: { sku: "asc" } });
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    commerce = new CommerceService(db as any);
    purchases = new PurchasesService(db as any);
    sales = new SalesOrdersService(db as any, {} as any);
    p.cabo = await commerce.createProduct(org, { sku: "CABO", name: "Cabo", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000 } as any, actor);
    p.brinde = await commerce.createProduct(org, { sku: "BRINDE", name: "Brinde", expectedCurrency: "BRL", minQuantity: 0, costCents: 0, saleCents: 0 } as any, actor);
    // Unknown cost: cost 0 and only the baseline record (the old default, never informed).
    p.legado = await db.inventoryProduct.create({ data: { orgId: org, sku: "LEGADO", name: "Legado", currency: "BRL" } });
    await db.productCostRevision.create({ data: { orgId: org, productId: p.legado.id, costCents: 0, source: "BASELINE" } });
    await stock(p.cabo, 50, 400);
    await stock(p.brinde, 50, 0);
    await rawStock(p.legado, 50);
    p.kitOk = await commerce.createKit(org, { sku: "KIT-OK", name: "Kit completo", expectedCurrency: "BRL", saleCents: 3000, components: [{ sku: "CABO", quantity: 2 }, { sku: "BRINDE", quantity: 1 }] } as any, actor);
    p.kitParcial = await commerce.createKit(org, { sku: "KIT-PARCIAL", name: "Kit parcial", expectedCurrency: "BRL", saleCents: 2500, components: [{ sku: "CABO", quantity: 1 }, { sku: "LEGADO", quantity: 1 }] } as any, actor);
  });

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } };
    for (const model of [
      "auditEvent", "stockMovement", "shipmentLine", "shipment", "stockReservation", "salesReturnLine", "salesReturn", "salesOrderLine", "salesOrder",
      "productCostRevision", "productPriceRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("records known/unknown cost on every new line: informed zero is known, never-informed zero is not, kits need every component", async () => {
    const lines = await sellAndShip([
      { product: p.cabo, quantity: 2, price: 1000 },
      { product: p.brinde, quantity: 1, price: 100 },
      { product: p.legado, quantity: 1, price: 900 },
      { product: p.kitOk, quantity: 1, price: 3000 },
      { product: p.kitParcial, quantity: 2, price: 2500 },
    ]);
    expect(lines.map((l) => [l.sku, l.unitCostCents, l.unitCostKnown])).toEqual([
      ["BRINDE", 0, true], ["CABO", 400, true], ["KIT-OK", 800, true], ["KIT-PARCIAL", 400, false], ["LEGADO", 0, false],
    ]);
  });

  it("never lets the application forge the flag or rewrite the captured cost", async () => {
    const order = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: actor, status: "CANCELED", canceledAt: new Date() } });
    const forged = await db.salesOrderLine.create({
      data: { orgId: org, salesOrderId: order.id, productId: p.legado.id, sku: "LEGADO", name: "Legado", quantity: 1, unitPriceCents: 0, unitCostCents: 0, totalCents: 0, unitCostKnown: true },
    });
    expect(forged.unitCostKnown).toBe(false);
    await expect(db.$executeRaw`UPDATE "SalesOrderLine" SET "unitCostKnown" = true WHERE id = ${forged.id}`).rejects.toThrow(/custo registrado/);
    await expect(db.$executeRaw`UPDATE "SalesOrderLine" SET "unitCostCents" = 1 WHERE id = ${forged.id}`).rejects.toThrow(/custo registrado/);
  });

  it("adds only known margins in the ABC, reports the unknown part and reconciles every dimension and metric", async () => {
    const r = await sales.abc(org, { month, metric: "margin" } as any);
    const by = Object.fromEntries(r.rows.map((x) => [x.sku, x]));
    expect(by.CABO).toMatchObject({ marginCents: 1200, marginComplete: true, unknownCostRevenueCents: 0 });
    expect(by.BRINDE).toMatchObject({ marginCents: 100, marginComplete: true });
    expect(by["KIT-OK"]).toMatchObject({ marginCents: 2200, marginComplete: true });
    // Partial kit and unknown product: margin NOT computed as price − 0 (it would be 4200 and 900).
    expect(by["KIT-PARCIAL"]).toMatchObject({ marginCents: 0, value: 0, marginComplete: false, unknownCostRevenueCents: 5000 });
    expect(by.LEGADO).toMatchObject({ marginCents: 0, marginComplete: false, unknownCostRevenueCents: 900 });
    expect(r.margin).toMatchObject({ knownCents: 3500, complete: false, unknownCostLines: 2, unknownCostRevenueCents: 5900 });
    // Revenue and quantity keep every line.
    expect((await sales.abc(org, { month } as any)).grandTotal).toBe(2000 + 100 + 900 + 3000 + 5000);
    for (const dimension of ["customer", "category"]) {
      for (const metric of ["revenue", "quantity", "margin"]) {
        const report = await sales.abc(org, { month, metric, dimension } as any);
        expect(report.reconciliation!.matches).toBe(true);
        expect(report.margin.knownCents).toBe(3500);
      }
    }
    const csv = (await sales.abcCsv(org, { month, metric: "margin" } as any)).csv.replace(/^﻿/, "").split("\r\n");
    expect(csv.find((l) => l.includes(";LEGADO;"))).toMatch(/;0,00;[^;]*;[^;]*;nao;9,00$/);
    expect(csv.find((l) => l.includes(";CABO;"))).toMatch(/;sim;0,00$/);
  });

  it("keeps the unknown flag through returns and treats old lines without evidence as unknown", async () => {
    const [line] = await sellAndShip([{ product: p.legado, quantity: 3, price: 1000 }]);
    await db.salesOrderLine.update({ where: { id: line.id }, data: { returnedQuantity: 1 } });
    // An old line recorded before the flag existed and without evidence of a known cost.
    await db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" DISABLE TRIGGER "SalesOrderLine_capture_cost_known"');
    try {
      const old = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 700, totalCents: 700, actorUserId: actor, status: "FULFILLED", fulfilledAt: new Date() } });
      await db.salesOrderLine.create({
        data: { orgId: org, salesOrderId: old.id, productId: p.cabo.id, sku: "CABO", name: "Cabo", quantity: 1, unitPriceCents: 700, unitCostCents: 0, totalCents: 700, shippedQuantity: 1, unitCostKnown: false },
      });
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "SalesOrderLine" ENABLE TRIGGER "SalesOrderLine_capture_cost_known"');
    }
    const r = await sales.abc(org, { month, metric: "margin" } as any);
    const by = Object.fromEntries(r.rows.map((x) => [x.sku, x]));
    expect(by.LEGADO).toMatchObject({ marginCents: 0, unknownCostRevenueCents: 900 + 2 * 1000, marginComplete: false });
    // CABO now mixes known lines and one unknown old line: known margin unchanged, row flagged.
    expect(by.CABO).toMatchObject({ marginCents: 1200, marginComplete: false, unknownCostRevenueCents: 700 });
    expect(r.margin.unknownCostLines).toBe(4);
  });

  it("is isolated per organization", async () => {
    const other = await sales.abc(foreign, { month, metric: "margin" } as any);
    expect(other.rows).toEqual([]);
    expect(other.margin).toMatchObject({ knownCents: 0, complete: true, unknownCostLines: 0 });
  });
});
