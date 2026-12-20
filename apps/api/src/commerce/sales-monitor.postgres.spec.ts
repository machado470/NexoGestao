import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { SalesMonitorService, hourlySeries, localHour, percentChange, summarize } from "./sales-monitor";

describe("sales monitor helpers", () => {
  it("buckets by local hour, including DST transition days", () => {
    expect(localHour(new Date("2026-11-30T03:30:00Z"), "America/Sao_Paulo")).toBe(0);
    expect(localHour(new Date("2026-11-30T02:59:59Z"), "America/Sao_Paulo")).toBe(23);
    // New York, 2026-03-08: clocks jump from 02:00 to 03:00 local.
    expect(localHour(new Date("2026-03-08T06:59:00Z"), "America/New_York")).toBe(1);
    expect(localHour(new Date("2026-03-08T07:00:00Z"), "America/New_York")).toBe(3);
    const series = hourlySeries(
      [
        { createdAt: new Date("2026-11-30T13:10:00Z"), totalCents: 100, customerId: null, units: 1 },
        { createdAt: new Date("2026-11-30T13:50:00Z"), totalCents: 50, customerId: "c", units: 2 },
      ],
      "America/Sao_Paulo",
    );
    expect(series).toHaveLength(24);
    expect(series[10]).toEqual({ hour: 10, revenueCents: 150, orders: 2 });
  });

  it("reports percent change only with a comparison base", () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(1, 3)).toBe(-66.7);
    expect(percentChange(10, 0)).toBeNull();
  });

  it("summarizes without inventing an average for empty periods", () => {
    expect(summarize([])).toEqual({
      revenueCents: 0, orders: 0, units: 0, identifiedBuyers: 0, anonymousOrders: 0, averageTicketCents: null,
    });
    expect(
      summarize([
        { createdAt: new Date(), totalCents: 100, customerId: "a", units: 1 },
        { createdAt: new Date(), totalCents: 101, customerId: "a", units: 2 },
        { createdAt: new Date(), totalCents: 100, customerId: null, units: 3 },
      ]),
    ).toEqual({ revenueCents: 301, orders: 3, units: 6, identifiedBuyers: 1, anonymousOrders: 1, averageTicketCents: 100 });
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.SALES_MONITOR_TEST_DATABASE_URL === url ? describe : describe.skip)(
  "Sales monitor with isolated PostgreSQL (ECOM-14)",
  () => {
    let db: PrismaClient, service: SalesMonitorService;
    const org = uuid(), foreign = uuid(), actor = uuid();
    let product: any, other: any, customer: any;
    // 2026-11-30 15:00 in São Paulo (UTC−3).
    const now = new Date("2026-11-30T18:00:00Z");
    const order = async (createdAt: string, totalCents: number, extra: Record<string, unknown> = {}, quantity = 1, p = product) => {
      const o = await db.salesOrder.create({
        data: {
          orgId: (extra.orgId as string) ?? org, entryKey: uuid(), currency: "BRL", subtotalCents: totalCents, totalCents,
          actorUserId: actor, createdAt: new Date(createdAt), ...extra,
        },
      });
      await db.salesOrderLine.create({
        data: {
          orgId: o.orgId, salesOrderId: o.id, productId: p.id, sku: p.sku, name: p.name, quantity,
          unitPriceCents: totalCents / quantity, unitCostCents: 0, totalCents,
        },
      });
      return o;
    };

    beforeAll(async () => {
      db = new PrismaClient({ datasources: { db: { url } } });
      await db.organization.createMany({
        data: [
          { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
          { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "America/Sao_Paulo" },
        ],
      });
      product = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO", name: "Cabo", currency: "BRL" } });
      other = await db.inventoryProduct.create({ data: { orgId: org, sku: "PLUGUE", name: "Plugue", currency: "BRL" } });
      const foreignProduct = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "X", name: "X", currency: "BRL" } });
      customer = await db.customer.create({ data: { orgId: org, name: "Cliente", phone: "11900000002" } });
      service = new SalesMonitorService(db as any);
      // Today (local): 09:30, 14:10 (two orders), a cancelled one, one in USD, and one after "now".
      await order("2026-11-30T12:30:00Z", 1000, { customerId: customer.id }, 2);
      await order("2026-11-30T17:10:00Z", 3000, { customerId: customer.id }, 1, other);
      await order("2026-11-30T17:20:00Z", 500);
      await order("2026-11-30T17:30:00Z", 9999, { status: "CANCELED", canceledAt: new Date("2026-11-30T17:40:00Z") });
      await order("2026-11-30T17:35:00Z", 7777, { currency: "USD" });
      await order("2026-11-30T19:00:00Z", 4444); // 16:00 local, after now
      // Yesterday: 10:00 (before same time) and 20:00 (after).
      await order("2026-11-29T13:00:00Z", 800);
      await order("2026-11-29T23:00:00Z", 1200);
      // Foreign tenant, today.
      await order("2026-11-30T15:00:00Z", 100000, { orgId: foreign }, 1, foreignProduct);
      // Return created today.
      const returned = await order("2026-11-30T12:45:00Z", 200, { status: "FULFILLED", fulfilledAt: new Date("2026-11-30T12:50:00Z") });
      await db.salesReturn.create({
        data: { orgId: org, salesOrderId: returned.id, entryKey: uuid(), reason: "teste", creditCents: 200, currency: "BRL", actorUserId: actor, createdAt: new Date("2026-11-30T16:00:00Z") },
      });
    });

    afterAll(async () => {
      const where = { orgId: { in: [org, foreign] } };
      await db.salesReturn.deleteMany({ where });
      await db.salesOrderLine.deleteMany({ where });
      await db.salesOrder.deleteMany({ where });
      await db.customer.deleteMany({ where });
      await db.inventoryProduct.deleteMany({ where });
      await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
      await db.$disconnect();
    });

    it("aggregates only this tenant's non-cancelled orders of the local day up to now", async () => {
      const m = await service.monitor(org, now);
      expect(m.today).toEqual({
        revenueCents: 1000 + 3000 + 500 + 200, orders: 4, units: 2 + 1 + 1 + 1, identifiedBuyers: 1, anonymousOrders: 2,
        averageTicketCents: 1175,
      });
      expect(m.yesterdayUntilSameTime).toMatchObject({ revenueCents: 800, orders: 1 });
      expect(m.yesterdayFullDay).toMatchObject({ revenueCents: 2000, orders: 2 });
      expect(m.comparison).toEqual({ revenuePct: 487.5, ordersPct: 300 });
      expect(m.currentHour).toBe(15);
      expect(m.hourly[9]).toMatchObject({ todayRevenueCents: 1200, todayOrders: 2 });
      expect(m.hourly[14]).toMatchObject({ todayRevenueCents: 3500, todayOrders: 2 });
      expect(m.hourly[20]).toMatchObject({ yesterdayRevenueCents: 1200 });
      expect(m.topProducts.map((p) => [p.sku, p.revenueCents, p.units])).toEqual([
        ["PLUGUE", 3000, 1],
        ["CABO", 1700, 4],
      ]);
      expect(m.returnsToday).toEqual({ count: 1, creditCents: 200 });
      expect(m.excludedOtherCurrencyOrders).toBe(1);
      expect(m.unavailable).toEqual(["visitantes", "cliques", "conversão"]);
      expect(m.day).toEqual({ start: "2026-11-30T03:00:00.000Z", end: "2026-12-01T03:00:00.000Z" });
    });

    it("isolates tenants and reports empty days honestly", async () => {
      const foreignView = await service.monitor(foreign, now);
      expect(foreignView.today.revenueCents).toBe(100000);
      expect(foreignView.topProducts.map((p) => p.sku)).toEqual(["X"]);
      const empty = await service.monitor(org, new Date("2026-12-05T18:00:00Z"));
      expect(empty.today).toMatchObject({ orders: 0, revenueCents: 0, averageTicketCents: null });
      expect(empty.topProducts).toEqual([]);
      expect(empty.comparison).toEqual({ revenuePct: null, ordersPct: null });
    });
  },
);
