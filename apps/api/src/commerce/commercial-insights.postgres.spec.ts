import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { CommercialInsightsService, localDate, monthDays, stockValueCents } from "./commercial-insights";
import { SalesOrdersService } from "./sales-orders";

describe("commercial insights helpers", () => {
  it("uses civil dates and month lengths without fixed offsets", () => {
    expect(localDate(new Date("2026-12-01T02:59:00Z"), "America/Sao_Paulo")).toBe("2026-11-30");
    expect(localDate(new Date("2026-12-01T03:00:00Z"), "America/Sao_Paulo")).toBe("2026-12-01");
    expect(monthDays("2028-02")).toHaveLength(29);
    expect(monthDays("2026-11").at(-1)).toBe("2026-11-30");
  });
  it("values raw materials in thousandths and never overflows", () => {
    expect(stockValueCents(1500, 1000, true)).toBe(1500); // 1,5 kg × R$ 10,00
    expect(stockValueCents(3, 250, false)).toBe(750);
    expect(stockValueCents(2147483647, 2147483647, false)).toBe(2147483647 * 2147483647);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.COMMERCIAL_INSIGHTS_TEST_DATABASE_URL === url ? describe : describe.skip)(
  "Commercial insights with isolated PostgreSQL (ECOM-16)",
  () => {
    let db: PrismaClient, service: CommercialInsightsService;
    const org = uuid(), foreign = uuid(), actor = uuid();
    // "Now" = 2026-11-20 12:00 in São Paulo; month under analysis = 2026-11.
    const now = new Date("2026-11-20T15:00:00Z");
    let product: any, customer: any;
    const order = async (data: Record<string, any>, quantity = 1, orgId = org) => {
      const o = await db.salesOrder.create({
        data: {
          orgId, entryKey: uuid(), currency: "BRL", subtotalCents: data.totalCents, totalCents: data.totalCents,
          actorUserId: actor, ...data,
        } as any,
      });
      await db.salesOrderLine.create({
        data: {
          orgId, salesOrderId: o.id, productId: product.id, sku: "CABO", name: "Cabo", quantity,
          unitPriceCents: data.totalCents / quantity, unitCostCents: 100, totalCents: data.totalCents,
          // Shipped orders shipped every unit (ECOM-11 CHECK returned <= shipped <= quantity).
          shippedQuantity: data.status === "FULFILLED" ? quantity : 0,
        },
      });
      return o;
    };
    const d = (iso: string) => new Date(iso);

    beforeAll(async () => {
      db = new PrismaClient({ datasources: { db: { url } } });
      await db.organization.createMany({
        data: [
          { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
          { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "America/Sao_Paulo" },
        ],
      });
      product = await db.inventoryProduct.create({
        data: { orgId: org, sku: "CABO", name: "Cabo", currency: "BRL", onHand: 10, reservedQuantity: 6, damagedQuantity: 2, minQuantity: 5, costCents: 100 },
      });
      await db.inventoryProduct.create({
        data: { orgId: org, sku: "COBRE", name: "Cobre", kind: "RAW_MATERIAL", rawMaterialUnit: "KG", currency: "BRL", onHand: 2500, costCents: 4000 },
      });
      await db.inventoryProduct.create({ data: { orgId: foreign, sku: "X", name: "X", currency: "BRL", onHand: 999, costCents: 999 } });
      customer = await db.customer.create({ data: { orgId: org, name: "Cliente", phone: "11900000004" } });
      // Registered in October, shipped in November → shipped only.
      await order({ totalCents: 1000, createdAt: d("2026-10-31T12:00:00Z"), status: "FULFILLED", fulfilledAt: d("2026-11-02T12:00:00Z") }, 2);
      // Registered on Nov 1 local (Nov 1 02:30Z is still Oct 31 local!) → October.
      await order({ totalCents: 111, createdAt: d("2026-11-01T02:30:00Z") });
      // Registered and shipped in November.
      const sold = await order({ totalCents: 3000, customerId: customer.id, createdAt: d("2026-11-05T12:00:00Z"), status: "FULFILLED", fulfilledAt: d("2026-11-06T12:00:00Z") }, 3);
      // Registered in November, still open.
      await order({ totalCents: 500, createdAt: d("2026-11-05T13:00:00Z") });
      // Cancelled in November.
      await order({ totalCents: 700, createdAt: d("2026-11-07T12:00:00Z"), status: "CANCELED", canceledAt: d("2026-11-07T13:00:00Z") });
      // Other currency.
      await order({ totalCents: 9999, currency: "USD", createdAt: d("2026-11-08T12:00:00Z") });
      // Foreign tenant.
      await db.inventoryProduct.findFirstOrThrow({ where: { orgId: foreign } });
      // Payments: one on the sales-order charge, one on a service charge (excluded), and a refund.
      const soCharge = await db.charge.create({
        data: { orgId: org, customerId: customer.id, salesOrderId: sold.id, amountCents: 3000, currency: "BRL", dueDate: d("2026-11-10T12:00:00Z") },
      });
      const svcCharge = await db.charge.create({
        data: { orgId: org, customerId: customer.id, amountCents: 5000, currency: "BRL", dueDate: d("2026-11-10T12:00:00Z") },
      });
      const paid = await db.payment.create({ data: { orgId: org, chargeId: soCharge.id, amountCents: 3000, method: "PIX", paidAt: d("2026-11-09T12:00:00Z") } });
      await db.payment.create({ data: { orgId: org, chargeId: svcCharge.id, amountCents: 5000, method: "PIX", paidAt: d("2026-11-09T12:00:00Z") } });
      await db.paymentRefund.create({
        data: { orgId: org, paymentId: paid.id, providerRefundId: uuid(), providerEventId: uuid(), amountCents: 400, currency: "BRL", refundedAt: d("2026-11-12T12:00:00Z") },
      });
      // Return: 1 sellable + 1 damaged unit.
      const lines = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: sold.id } });
      const ret = await db.salesReturn.create({
        data: { orgId: org, salesOrderId: sold.id, entryKey: uuid(), reason: "teste", creditCents: 2000, currency: "BRL", actorUserId: actor, createdAt: d("2026-11-15T12:00:00Z") },
      });
      await db.salesReturnLine.createMany({
        data: [
          { orgId: org, returnId: ret.id, orderLineId: lines.id, productId: product.id, quantity: 1, condition: "SELLABLE", creditCents: 1000 },
          { orgId: org, returnId: ret.id, orderLineId: lines.id, productId: product.id, quantity: 1, condition: "DAMAGED", creditCents: 1000 },
        ],
      });
      await db.salesOrderLine.update({ where: { id: lines.id }, data: { returnedQuantity: 2 } });
      // Purchase receipt.
      const supplier = await db.supplier.create({ data: { orgId: org, name: "Fornecedor" } });
      const po = await db.purchaseOrder.create({
        data: { orgId: org, supplierId: supplier.id, entryKey: uuid(), currency: "BRL", totalCents: 800, actorUserId: actor, status: "PARTIALLY_RECEIVED" },
      });
      await db.purchaseReceipt.create({
        data: { orgId: org, purchaseOrderId: po.id, entryKey: uuid(), valueCents: 800, actorUserId: actor, createdAt: d("2026-11-03T12:00:00Z") },
      });
      service = new CommercialInsightsService(db as any, new SalesOrdersService(db as any, {} as any));
    });

    afterAll(async () => {
      const where = { orgId: { in: [org, foreign] } };
      await db.auditEvent.deleteMany({ where });
      await db.paymentRefund.deleteMany({ where });
      await db.payment.deleteMany({ where });
      await db.charge.deleteMany({ where });
      await db.salesReturnLine.deleteMany({ where });
      await db.salesReturn.deleteMany({ where });
      await db.purchaseReceipt.deleteMany({ where });
      await db.purchaseOrder.deleteMany({ where });
      await db.supplier.deleteMany({ where });
      await db.salesOrderLine.deleteMany({ where });
      await db.salesOrder.deleteMany({ where });
      await db.customer.deleteMany({ where });
      await db.inventoryProduct.deleteMany({ where });
      await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
      await db.$disconnect();
    });

    it("compares today until now with yesterday until the same time (V5), excluding cancelled and foreign data", async () => {
      // 2026-11-05 09:30 in São Paulo: only the order registered at 09:00 counts; the 10:00 one has not happened yet.
      const morning = await service.insights(org, "2026-11", new Date("2026-11-05T12:30:00Z"));
      expect(morning.today).toMatchObject({ orders: 1, totalCents: 3000, from: "2026-11-05T03:00:00.000Z", to: "2026-11-05T12:30:00.000Z" });
      expect(morning.today.previous).toMatchObject({ orders: 0, totalCents: 0, from: "2026-11-04T03:00:00.000Z", to: "2026-11-04T12:30:00.000Z" });
      expect(morning.today.ordersChangePct).toBeNull();
      // 2026-11-06 12:00 local: nothing today; yesterday until 12:00 had both orders.
      const next = await service.insights(org, "2026-11", new Date("2026-11-06T15:00:00Z"));
      expect(next.today).toMatchObject({ orders: 0, totalCents: 0, ordersChangePct: -100, totalChangePct: -100 });
      expect(next.today.previous).toMatchObject({ orders: 2, totalCents: 3500 });
    });

    it("keeps registered, shipped, received and returned apart, each by its own date", async () => {
      const r = await service.insights(org, "2026-11", now);
      expect(r.registered).toEqual({ orders: 2, totalCents: 3500 });
      expect(r.canceled).toEqual({ orders: 1, totalCents: 700 });
      expect(r.shipped).toEqual({ orders: 2, totalCents: 4000, units: 5 });
      expect(r.received).toEqual({ payments: 1, totalCents: 3000, refunds: 1, refundedCents: 400 });
      expect(r.returned).toEqual({ returns: 1, creditCents: 2000, sellableUnits: 1, damagedUnits: 1 });
      expect(r.purchasesReceived).toEqual({ receipts: 1, valueCents: 800 });
      // Fixtures bypass the shipping path, so there are no Shipment rows: the metric reports zero, not an estimate.
      expect(r.shipments).toEqual({ shipments: 0, units: 0 });
      expect(r.excludedOtherCurrencyOrders).toBe(1);
      const october = await service.insights(org, "2026-10", now);
      expect(october.registered).toEqual({ orders: 2, totalCents: 1111 });
      expect(october.shipped.orders).toBe(0);
    });

    it("returns real daily values and null for days that have not happened", async () => {
      const r = await service.insights(org, "2026-11", now);
      expect(r.daily).toHaveLength(30);
      expect(r.daily.find((x) => x.date === "2026-11-05")).toMatchObject({ registeredCents: 3500, registeredOrders: 2, shippedCents: 0 });
      expect(r.daily.find((x) => x.date === "2026-11-06")).toMatchObject({ shippedCents: 3000, registeredCents: 0 });
      expect(r.daily.find((x) => x.date === "2026-11-20")?.registeredCents).toBe(0);
      expect(r.daily.find((x) => x.date === "2026-11-21")).toMatchObject({ registeredCents: null, shippedCents: null });
    });

    it("separates sellable and damaged stock value and uses the ABC curve net of returns", async () => {
      const r = await service.insights(org, "2026-11", now);
      expect(r.stock).toEqual({
        sellableValueCents: 10 * 100 + 10000, // CABO + 2,5 kg × R$ 40,00 = R$ 100,00
        damagedValueCents: 2 * 100,
        reservedUnits: 6,
        damagedUnits: 2,
        belowMinimum: 1, // CABO: 10 − 6 = 4 < 5
        products: 2,
      });
      // ABC by shipped month (Nov): order of Oct 31 (R$ 10, 2 un.) + sold (3 un. − 2 returned → 1 × R$ 10).
      expect(r.abc.totalCents).toBe(2000);
      expect(r.abc.classes).toEqual({ A: 1, B: 0, C: 0 });
    });

    it("keeps the contract that the Dashboard reads, untouched by the indicators page (Comercial · Lote 6)", async () => {
      const r = await service.insights(org, "2026-11", now);
      expect(Object.keys(r).sort()).toEqual([
        "abc", "canceled", "currency", "daily", "definitions", "excludedOtherCurrencyOrders", "generatedAt", "month", "purchasesReceived",
        "received", "registered", "returned", "shipments", "shipped", "stock", "timezone", "today", "unavailable",
      ]);
      expect(Object.keys(r.daily[0]).sort()).toEqual(["date", "registeredCents", "registeredOrders", "shippedCents", "shippedOrders"]);
      expect(r.daily.reduce((sum, day) => sum + (day.registeredCents ?? 0), 0)).toBe(r.registered.totalCents);
      expect(r.daily.reduce((sum, day) => sum + (day.shippedCents ?? 0), 0)).toBe(r.shipped.totalCents);
      expect(r.definitions.shipped).toBe("Pedidos expedidos pela data de expedição");
      expect(r.definitions.received).toBe("Pagamentos de cobranças de pedidos de venda pela data do pagamento");
    });

    it("isolates tenants and rejects invalid months", async () => {
      const r = await service.insights(foreign, "2026-11", now);
      expect(r.registered.orders).toBe(0);
      expect(r.stock.sellableValueCents).toBe(999 * 999);
      await expect(service.insights(org, "2026-13", now)).rejects.toThrow("Mês inválido");
    });
  },
);
