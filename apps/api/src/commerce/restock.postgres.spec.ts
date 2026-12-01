import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { RestockService, computeRestock } from "./restock";

describe("computeRestock", () => {
  const base = { onHand: 10, reservedQuantity: 0, minQuantity: 0, demandUnits: 30, windowDays: 30, reviewDays: 7, openPurchaseUnits: 0, leadTimeDays: 5 };
  it("explains the formula and subtracts available and open purchases", () => {
    const r = computeRestock(base);
    // 1 un./day × (5 + 7) = 12 → 12 − 10 = 2
    expect(r).toMatchObject({ available: 10, dailyAverage: 1, coverageDays: 10, target: 12, suggestedQuantity: 2, status: "OK" });
    expect(r.reasons.at(-1)).toBe("Alvo 12 un. = ⌈1 × (5 + 7)⌉ + 0.");
    expect(computeRestock({ ...base, demandUnits: 37 }).reasons[0]).toBe("Consumo de 37 un. em 30 dias (média 1,23 un./dia).");
    expect(computeRestock({ ...base, openPurchaseUnits: 5 }).suggestedQuantity).toBe(0);
  });
  it("classifies rupture, short coverage, minimum and no demand", () => {
    expect(computeRestock({ ...base, onHand: 3, reservedQuantity: 3 }).status).toBe("RUPTURE");
    expect(computeRestock({ ...base, onHand: 4, leadTimeDays: 10 }).status).toBe("BELOW_LEAD_TIME");
    expect(computeRestock({ ...base, demandUnits: 0, minQuantity: 20 })).toMatchObject({ status: "BELOW_MINIMUM", suggestedQuantity: 10, coverageDays: null });
    expect(computeRestock({ ...base, demandUnits: 0 })).toMatchObject({ status: "NO_DEMAND", suggestedQuantity: 0 });
    expect(computeRestock({ ...base, demandUnits: -5 }).status).toBe("NO_DEMAND");
  });
  it("states when the supplier lead time is unknown", () => {
    const r = computeRestock({ ...base, leadTimeDays: null });
    expect(r.target).toBe(7);
    expect(r.reasons).toContain("Prazo do fornecedor não informado: considerado 0 dia.");
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.RESTOCK_TEST_DATABASE_URL === url ? describe : describe.skip)("Restock suggestions with isolated PostgreSQL (ECOM-18)", () => {
  let db: PrismaClient, service: RestockService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const now = new Date("2026-11-30T12:00:00Z");
  let cable: any, plug: any;
  const move = (productId: string, direction: "IN" | "OUT", quantity: number, daysAgo: number, extra: Record<string, unknown> = {}, orgId = org) =>
    db.stockMovement.create({
      data: {
        orgId, productId, direction, quantity, reason: "teste", actorUserId: actor, entryKey: uuid(),
        createdAt: new Date(now.getTime() - daysAgo * 86400000), ...extra,
      },
    });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [
        { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
        { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
      ],
    });
    cable = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO", name: "Cabo", currency: "BRL", onHand: 8, reservedQuantity: 2, damagedQuantity: 50, minQuantity: 3 } });
    plug = await db.inventoryProduct.create({ data: { orgId: org, sku: "PLUGUE", name: "Plugue", currency: "BRL", onHand: 40 } });
    const foreignProduct = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "CABO", name: "Cabo B", currency: "BRL", onHand: 0 } });
    const customer = await db.customer.create({ data: { orgId: org, name: "Cliente", phone: "11900000005" } });
    const so = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: actor } });
    const os = await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: "O.S." } });
    const ret = await db.salesReturn.create({ data: { orgId: org, salesOrderId: so.id, entryKey: uuid(), reason: "t", creditCents: 0, currency: "BRL", actorUserId: actor } });
    const adj = await db.stockAdjustment.create({ data: { orgId: org, entryKey: uuid(), kind: "COUNT", reason: "t", requestHash: "h", actorUserId: actor } });
    // Cable demand in 30 days: 20 by sale + 12 by O.S. − 2 sellable return = 30 → 1 un./day.
    await move(cable.id, "OUT", 20, 3, { salesOrderId: so.id });
    await move(cable.id, "OUT", 12, 10, { serviceOrderId: os.id });
    await move(cable.id, "IN", 2, 2, { salesReturnId: ret.id });
    // Not demand: manual exit, inventory adjustment, damaged bucket, and consumption older than the window.
    await move(cable.id, "OUT", 99, 1);
    await move(cable.id, "OUT", 99, 1, { stockAdjustmentId: adj.id });
    await move(cable.id, "OUT", 99, 1, { salesOrderId: so.id, bucket: "DAMAGED" });
    await move(cable.id, "OUT", 99, 45, { salesOrderId: so.id });
    // Foreign tenant demand must not leak.
    const foreignSo = await db.salesOrder.create({ data: { orgId: foreign, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: actor } });
    await move(foreignProduct.id, "OUT", 500, 1, { salesOrderId: foreignSo.id }, foreign);
    // Suppliers: fastest active lead time wins; inactive supplier ignored.
    const fast = await db.supplier.create({ data: { orgId: org, name: "Rápido" } });
    const slow = await db.supplier.create({ data: { orgId: org, name: "Lento" } });
    const inactive = await db.supplier.create({ data: { orgId: org, name: "Inativo", active: false } });
    await db.supplierProduct.createMany({
      data: [
        { orgId: org, supplierId: fast.id, productId: cable.id, leadTimeDays: 5 },
        { orgId: org, supplierId: slow.id, productId: cable.id, leadTimeDays: 15 },
        { orgId: org, supplierId: inactive.id, productId: cable.id, leadTimeDays: 1 },
      ],
    });
    // Open purchase with 3 units still to receive; a cancelled one does not count.
    const po = await db.purchaseOrder.create({ data: { orgId: org, supplierId: fast.id, entryKey: uuid(), currency: "BRL", totalCents: 0, actorUserId: actor, status: "PARTIALLY_RECEIVED" } });
    await db.purchaseOrderLine.create({ data: { orgId: org, purchaseOrderId: po.id, productId: cable.id, sku: "CABO", name: "Cabo", quantityOrdered: 5, quantityReceived: 2, unitCostCents: 0, totalCents: 0 } });
    const canceled = await db.purchaseOrder.create({ data: { orgId: org, supplierId: fast.id, entryKey: uuid(), currency: "BRL", totalCents: 0, actorUserId: actor, status: "CANCELED", canceledAt: now } });
    await db.purchaseOrderLine.create({ data: { orgId: org, purchaseOrderId: canceled.id, productId: cable.id, sku: "CABO", name: "Cabo", quantityOrdered: 100, unitCostCents: 0, totalCents: 0 } });
    service = new RestockService(db as any);
  });

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } };
    await db.stockMovement.deleteMany({ where });
    await db.stockAdjustment.deleteMany({ where });
    await db.salesReturn.deleteMany({ where });
    await db.purchaseOrderLine.deleteMany({ where });
    await db.purchaseOrder.deleteMany({ where });
    await db.supplierProduct.deleteMany({ where });
    await db.supplier.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.serviceOrder.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("uses only real consumption, active suppliers and open purchases", async () => {
    const r = await service.suggestions(org, 30, 7, now);
    expect(r.automaticPurchases).toBe(false);
    const cableRow = r.items.find((i) => i.sku === "CABO")!;
    // available 6; 1/day × (5 + 7) + 3 = 15 → 15 − 6 − 3 open = 6
    expect(cableRow).toMatchObject({
      dailyAverage: 1, available: 6, coverageDays: 6, leadTimeDays: 5, supplierName: "Rápido",
      openPurchaseUnits: 3, target: 15, suggestedQuantity: 6, status: "OK", damagedQuantity: 50,
    });
    expect(r.items.find((i) => i.sku === "PLUGUE")).toMatchObject({ status: "NO_DEMAND", suggestedQuantity: 0 });
    // Short lead time window: 7 days → only the sale (20) and the return (−2) fall inside → 18/7 per day.
    const week = await service.suggestions(org, 7, 0, now);
    expect(week.items.find((i) => i.sku === "CABO")).toMatchObject({ dailyAverage: 2.57, status: "BELOW_LEAD_TIME" });
  });

  it("isolates tenants and validates parameters", async () => {
    const r = await service.suggestions(foreign, 30, 7, now);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ sku: "CABO", status: "RUPTURE", leadTimeDays: null, supplierName: null });
    await expect(service.suggestions(org, 3, 7, now)).rejects.toThrow("Janela inválida");
    await expect(service.suggestions(org, 30, 91, now)).rejects.toThrow("revisão");
  });
});
