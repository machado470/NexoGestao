import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient", () => ({ nexoFetch: vi.fn() }));
import { nexoFetch } from "../_core/nexoClient";
import { commerceRouter } from "./commerce";
import { can, type Role } from "../../client/src/lib/rbac";
import { canVisitMobileRoute } from "../../client/src/lib/mobile-navigation";
const fetch = vi.mocked(nexoFetch);
const context = (role: Role) =>
  ({
    user: { token: "local-audit-token", validated: true, role },
    req: { headers: {}, cookies: {} },
    res: {},
  }) as any;
const product = {
  id: "p1",
  sku: "FILTRO",
  name: "Filtro",
  barcode: null,
  variant: null,
  minQuantity: 0,
  onHand: 0,
  costCents: 0,
  saleCents: 0,
  currency: "BRL",
  createdAt: "2026-11-19T12:00:00Z",
};
beforeEach(() => fetch.mockReset());
describe("commerce boundary and permissions", () => {
  it.each(["ADMIN", "MANAGER", "STAFF", "VIEWER"] as Role[])(
    "keeps the three sections aligned with API ADMIN access (%s)",
    async role => {
      for (const [path, permission] of [
        ["/inventory", "inventory:manage"],
        ["/fiscal", "fiscal:manage"],
        ["/financial-health", "financial-health:read"],
      ] as const) {
        expect(can(role, permission)).toBe(role === "ADMIN");
        expect(canVisitMobileRoute(role, path)).toBe(role === "ADMIN");
      }
      if (role !== "ADMIN") {
        await expect(
          commerceRouter
            .createCaller(context(role))
            .products({ page: 1, q: "" })
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
        expect(fetch).not.toHaveBeenCalled();
      }
    }
  );
  it("validates products returned by the service and encodes searches", async () => {
    fetch.mockResolvedValue({ items: [product], total: 1, page: 1, pages: 1 });
    const caller = commerceRouter.createCaller(context("ADMIN"));
    expect(
      (await caller.products({ page: 1, q: "SKU & peças" })).items[0].sku
    ).toBe("FILTRO");
    expect(fetch.mock.calls[0][1]).toBe(
      "/commerce/products?page=1&q=SKU%20%26%20pe%C3%A7as"
    );
    fetch.mockResolvedValue({
      items: [{ id: "invalid" }],
      total: 1,
      page: 1,
      pages: 1,
    });
    await expect(caller.products({ page: 1, q: "" })).rejects.toThrow();
  });
  it("strips client organization/actor and never forwards unsafe money or movement quantities", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(product);
    await caller.createProduct({
      sku: "FILTRO",
      name: "Filtro",
      minQuantity: 0,
      costCents: 0,
      saleCents: 0,
      expectedCurrency: "BRL",
      orgId: "forged",
      actorUserId: "forged",
    } as any);
    const body = JSON.parse(fetch.mock.calls[0][2]!.body as string);
    expect(body.orgId).toBeUndefined();
    expect(body.actorUserId).toBeUndefined();
    fetch.mockReset();
    await expect(
      caller.move({
        productId: "p1",
        quantity: 1.5,
        direction: "OUT",
        reason: "Saída",
        entryKey: "stable-key",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.recordExpense({
        title: "Teste",
        amountCents: NaN,
        occurredAt: "2026-11-19T12:00:00Z",
        expectedCurrency: "BRL",
        entryKey: "stable-key",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.health({ month: "2026-13" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not accept an issued fiscal document as a preparation response", async () => {
    fetch.mockResolvedValue({ emissionAvailable: true, items: [] });
    await expect(
      commerceRouter.createCaller(context("ADMIN")).fiscalDrafts()
    ).rejects.toThrow();
  });
});

describe("financial health with the official result (§36, G3)", () => {
  const health = {
    month: "2026-11", timezone: "America/Sao_Paulo", unclassifiedExpenseCount: 1, recentExpenses: [],
    currencies: [{ currency: "BRL", receivedCents: 5000, refundedCents: 0, expensesCents: 0, openCents: 0, overdueCents: 0, recordedResultCents: null }],
  };
  it("accepts the official result and explained differences, and older APIs without them", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const withOfficial = { ...health,
      officialResult: { month: "2026-11", currency: "BRL", kpiSource: "LEGACY", totalRevenueMonth: 5000, refundedAmountMonth: 0, totalExpensesMonth: 300, netMonthlyResult: 4700, feesMonth: 0, netMonthlyResultAfterFees: 4700 },
      differences: [{ field: "result", healthCents: null, officialCents: 4700, cause: "x" }] };
    fetch.mockResolvedValue(withOfficial);
    await expect(caller.health({ month: "2026-11" })).resolves.toMatchObject({ officialResult: { netMonthlyResultAfterFees: 4700 }, differences: [{ field: "result" }] });
    fetch.mockResolvedValue(health);
    await expect(caller.health({ month: "2026-11" })).resolves.toMatchObject({ currencies: [{ receivedCents: 5000 }] });
    fetch.mockResolvedValue({ ...withOfficial, differences: [{ field: "other", healthCents: 1, officialCents: 2, cause: "x" }] });
    await expect(caller.health({ month: "2026-11" })).rejects.toThrow();
  });
});

describe("sales orders boundary (ECOM-07/15)", () => {
  const orderId = "8f0b5d2e-2f6c-4f0e-9a51-0d7d1f1b6a11";
  const productId = "0c5a8f5e-7d55-4d0b-9a9f-6a3f0b1e2c33";
  const order = {
    id: orderId, customerId: null, channel: "INTERNAL", status: "OPEN", currency: "BRL",
    subtotalCents: 2000, discountCents: 0, shippingCents: 500, totalCents: 2500, notes: null,
    createdAt: "2026-11-30T12:00:00Z", fulfilledAt: null, canceledAt: null, cancelReason: null,
    customer: null,
    lines: [{ id: orderId, productId, sku: "CABO", name: "Cabo", quantity: 2, unitPriceCents: 1000, totalCents: 2000 }],
    reservations: [{ id: orderId, productId, quantity: 2, releasedAt: null, consumedAt: null, product: { sku: "CABO", name: "Cabo" } }],
  };
  it.each(["MANAGER", "STAFF", "VIEWER"] as Role[])("blocks %s before reaching the API", async role => {
    const caller = commerceRouter.createCaller(context(role));
    await expect(caller.salesOrders({ page: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.salesAbc({ metric: "revenue" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.fulfillSalesOrder({ id: orderId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    expect(can(role, "inventory:manage")).toBe(false);
    expect(canVisitMobileRoute(role, "/sales-orders")).toBe(false);
  });
  it("strips forged tenant fields, forwards server-computed totals and validates responses", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    expect(canVisitMobileRoute("ADMIN", "/sales-orders")).toBe(true);
    fetch.mockResolvedValue(order);
    await caller.createSalesOrder({
      entryKey: "so-key-0001", expectedCurrency: "BRL", shippingCents: 500,
      lines: [{ productId, quantity: 2, unitPriceCents: 1000 }],
      orgId: "forged", totalCents: 1, actorUserId: "forged",
    } as any);
    const [, path, init] = fetch.mock.calls[0];
    expect(path).toBe("/commerce/sales-orders");
    const body = JSON.parse(init!.body as string);
    expect(body).not.toHaveProperty("orgId");
    expect(body).not.toHaveProperty("totalCents");
    expect(body).not.toHaveProperty("actorUserId");
    await expect(
      caller.createSalesOrder({ entryKey: "so-key-0002", expectedCurrency: "BRL", lines: [{ productId, quantity: 0 }] })
    ).rejects.toThrow();
    await expect(caller.fulfillSalesOrder({ id: "../products" })).rejects.toThrow();
    fetch.mockResolvedValue({ ...order, totalCents: -5 });
    await expect(caller.salesOrder({ id: orderId })).rejects.toThrow();
  });
  it("forwards only entry key and due date when charging an order", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ ...order, charges: [{ id: orderId, status: "PENDING", amountCents: 2500, currency: "BRL", dueDate: "2026-12-15T12:00:00Z", createdAt: "2026-11-30T12:00:00Z" }] });
    const result = await caller.chargeSalesOrder({
      id: orderId, entryKey: "charge-key-01", dueDate: "2026-12-15T12:00:00.000Z", amountCents: 1, orgId: "forged",
    } as any);
    expect(result.charges[0].status).toBe("PENDING");
    const [, path, init] = fetch.mock.calls[0];
    expect(path).toBe(`/commerce/sales-orders/${orderId}/charge`);
    expect(JSON.parse(init!.body as string)).toEqual({ entryKey: "charge-key-01", dueDate: "2026-12-15T12:00:00.000Z" });
    await expect(caller.chargeSalesOrder({ id: orderId, entryKey: "charge-key-01", dueDate: "amanhã" })).rejects.toThrow();
    await expect(
      commerceRouter.createCaller(context("MANAGER")).chargeSalesOrder({ id: orderId, entryKey: "charge-key-01", dueDate: "2026-12-15T12:00:00.000Z" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("encodes ABC filters and rejects malformed months", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({
      month: "2026-11", timezone: "America/Sao_Paulo", currency: "BRL", metric: "margin",
      thresholds: { aPct: 80, bPct: 95 }, total: 0, excludedOtherCurrencyOrders: 0,
      generatedAt: "2026-11-30T12:00:00Z", rows: [],
    });
    await caller.salesAbc({ month: "2026-11", metric: "margin" });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc?metric=margin&dimension=product&month=2026-11");
    await expect(caller.salesAbc({ month: "2026-13", metric: "revenue" })).rejects.toThrow();
  });
});

describe("purchases and returns boundary (ECOM-05/12)", () => {
  const id = "3b1f8e0a-6a1d-4c58-9f3e-0b7d2c1a9e44";
  const lineId = "6d2a1c0b-1f4e-4a7b-8c9d-2e3f4a5b6c7d";
  const purchase = {
    id, status: "PARTIALLY_RECEIVED", currency: "BRL", totalCents: 1000, expectedAt: null, notes: null,
    createdAt: "2026-12-01T12:00:00Z", receivedAt: null, canceledAt: null, cancelReason: null,
    supplier: { id, name: "Fornecedor fictício", document: null },
    lines: [{ id: lineId, productId: id, sku: "CABO", name: "Cabo", quantityOrdered: 10, quantityReceived: 4, unitCostCents: 100, totalCents: 1000 }],
    receipts: [],
  };
  it.each(["MANAGER", "STAFF", "VIEWER"] as Role[])("blocks %s before reaching the API", async role => {
    const caller = commerceRouter.createCaller(context(role));
    await expect(caller.suppliers({ page: 1, q: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.receivePurchase({ id, entryKey: "receipt-0001", lines: [{ lineId, quantity: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.returnSalesOrder({ id, entryKey: "return-0001", reason: "teste", lines: [{ orderLineId: lineId, quantity: 1, condition: "SELLABLE" }] })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    expect(canVisitMobileRoute(role, "/purchases")).toBe(false);
  });
  it("forwards receipts without forged fields and validates NF-e keys and responses", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    expect(canVisitMobileRoute("ADMIN", "/purchases")).toBe(true);
    fetch.mockResolvedValue(purchase);
    await caller.receivePurchase({
      id, entryKey: "receipt-0001", invoiceKey: "1".repeat(44), lines: [{ lineId, quantity: 2 }], orgId: "forged", valueCents: 1,
    } as any);
    const [, path, init] = fetch.mock.calls[0];
    expect(path).toBe(`/commerce/purchase-orders/${id}/receipts`);
    expect(JSON.parse(init!.body as string)).toEqual({ entryKey: "receipt-0001", invoiceKey: "1".repeat(44), lines: [{ lineId, quantity: 2 }] });
    await expect(caller.receivePurchase({ id, entryKey: "receipt-0002", invoiceKey: "123", lines: [{ lineId, quantity: 1 }] })).rejects.toThrow();
    await expect(caller.receivePurchase({ id, entryKey: "receipt-0002", lines: [{ lineId, quantity: 0 }] })).rejects.toThrow();
    fetch.mockResolvedValue({ ...purchase, lines: [{ ...purchase.lines[0], quantityReceived: -1 }] });
    await expect(caller.purchaseOrder({ id })).rejects.toThrow();
    await expect(caller.createSupplier({ name: "X", document: "123" })).rejects.toThrow();
  });
  it("forwards returns with explicit conditions only", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    await expect(
      caller.returnSalesOrder({ id, entryKey: "return-0001", reason: "ok", lines: [{ orderLineId: lineId, quantity: 1, condition: "LOST" as any }] })
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("sales monitor boundary (ECOM-14)", () => {
  const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, todayRevenueCents: 0, todayOrders: 0, yesterdayRevenueCents: 0, yesterdayOrders: 0 }));
  const summary = { revenueCents: 0, orders: 0, units: 0, identifiedBuyers: 0, anonymousOrders: 0, averageTicketCents: null };
  const monitor = {
    currency: "BRL", timezone: "America/Sao_Paulo", generatedAt: "2026-12-01T12:00:00Z",
    day: { start: "2026-12-01T03:00:00Z", end: "2026-12-02T03:00:00Z" }, source: "Pedidos",
    today: summary, yesterdayUntilSameTime: summary, yesterdayFullDay: summary,
    comparison: { revenuePct: null, ordersPct: null }, hourly, currentHour: 9, topProducts: [],
    returnsToday: { count: 0, creditCents: 0 }, excludedOtherCurrencyOrders: 0, unavailable: ["visitantes"],
  };
  it("is ADMIN-only and validates the 24-hour series", async () => {
    await expect(commerceRouter.createCaller(context("MANAGER")).salesMonitor()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(monitor);
    expect((await caller.salesMonitor()).today.averageTicketCents).toBeNull();
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-monitor");
    fetch.mockResolvedValue({ ...monitor, hourly: hourly.slice(0, 23) });
    await expect(caller.salesMonitor()).rejects.toThrow();
  });
});

describe("stock adjustments boundary (ECOM-04)", () => {
  const productId = "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const adjustment = {
    id: productId, kind: "COUNT", reason: "Inventário", createdAt: "2026-12-01T12:00:00Z",
    lines: [{ productId, bucket: "SELLABLE", previousQuantity: 10, newQuantity: 8, product: { sku: "CABO", name: "Cabo", rawMaterialUnit: null } }],
  };
  it("is ADMIN-only and forwards only the counted values", async () => {
    await expect(
      commerceRouter.createCaller(context("STAFF")).countStock({ entryKey: "count-0001", reason: "x".repeat(3), lines: [{ productId, expectedSellable: 1, countedSellable: 1 }] })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(adjustment);
    await caller.countStock({
      entryKey: "count-0001", reason: "Inventário", orgId: "forged",
      lines: [{ productId, expectedSellable: 10, countedSellable: 8, onHand: 999 }],
    } as any);
    const [, path, init] = fetch.mock.calls[0];
    expect(path).toBe("/commerce/stock-counts");
    expect(JSON.parse(init!.body as string)).toEqual({
      entryKey: "count-0001", reason: "Inventário", lines: [{ productId, expectedSellable: 10, countedSellable: 8 }],
    });
    await expect(caller.countStock({ entryKey: "count-0002", reason: "Inventário", lines: [{ productId, expectedSellable: -1, countedSellable: 1 }] })).rejects.toThrow();
    await expect(caller.adjustDamagedStock({ entryKey: "dmg-00001", reason: "Queda", kind: "DELETE" as any, productId, quantity: 1 })).rejects.toThrow();
    fetch.mockResolvedValue({ ...adjustment, lines: [{ ...adjustment.lines[0], bucket: "LOST" }] });
    await expect(caller.adjustDamagedStock({ entryKey: "dmg-00001", reason: "Queda", kind: "MARK_DAMAGED", productId, quantity: 1 })).rejects.toThrow();
  });
});

describe("commercial insights boundary (ECOM-16)", () => {
  it("is ADMIN-only, encodes the month and keeps null days as null", async () => {
    await expect(commerceRouter.createCaller(context("VIEWER")).insights({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const zero = { orders: 0, totalCents: 0 };
    fetch.mockResolvedValue({
      month: "2026-11", timezone: "America/Sao_Paulo", currency: "BRL", generatedAt: "2026-11-30T12:00:00Z",
      definitions: { registered: "r", shipped: "s", received: "p", returned: "d", stock: "e" },
      registered: zero, canceled: zero, shipped: { ...zero, units: 0 },
      received: { payments: 0, totalCents: 0, refunds: 0, refundedCents: 0 },
      returned: { returns: 0, creditCents: 0, sellableUnits: 0, damagedUnits: 0 },
      purchasesReceived: { receipts: 0, valueCents: 0 },
      daily: [{ date: "2026-11-30", registeredCents: null, registeredOrders: null, shippedCents: null, shippedOrders: null }],
      stock: { sellableValueCents: 0, damagedValueCents: 0, reservedUnits: 0, damagedUnits: 0, belowMinimum: 0, products: 0 },
      abc: { metric: "revenue", totalCents: 0, classes: { A: 0, B: 0, C: 0 }, top: [] },
      excludedOtherCurrencyOrders: 0, unavailable: ["metas"],
    });
    const result = await caller.insights({ month: "2026-11" });
    expect(result.daily[0].registeredCents).toBeNull();
    expect(fetch.mock.calls[0][1]).toBe("/commerce/insights?month=2026-11");
    await expect(caller.insights({ month: "2026-1" })).rejects.toThrow();
  });
});

describe("Comercial · Lote 6: leituras dos Indicadores", () => {
  const id = "0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d06";
  const number = { cents: -200, records: 1, refunds: 1, byOrigin: { orders: 0, pos: -200 }, previousCents: 0, changePct: null, days: [{ date: "2026-12-01", cents: -200, previousCents: null }, { date: "2026-12-31", cents: null, previousCents: null }] };
  const summary = {
    month: "2026-12", previousMonth: "2026-11", today: "2026-12-30", comparedDays: 30, timezone: "America/Sao_Paulo", currency: "BRL",
    indicators: { registered: number, shipped: number, received: number, returned: number }, topProducts: [{ productId: id, sku: "CABO", name: "Cabo", units: 2, cents: 100 }], otherCurrencyOrders: 0,
  };
  const list = {
    cents: 100, byOrigin: { orders: 100, pos: 0 }, records: 1, refunds: 0, currency: "BRL", total: 1, page: 1, pages: 1,
    items: [{ kind: "SHIPMENT", id, orderId: id, at: "2026-12-10T12:00:00Z", cents: 100, pos: false, customer: null, units: 2, orderUnits: 6, damagedUnits: 0, method: null }],
  };

  it("é só para administrador, e nada chega à API sem isso", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as Role[]) {
      const caller = commerceRouter.createCaller(context(role));
      for (const call of [() => caller.salesIndicators({}), () => caller.salesIndicatorRecords({ metric: "shipped" }), () => caller.salesIndicatorOrder({ id })])
        await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("repassa só filtros validados e mantém valor negativo e dia vazio", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(summary);
    const result = await caller.salesIndicators({ month: "2026-12", channel: "pos", orgId: "alheia" } as any);
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-indicators?month=2026-12&channel=pos");
    expect(result.indicators.received).toMatchObject({ cents: -200, changePct: null });
    expect(result.indicators.received.days[1].cents).toBeNull();
    fetch.mockResolvedValue(list);
    await caller.salesIndicatorRecords({ month: "2026-12", metric: "shipped", day: 10, page: 2 });
    expect(fetch.mock.calls[1][1]).toBe("/commerce/sales-indicators/records?month=2026-12&metric=shipped&day=10&page=2");
    fetch.mockReset();
    for (const bad of [{ metric: "profit" }, { metric: "shipped", day: 32 }, { metric: "shipped", page: 0 }, { metric: "shipped", month: "2026-13" }, { metric: "shipped", channel: "site" }])
      await expect(caller.salesIndicatorRecords(bad as any)).rejects.toThrow();
    await expect(caller.salesIndicatorOrder({ id: "../insights" })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("restock boundary (ECOM-18)", () => {
  it("is ADMIN-only, bounds parameters and rejects automatic purchases", async () => {
    await expect(commerceRouter.createCaller(context("MANAGER")).restock({ windowDays: 30, reviewDays: 7 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    await expect(caller.restock({ windowDays: 365, reviewDays: 7 })).rejects.toThrow();
    const payload = { generatedAt: "2026-11-30T12:00:00Z", windowDays: 30, reviewDays: 7, formula: "f", demandDefinition: "d", automaticPurchases: false, items: [] };
    fetch.mockResolvedValue(payload);
    await caller.restock({ windowDays: 14, reviewDays: 3 });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/restock?windowDays=14&reviewDays=3");
    fetch.mockResolvedValue({ ...payload, automaticPurchases: true });
    await expect(caller.restock({ windowDays: 30, reviewDays: 7 })).rejects.toThrow();
  });
});

describe("stock reads boundary (Comercial · Lote 3)", () => {
  const id = "0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d01";
  const item = {
    productId: id, sku: "A", name: "A", onHand: 1, reservedQuantity: 0, damagedQuantity: 0, minQuantity: 5, openPurchaseUnits: 0, leadTimeDays: null, supplierName: null,
    supplierId: null, costCents: 400, available: 1, dailyAverage: 0, coverageDays: null, target: 5, suggestedQuantity: 4, status: "BELOW_MINIMUM", reasons: [],
  };
  const page = { total: 1, page: 1, pages: 1 };

  it("is ADMIN-only on every read and never reaches the API for other roles", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as Role[]) {
      const caller = commerceRouter.createCaller(context(role));
      for (const read of [() => caller.stockProducts({}), () => caller.stockSituations({}), () => caller.stockProduct({ id }), () => caller.stockRestock({}), () => caller.stockMovements({})])
        await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("forwards only validated filters and leaves empty ones out", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ ...page, items: [product] });
    await caller.stockProducts({ page: 2, q: "fio & cabo", active: "active", situation: "out", categoryId: id, orgId: "outra" } as any);
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/stock/products?q=fio+%26+cabo&categoryId=${id}&active=active&page=2&situation=out`);
    fetch.mockResolvedValue({ all: 9, restock: 4, out: 2, reserved: 1, damaged: 0 });
    expect(await caller.stockSituations({ active: "inactive" })).toMatchObject({ all: 9 });
    expect(fetch.mock.calls[1][1]).toBe("/commerce/stock/situations?active=inactive");
    await expect(caller.stockProducts({ situation: "tudo" } as any)).rejects.toThrow();
    await expect(caller.stockRestock({ windowDays: 365 })).rejects.toThrow();
    await expect(caller.stockRestock({ supplier: "x" })).rejects.toThrow();
    await expect(caller.stockMovements({ pageSize: 500 })).rejects.toThrow();
    await expect(caller.stockProduct({ id: "../suppliers" })).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the previous history read for screens opened before the publication", async () => {
    const movement = { id: "m1", productId: id, direction: "IN", quantity: 2, reason: "Entrada", serviceOrderId: null, bucket: "SELLABLE", createdAt: "2026-12-28T12:00:00.000Z", product: { name: "A", sku: "A", rawMaterialUnit: null } };
    fetch.mockResolvedValue([movement]);
    expect(await commerceRouter.createCaller(context("ADMIN")).movements()).toEqual([movement]);
    expect(fetch.mock.calls[0][1]).toBe("/commerce/movements");
    await expect(commerceRouter.createCaller(context("STAFF")).movements()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("validates the product, the restock groups and the movements returned by the service", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ product, restock: item });
    expect(await caller.stockProduct({ id })).toMatchObject({ product: { sku: "FILTRO" }, restock: { suggestedQuantity: 4 } });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/stock/products/${id}`);
    const plan = {
      ...page, generatedAt: "2026-12-28T12:00:00Z", windowDays: 60, reviewDays: 7, formula: "f", demandDefinition: "d", automaticPurchases: false,
      totals: { restock: 1, rupture: 0, leadTime: 0, minimum: 1 }, suppliers: [{ key: "none", name: null, items: 1, toBuy: 1, units: 4, costCents: 1600, withoutCost: 0 }], items: [item],
    };
    fetch.mockResolvedValue(plan);
    expect((await caller.stockRestock({ windowDays: 60, supplier: "none" })).suppliers[0].items).toBe(1);
    expect(fetch.mock.calls[1][1]).toBe("/commerce/stock/restock?windowDays=60&reviewDays=7&supplier=none&page=1");
    fetch.mockResolvedValue({ ...plan, automaticPurchases: true });
    await expect(caller.stockRestock({})).rejects.toThrow();
    const movement = {
      id: "m1", productId: id, direction: "OUT", quantity: 2, reason: "Venda", bucket: "SELLABLE", createdAt: "2026-12-28T12:00:00Z", product: { name: "A", sku: "A", rawMaterialUnit: null },
      author: "Marina", origin: { type: "SALE", id, adjustment: null }, actorUserId: "interno",
    };
    fetch.mockResolvedValue({ ...page, items: [movement] });
    const history = await caller.stockMovements({ direction: "OUT", days: 30 });
    expect(history.items[0]).not.toHaveProperty("actorUserId");
    expect(fetch.mock.calls[3][1]).toBe("/commerce/stock/movements?page=1&pageSize=30&direction=OUT&days=30");
    fetch.mockResolvedValue({ ...page, items: [{ ...movement, origin: { type: "OUTRA", id: null, adjustment: null } }] });
    await expect(caller.stockMovements({})).rejects.toThrow();
  });
});

describe("purchase lists boundary (Comercial · Lote 4)", () => {
  const id = "0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d02";
  const page = { total: 1, page: 1, pages: 1 };
  const supplier = { id, name: "Fornecedor fictício", document: null, email: null, phone: null, notes: null, active: true, updatedAt: "2026-12-29T12:00:00.000Z" };

  it("is ADMIN-only on every read and never reaches the API for other roles", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as Role[]) {
      const caller = commerceRouter.createCaller(context(role));
      for (const read of [() => caller.purchaseOrders({}), () => caller.purchaseOrder({ id }), () => caller.suppliers({}), () => caller.supplierDirectory({}), () => caller.supplier({ id }), () => caller.supplierProducts({ id }), () => caller.restockDraft({ productId: id })])
        await expect(read()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("forwards only validated filters, never the company", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const totals = { OPEN: 0, PARTIALLY_RECEIVED: 0, RECEIVED: 0, CANCELED: 0 };
    fetch.mockResolvedValue({ ...page, total: 0, items: [], totals, late: 0 });
    await caller.purchaseOrders({ page: 2, q: "fio & cabo", status: "OPEN", supplierId: id, delivery: "late", days: 30, orgId: "outra" } as any);
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/purchase-orders?page=2&status=OPEN&q=fio+%26+cabo&supplierId=${id}&delivery=late&days=30`);
    await caller.purchaseOrders({});
    expect(fetch.mock.calls[1][1]).toBe("/commerce/purchase-orders?page=1");
    fetch.mockResolvedValue({ ...page, items: [{ ...supplier, linkedProducts: 230, openPurchaseOrders: 2 }] });
    expect((await caller.supplierDirectory({ active: "active" })).items[0]).toMatchObject({ linkedProducts: 230, openPurchaseOrders: 2 });
    expect(fetch.mock.calls[2][1]).toBe("/commerce/suppliers/directory?page=1&active=active");
    fetch.mockResolvedValue({ total: 1, items: [{ productId: id, sku: "A", name: "A", suggestedQuantity: 3, costCents: 100, supplierId: null, supplierName: null }] });
    expect((await caller.restockDraft({ productId: id, windowDays: 60 })).items).toHaveLength(1);
    expect(fetch.mock.calls[3][1]).toBe(`/commerce/stock/restock/draft?productId=${id}&windowDays=60`);
    for (const refused of [
      () => caller.purchaseOrders({ delivery: "ontem" } as any), () => caller.purchaseOrders({ supplierId: "../x" }), () => caller.supplierDirectory({ active: "talvez" } as any),
      () => caller.supplier({ id: "../purchase-orders" }), () => caller.restockDraft({}), () => caller.restockDraft({ productId: id, supplierId: id }),
    ]) await expect(refused()).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it("validates the supplier detail and its products page", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ supplier: { ...supplier, linkedProducts: 1, orgId: "interno" }, openPurchaseOrders: 0, totalPurchaseOrders: 1, purchaseOrders: [{ id, status: "RECEIVED", currency: "BRL", totalCents: 100, createdAt: "2026-12-29T12:00:00Z", expectedAt: null }] });
    expect((await caller.supplier({ id })).supplier).not.toHaveProperty("orgId");
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/suppliers/${id}`);
    fetch.mockResolvedValue({ ...page, items: [{ productId: id, supplierSku: null, leadTimeDays: 5, lastCostCents: null, product: { sku: "A", name: "A", active: true } }] });
    await caller.supplierProducts({ id, page: 3, q: "cabo" });
    expect(fetch.mock.calls[1][1]).toBe(`/commerce/suppliers/${id}/products?page=3&q=cabo`);
    fetch.mockResolvedValue({ ...page, items: [{ productId: id }] });
    await expect(caller.supplierProducts({ id })).rejects.toThrow();
  });
});

describe("product import and variants boundary (ECOM-02)", () => {
  const parentId = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  it("is ADMIN-only, forwards only the file, key and reviewed hash and validates results", async () => {
    await expect(commerceRouter.createCaller(context("STAFF")).previewProductImport({ csv: "sku;nome" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ id: parentId, rowCount: 1, createdCount: 1, unchangedCount: 0 });
    await caller.applyProductImport({ csv: "sku;nome\nA;B", entryKey: "import-0001", expectedCurrency: "BRL", previewHash: "a".repeat(64), orgId: "forged" } as any);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ csv: "sku;nome\nA;B", entryKey: "import-0001", expectedCurrency: "BRL", previewHash: "a".repeat(64) });
    await expect(caller.applyProductImport({ csv: "x", entryKey: "import-0001", expectedCurrency: "BRL", previewHash: "nothex" })).rejects.toThrow();
    fetch.mockResolvedValue({ previewHash: "a".repeat(64), rows: [], summary: { total: 0, new: 0, unchanged: 0, errors: 0 }, limits: { maxRows: 500, maxBytes: 1 }, balancesImported: true });
    await expect(caller.previewProductImport({ csv: "sku;nome" })).rejects.toThrow();
    await expect(caller.generateVariants({ parentId, expectedCurrency: "BRL", costCents: 0, saleCents: 0, axes: [{ name: "Cor", values: [] }] })).rejects.toThrow();
  });
});

describe("sales portfolio boundary (Comercial · Lote 2)", () => {
  it("forwards only the known filters and refuses unknown charge states", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ items: [], total: 0, page: 1, pages: 1, totals: { OPEN: 0, FULFILLED: 0, CANCELED: 0 } });
    await caller.salesOrders({ page: 1 });
    await caller.salesOrders({ page: 2, status: "FULFILLED", q: " ateliê & cia ", charge: "NONE" });
    expect(fetch.mock.calls.map(call => call[1])).toEqual([
      "/commerce/sales-orders?page=1",
      "/commerce/sales-orders?page=2&status=FULFILLED&q=ateli%C3%AA%20%26%20cia&charge=NONE",
    ]);
    await expect(caller.salesOrders({ page: 1, charge: "CANCELED" as any })).rejects.toThrow();
    await expect(caller.salesOrders({ page: 1, q: "x".repeat(121) })).rejects.toThrow();
  });
});

const queuePage = (items: unknown[]) => ({ items, total: items.length, page: 1, pages: 1, summary: { orders: items.length, partiallyShipped: 0, pendingUnits: 0 } });
describe("shipments boundary (ECOM-11)", () => {
  const id = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
  it("is ADMIN-only, forwards only lines and shipping data and validates the queue", async () => {
    await expect(commerceRouter.createCaller(context("STAFF")).pickingQueue({ page: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const open = { id, createdAt: "2026-12-02T12:00:00Z", customer: null, partiallyShipped: false, lines: [{ id, sku: "CABO", name: "Cabo", quantity: 2, shippedQuantity: 0, pending: 2, barcode: null, kind: "SIMPLE" }] };
    fetch.mockResolvedValue(queuePage([open]));
    expect((await caller.pickingQueue({ page: 1 })).items[0].lines[0].pending).toBe(2);
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/picking-queue?page=1");
    await caller.pickingQueue({ page: 2, q: " cabo & fio " });
    expect(fetch.mock.calls[1][1]).toBe("/commerce/sales-orders/picking-queue?page=2&q=cabo%20%26%20fio");
    // Comercial · Lote 1: um pedido pelo identificador, com a situação real quando não há o que separar.
    await expect(commerceRouter.createCaller(context("STAFF")).pickingOrder({ id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    fetch.mockResolvedValue({ id, status: "CANCELED", order: null });
    expect(await caller.pickingOrder({ id })).toEqual({ id, status: "CANCELED", order: null });
    expect(fetch.mock.calls[2][1]).toBe(`/commerce/sales-orders/${id}/picking`);
    await expect(caller.pickingOrder({ id: "outro" })).rejects.toThrow();
    fetch.mockResolvedValue(queuePage([{ ...open, lines: [{ ...open.lines[0], pending: -1 }] }]));
    await expect(caller.pickingQueue({ page: 1 })).rejects.toThrow();
    fetch.mockReset();
    await expect(caller.shipSalesOrder({ id, entryKey: "ship-00001", lines: [{ orderLineId: id, quantity: 0 }] })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("product edit boundary (ECOM-01)", () => {
  const id = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
  it("is ADMIN-only and never forwards SKU, kind or balances", async () => {
    await expect(commerceRouter.createCaller(context("MANAGER")).updateProduct({ id, expectedVersion: 0, name: "Novo" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ ...product, id, active: false, version: 1 });
    await caller.updateProduct({ id, expectedVersion: 0, active: false, sku: "HACK", kind: "KIT", onHand: 999, orgId: "forged" } as any);
    const [, path, init] = fetch.mock.calls[0];
    expect(path).toBe(`/commerce/products/${id}/edit`);
    expect(JSON.parse(init!.body as string)).toEqual({ expectedVersion: 0, active: false });
  });
});

describe("cost history boundary (ECOM-06)", () => {
  const productId = "4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a";
  it("is ADMIN-only, encodes the date and rejects unknown sources", async () => {
    await expect(commerceRouter.createCaller(context("VIEWER")).costHistory({ productId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const payload = {
      product: { id: productId, sku: "CABO", name: "Cabo", kind: "SIMPLE", costCents: 1500, currency: "BRL" }, tracked: true, costAt: null,
      revisions: [{ id: productId, sequence: 1, costCents: 1500, previousCostCents: 1000, source: "RECEIPT", sourceLabel: "Recebimento", reason: null, effectiveAt: "2026-12-03T12:00:00Z", actorUserId: null, purchaseReceiptId: productId, supplierName: "F" }],
    };
    fetch.mockResolvedValue(payload);
    await caller.costHistory({ productId, at: "2026-12-01T00:00:00.000Z" });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/products/${productId}/costs?at=2026-12-01T00%3A00%3A00.000Z`);
    fetch.mockResolvedValue({ ...payload, revisions: [{ ...payload.revisions[0], source: "GUESS" }] });
    await expect(caller.costHistory({ productId })).rejects.toThrow();
    await expect(caller.costHistory({ productId, at: "ontem" })).rejects.toThrow();
  });
});

describe("pick location boundary (ECOM-19)", () => {
  const id = "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b";
  it("forwards the location on edit and validates the picking route", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ ...product, id, binLocation: "A-03-02", version: 1 });
    await caller.updateProduct({ id, expectedVersion: 0, binLocation: "a-03-02" });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 0, binLocation: "a-03-02" });
    await expect(caller.updateProduct({ id, expectedVersion: 0, binLocation: "##" })).rejects.toThrow();
    const queue = queuePage([{ id, createdAt: "2026-12-03T12:00:00Z", customer: null, partiallyShipped: false, lines: [], pickingRoute: [{ productId: id, sku: "CABO", name: "Cabo", barcode: null, binLocation: "A-1", quantity: 0 }] }]);
    fetch.mockResolvedValue(queue);
    await expect(caller.pickingQueue({ page: 1 })).rejects.toThrow();
  });
});

describe("ABC export boundary (ECOM-15)", () => {
  it("is ADMIN-only, encodes filters and validates the file name", async () => {
    await expect(commerceRouter.createCaller(context("STAFF")).exportSalesAbc({ metric: "revenue" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ filename: "curva-abc-2026-12-margin.csv", csv: "posicao;classe\r\n" });
    await caller.exportSalesAbc({ month: "2026-12", metric: "margin" });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc/export?metric=margin&dimension=product&month=2026-12");
    fetch.mockResolvedValue({ filename: "../../etc/passwd", csv: "" });
    await expect(caller.exportSalesAbc({ metric: "revenue" })).rejects.toThrow();
  });
});

describe("ABC by customer boundary (ECOM-15)", () => {
  it("forwards the dimension and accepts customer reports with an unidentified row", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const id = "6f7a8b9c-0d1e-4f2a-9b3c-4d5e6f7a8b9c";
    fetch.mockResolvedValue({
      month: "2026-11", timezone: "America/Sao_Paulo", currency: "BRL", metric: "revenue", dimension: "customer",
      thresholds: { aPct: 80, bPct: 95 }, total: 1000, grandTotal: 1500, excludedOtherCurrencyOrders: 0, generatedAt: "x",
      unidentified: { name: "Vendas sem cliente identificado", orders: 1, quantity: 1, revenueCents: 500, marginCents: 100, value: 500 },
      reconciliation: { productTotals: { quantity: 2, revenueCents: 1500, marginCents: 300 }, customerTotals: { quantity: 2, revenueCents: 1500, marginCents: 300 }, matches: true, policy: "p" },
      rows: [{ productId: null, customerId: id, sku: null, name: "Ana", orders: 1, quantity: 1, revenueCents: 1000, marginCents: 200, value: 1000, rank: 1, sharePct: 100, cumulativePct: 100, abcClass: "A" }],
    });
    const result = await caller.salesAbc({ month: "2026-11", metric: "revenue", dimension: "customer" });
    expect(result.unidentified?.value).toBe(500);
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc?metric=revenue&dimension=customer&month=2026-11");
    await expect(caller.salesAbc({ metric: "revenue", dimension: "supplier" as any })).rejects.toThrow();
    fetch.mockResolvedValue({ filename: "curva-abc-clientes-2026-11-revenue.csv", csv: "x" });
    expect((await caller.exportSalesAbc({ month: "2026-11", metric: "revenue", dimension: "customer" })).filename).toBe("curva-abc-clientes-2026-11-revenue.csv");
  });
});

describe("product categories boundary (ECOM-01)", () => {
  const id = "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";
  it("is ADMIN-only, forwards only name/version/active and never an orgId", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as Role[]) {
      const caller = commerceRouter.createCaller(context(role));
      await expect(caller.productCategories()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller.createProductCategory({ name: "Elétrica" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ id, name: "Elétrica", active: true, version: 0, orgId: "x", normalizedName: "ELETRICA" });
    expect(await caller.createProductCategory({ name: " Elétrica ", orgId: "forged" } as any)).toEqual({ id, name: "Elétrica", active: true, version: 0, parentId: null });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/product-categories");
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ name: "Elétrica" });
    fetch.mockClear();
    await caller.updateProductCategory({ id, expectedVersion: 0, active: false });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/product-categories/${id}/edit`);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 0, active: false });
    fetch.mockReset();
    for (const name of ["x", "=HYPERLINK(1)", "a".repeat(61)]) await expect(caller.createProductCategory({ name })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValue([{ id, name: "Elétrica", active: true, version: 0, productCount: 3 }]);
    expect((await caller.productCategories())[0].productCount).toBe(3);
    fetch.mockResolvedValue([{ id: "not-a-uuid", name: "X", active: true, version: 0 }]);
    await expect(caller.productCategories()).rejects.toThrow();
  });

  it("forwards category, weight and dimensions on edit with validated bounds", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ ...product, id, categoryId: id, weightGrams: 1250, lengthMm: 300, widthMm: 200, heightMm: 100, version: 1 });
    const saved = await caller.updateProduct({ id, expectedVersion: 0, categoryId: id, weightGrams: 1250, lengthMm: 300, widthMm: 200, heightMm: 100 });
    expect(saved).toMatchObject({ categoryId: id, weightGrams: 1250 });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 0, categoryId: id, weightGrams: 1250, lengthMm: 300, widthMm: 200, heightMm: 100 });
    fetch.mockClear();
    await caller.updateProduct({ id, expectedVersion: 1, categoryId: "", weightGrams: null });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 1, categoryId: "", weightGrams: null });
    fetch.mockReset();
    for (const bad of [{ weightGrams: 0 }, { weightGrams: 1_000_001 }, { lengthMm: 10_001 }, { categoryId: "eletrica" }]) {
      await expect(caller.updateProduct({ id, expectedVersion: 0, ...bad } as any)).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("ABC by category and package estimate boundary (ECOM-15/11)", () => {
  const id = "8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e";
  it("accepts category reports, the category file name and package estimates", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({
      month: "2026-11", timezone: "America/Sao_Paulo", currency: "BRL", metric: "revenue", dimension: "category",
      thresholds: { aPct: 80, bPct: 95 }, total: 9500, grandTotal: 10000, excludedOtherCurrencyOrders: 0, generatedAt: "x",
      unidentified: { name: "Produtos sem categoria", orders: 1, quantity: 1, revenueCents: 500, marginCents: 400, value: 500 },
      reconciliation: { productTotals: { quantity: 1, revenueCents: 10000, marginCents: 1 }, customerTotals: { quantity: 1, revenueCents: 10000, marginCents: 1 }, matches: true, policy: "p" },
      rows: [{ productId: null, customerId: null, categoryId: id, sku: null, name: "Elétrica", orders: 3, quantity: 7, revenueCents: 9500, marginCents: 1, value: 9500, rank: 1, sharePct: 100, cumulativePct: 100, abcClass: "A" }],
    });
    const report = await caller.salesAbc({ month: "2026-11", metric: "revenue", dimension: "category" });
    expect(report.rows[0].categoryId).toBe(id);
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc?metric=revenue&dimension=category&legacyPolicy=current&month=2026-11");
    fetch.mockResolvedValue({ filename: "curva-abc-categorias-2026-11-revenue.csv", csv: "x" });
    expect((await caller.exportSalesAbc({ month: "2026-11", metric: "revenue", dimension: "category" })).filename).toBe("curva-abc-categorias-2026-11-revenue.csv");
    const estimate = { units: 2, weightGrams: 400, volumeCm3: 1000, maxSideMm: 100, complete: false, missingWeight: ["X"], missingDimensions: [] };
    fetch.mockResolvedValue(queuePage([{ id, createdAt: "2026-12-05T12:00:00Z", customer: null, partiallyShipped: false, lines: [], pickingRoute: [], packageEstimate: estimate }]));
    expect((await caller.pickingQueue({ page: 1 })).items[0].packageEstimate).toEqual(estimate);
    fetch.mockResolvedValue(queuePage([{ id, createdAt: "x", customer: null, partiallyShipped: false, lines: [], packageEstimate: { ...estimate, weightGrams: -1 } }]));
    await expect(caller.pickingQueue({ page: 1 })).rejects.toThrow();
  });
});

describe("category snapshot and brands boundary (ECOM-15/01)", () => {
  const id = "9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
  const report = {
    month: "2026-12", timezone: "UTC", currency: "BRL", metric: "revenue", dimension: "category",
    thresholds: { aPct: 80, bPct: 95 }, total: 5000, grandTotal: 6500, excludedOtherCurrencyOrders: 0, generatedAt: "x",
    unidentified: { name: "Vendas sem categoria na data da venda", orders: 1, quantity: 1, revenueCents: 500, marginCents: 100, value: 500 },
    legacyUnclassified: { name: "Vendas antigas sem registro de categoria", orders: 1, quantity: 4, revenueCents: 1000, marginCents: -600, value: 1000 },
    legacy: { policy: "current", orders: 2, quantity: 6, revenueCents: 3000, marginCents: 600, value: 3000 },
    reconciliation: { productTotals: { quantity: 1, revenueCents: 6500, marginCents: 1 }, customerTotals: { quantity: 1, revenueCents: 6500, marginCents: 1 }, matches: true, policy: "p" },
    rows: [{
      productId: null, customerId: null, categoryId: id, sku: null, name: "Iluminação", orders: 3, quantity: 4, revenueCents: 5000, marginCents: 1, value: 5000,
      estimated: { orders: 1, quantity: 2, revenueCents: 2000, marginCents: 1200, value: 2000 }, rank: 1, sharePct: 100, cumulativePct: 100, abcClass: "A",
    }],
  };
  it("forwards the legacy policy only for categories and accepts estimated portions and the legacy row", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(report);
    const r = await caller.salesAbc({ month: "2026-12", metric: "revenue", dimension: "category", legacyPolicy: "separate" });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc?metric=revenue&dimension=category&legacyPolicy=separate&month=2026-12");
    expect(r.rows[0].estimated?.value).toBe(2000);
    expect(r.legacyUnclassified?.name).toMatch(/antigas/);
    fetch.mockClear();
    fetch.mockResolvedValue({ ...report, dimension: "product", legacy: null, legacyUnclassified: null });
    await caller.salesAbc({ month: "2026-12", metric: "revenue", dimension: "product", legacyPolicy: "separate" });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc?metric=revenue&dimension=product&month=2026-12");
    await expect(caller.salesAbc({ metric: "revenue", dimension: "category", legacyPolicy: "guess" as any })).rejects.toThrow();
    fetch.mockResolvedValue({ ...report, legacy: { ...report.legacy, policy: "invented" } });
    await expect(caller.salesAbc({ metric: "revenue", dimension: "category" })).rejects.toThrow();
  });

  it("forwards the tree view only for categories and validates own vs consolidated nodes (ECOM-15)", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const amounts = { orders: 1, quantity: 2, revenueCents: 2000, marginCents: 800, unknownCostLines: 0, unknownCostRevenueCents: 0, value: 2000, estimatedRevenueCents: 0 };
    const tree = { nodes: [{ categoryId: id, parentId: null, name: "Iluminação", active: false, depth: 0, childCount: 0, own: amounts, consolidated: amounts }], policy: "hierarquia atual" };
    fetch.mockResolvedValue({ ...report, categoryView: "tree", tree, reconciliation: { ...report.reconciliation, hierarchyMatches: true } });
    const r = await caller.salesAbc({ month: "2026-12", metric: "margin", dimension: "category", categoryView: "tree" });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc?metric=margin&dimension=category&legacyPolicy=current&categoryView=tree&month=2026-12");
    expect(r.tree?.nodes[0].active).toBe(false);
    expect(r.reconciliation?.hierarchyMatches).toBe(true);
    fetch.mockClear();
    fetch.mockResolvedValue({ ...report, dimension: "customer" });
    await caller.salesAbc({ month: "2026-12", metric: "revenue", dimension: "customer", categoryView: "tree" });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/sales-orders/abc?metric=revenue&dimension=customer&month=2026-12");
    fetch.mockResolvedValue({ filename: "curva-abc-categorias-arvore-2026-12-revenue.csv", csv: "x" });
    expect((await caller.exportSalesAbc({ month: "2026-12", dimension: "category", categoryView: "tree" })).filename).toMatch(/arvore/);
    await expect(caller.salesAbc({ metric: "revenue", dimension: "category", categoryView: "flat" as any })).rejects.toThrow();
    fetch.mockResolvedValue({ ...report, categoryView: "tree", tree: { ...tree, nodes: [{ ...tree.nodes[0], depth: -1 }] } });
    await expect(caller.salesAbc({ metric: "revenue", dimension: "category", categoryView: "tree" })).rejects.toThrow();
  });

  it("serves brands to ADMIN only and forwards the brand on edit", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as Role[]) {
      await expect(commerceRouter.createCaller(context(role)).productBrands()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(commerceRouter.createCaller(context(role)).createProductBrand({ name: "Marca" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ id, name: "Marca Fictícia", active: true, version: 0 });
    await caller.createProductBrand({ name: "Marca Fictícia", orgId: "forged" } as any);
    expect(fetch.mock.calls[0][1]).toBe("/commerce/product-brands");
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ name: "Marca Fictícia" });
    fetch.mockClear();
    await caller.updateProductBrand({ id, expectedVersion: 2, active: false });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/product-brands/${id}/edit`);
    fetch.mockClear();
    fetch.mockResolvedValue({ ...product, id, brandId: id, version: 1 });
    await caller.updateProduct({ id, expectedVersion: 0, brandId: id });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 0, brandId: id });
    fetch.mockReset();
    await expect(caller.updateProduct({ id, expectedVersion: 0, brandId: "marca" } as any)).rejects.toThrow();
    await expect(caller.createProductBrand({ name: "=cmd" })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("kit cost boundary (ECOM-03)", () => {
  const kitId = "0d1e2f3a-4b5c-4d6e-8f7a-8b9c0d1e2f3a";
  const payload = {
    kit: { id: kitId, sku: "KIT", name: "Kit", currency: "BRL", saleCents: 2000 }, at: null, totalCents: 400, complete: false,
    unknownComponents: ["LEGADO"], fitsSaleLine: true, marginCents: null,
    components: [
      { componentId: kitId, sku: "CABO", name: "Cabo", quantity: 1, unitCostCents: 400, lineCostCents: 400 },
      { componentId: kitId, sku: "LEGADO", name: "Legado", quantity: 2, unitCostCents: null, lineCostCents: null },
    ],
  };
  it("is ADMIN-only, encodes the date and keeps unknown costs as null", async () => {
    await expect(commerceRouter.createCaller(context("STAFF")).kitCost({ kitId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(payload);
    const r = await caller.kitCost({ kitId, at: "2026-12-01T00:00:00.000Z" });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/products/${kitId}/kit-cost?at=2026-12-01T00%3A00%3A00.000Z`);
    expect(r.components[1].unitCostCents).toBeNull();
    fetch.mockResolvedValue({ ...payload, components: [{ ...payload.components[0], unitCostCents: -1 }] });
    await expect(caller.kitCost({ kitId })).rejects.toThrow();
    await expect(caller.kitCost({ kitId: "nao-e-uuid" })).rejects.toThrow();
  });
});

describe("technical sheet inheritance boundary (ECOM-02)", () => {
  const productId = "4a5b6c7d-8e9f-4a0b-9c1d-2e3f4a5b6c7d";
  const payload = {
    product: { id: productId, sku: "CABO-AZUL", name: "Cabo azul", kind: "VARIANT", version: 2 },
    parent: { id: productId, sku: "CABO", name: "Cabo" },
    items: [
      { name: "Material", value: "Cobre", unit: null, origin: "INHERITED", inherited: null },
      { name: "tensao", value: "1000", unit: "V", origin: "OVERRIDDEN", inherited: { name: "Tensão", value: "750", unit: "V" } },
    ],
    hiddenParentItems: ["Cor"],
    policy: "p",
  };
  it("is ADMIN-only and rejects unknown origins", async () => {
    await expect(commerceRouter.createCaller(context("VIEWER")).technicalSheet({ productId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(payload);
    expect((await caller.technicalSheet({ productId })).items[1].inherited?.value).toBe("750");
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/products/${productId}/technical-sheet`);
    fetch.mockResolvedValue({ ...payload, items: [{ ...payload.items[0], origin: "COPIED" }] });
    await expect(caller.technicalSheet({ productId })).rejects.toThrow();
    await expect(caller.technicalSheet({ productId: "x" })).rejects.toThrow();
  });
});

describe("kit composition boundary (ECOM-03)", () => {
  const kitId = "2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b";
  const compId = "3f4a5b6c-7d8e-4f9a-8b1c-2d3e4f5a6b7c";
  const kit = { id: kitId, sku: "KIT", name: "Kit", saleCents: 2000, currency: "BRL" };
  const history = {
    kit, tracked: true,
    revisions: [{ id: kitId, version: 2, source: "EDIT", sourceLabel: "Alteração de composição", reason: null, actorUserId: null, effectiveAt: "2026-12-01T00:00:00Z", current: true, components: [{ productId: compId, sku: "A", name: "A", quantity: 2 }] }],
  };
  const evaluation = { components: [{ productId: compId, sku: "A", name: "A", quantity: 2, kind: "SIMPLE", active: true, unitCostCents: null, available: 5 }], totalCents: 0, complete: false, unknownComponents: ["A"], availableKits: 2 };
  const preview = { kit, currentVersion: 2, editable: true, changed: true, blockers: [], changes: [{ productId: compId, sku: "A", name: "A", quantityBefore: 1, quantityAfter: 2, change: "CHANGED" }], before: evaluation, after: evaluation, policy: "p" };
  it("is ADMIN-only, never sends orgId, keeps unknown cost as null and rejects unknown sources", async () => {
    await expect(commerceRouter.createCaller(context("MANAGER")).kitComposition({ kitId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(commerceRouter.createCaller(context("STAFF")).editKitComposition({ kitId, expectedVersion: 1, entryKey: "kc-12345678", components: [{ productId: compId, quantity: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(history);
    expect((await caller.kitComposition({ kitId })).revisions[0].current).toBe(true);
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/products/${kitId}/composition`);
    fetch.mockResolvedValue(preview);
    const r = await caller.previewKitComposition({ kitId, expectedVersion: 2, components: [{ productId: compId, quantity: 2 }] });
    expect(r.after.components[0].unitCostCents).toBeNull();
    expect(fetch.mock.calls[1][1]).toBe(`/commerce/products/${kitId}/composition/preview`);
    expect(Object.keys(JSON.parse(fetch.mock.calls[1][2]!.body as string)).sort()).toEqual(["components", "expectedVersion"]);
    fetch.mockResolvedValue(history);
    await caller.editKitComposition({ kitId, expectedVersion: 2, entryKey: "kc-12345678", reason: " Troca ", components: [{ productId: compId, quantity: 2 }] });
    expect(fetch.mock.calls[2][1]).toBe(`/commerce/products/${kitId}/composition`);
    fetch.mockResolvedValue({ ...history, revisions: [{ ...history.revisions[0], source: "IMPORTED" }] });
    await expect(caller.kitComposition({ kitId })).rejects.toThrow();
    await expect(caller.previewKitComposition({ kitId, expectedVersion: 2, components: [] })).rejects.toThrow();
    await expect(caller.previewKitComposition({ kitId, expectedVersion: 2, components: [{ productId: compId, quantity: 0 }] })).rejects.toThrow();
  });
});

describe("price history boundary (ECOM-06)", () => {
  const productId = "1e2f3a4b-5c6d-4e7f-9a8b-9c0d1e2f3a4b";
  const payload = {
    product: { id: productId, sku: "CABO", name: "Cabo", kind: "SIMPLE", saleCents: 1300, currency: "BRL" }, tracked: true,
    historyStartsAt: "2026-12-07T12:00:00.000Z", priceAt: { at: "2026-12-01T00:00:00.000Z", priceCents: null },
    revisions: [{ id: productId, sequence: 2, priceCents: 1300, previousPriceCents: 1000, source: "MANUAL_EDIT", sourceLabel: "Edição manual", reason: null, effectiveAt: "2026-12-07T13:00:00Z", actorUserId: null }],
  };
  it("is ADMIN-only, encodes the date, keeps 'no record' as null and rejects unknown sources", async () => {
    await expect(commerceRouter.createCaller(context("VIEWER")).priceHistory({ productId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(payload);
    const r = await caller.priceHistory({ productId, at: "2026-12-01T00:00:00.000Z" });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/products/${productId}/prices?at=2026-12-01T00%3A00%3A00.000Z`);
    expect(r.priceAt?.priceCents).toBeNull();
    fetch.mockResolvedValue({ ...payload, revisions: [{ ...payload.revisions[0], source: "PROMOTION" }] });
    await expect(caller.priceHistory({ productId })).rejects.toThrow();
    await expect(caller.priceHistory({ productId, at: "ontem" })).rejects.toThrow();
  });
});

describe("stock aging boundary (ECOM-18)", () => {
  const id = "2f3a4b5c-6d7e-4f8a-9b0c-1d2e3f4a5b6c";
  const payload = {
    generatedAt: "x", currency: "BRL",
    filters: { days: 90, status: "active", sort: "value", class: "all", categoryId: id, brandId: null },
    summary: { stagnant: 1, neverSold: 1, new: 0, moving: 2, withoutAvailable: 0, immobilizedCents: 5000, stagnantCents: 5000, neverSoldCents: 0, stockCents: 9000, unknownCostProducts: 1 },
    total: 2, page: 1, pages: 1,
    rules: ["r"],
    rows: [
      { productId: id, sku: "PARADO", name: "Parado", kind: "SIMPLE", active: true, category: null, brand: null, class: "STAGNANT", classLabel: "Parado", daysWithoutSale: 120, daysSinceCreated: 400, lastSaleAt: "2026-08-09T00:00:00Z", lastEntryAt: null, createdAt: "x", available: 10, reserved: 0, damaged: 0, unitCostCents: 500, immobilizedCents: 5000 },
      { productId: id, sku: "NUNCA", name: "Nunca", kind: "SIMPLE", active: true, category: null, brand: null, class: "NEVER_SOLD", classLabel: "Sem vendas", daysWithoutSale: null, daysSinceCreated: 200, lastSaleAt: null, lastEntryAt: null, createdAt: "x", available: 5, reserved: 0, damaged: 0, unitCostCents: null, immobilizedCents: null },
    ],
  };
  it("is ADMIN-only, forwards only validated filters and keeps missing values as null", async () => {
    await expect(commerceRouter.createCaller(context("MANAGER")).stockAging({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(payload);
    const r = await caller.stockAging({ days: 90, sort: "value", categoryId: id, orgId: "forged" } as any);
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/stock-aging?days=90&status=active&sort=value&class=all&categoryId=${id}`);
    expect(r.rows[1].immobilizedCents).toBeNull();
    // Comercial · Lote 6: busca e página são da API; sem página (aba antiga), o endereço continua o mesmo.
    await caller.stockAging({ q: " cabo & fio ", page: 2 });
    expect(fetch.mock.calls[1][1]).toBe("/commerce/stock-aging?days=90&status=active&sort=days&class=all&q=cabo+%26+fio&page=2");
    fetch.mockReset();
    for (const bad of [{ page: 0 }, { days: 45 }, { status: "deleted" }, { sort: "name" }, { categoryId: "x" }, { class: "MOVING" }]) {
      await expect(caller.stockAging(bad as any)).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValue({ ...payload, rows: [{ ...payload.rows[0], class: "MOVING" }] });
    await expect(caller.stockAging({})).rejects.toThrow();
    fetch.mockResolvedValue({ filename: "estoque-parado-90d.csv", csv: "x" });
    expect((await caller.exportStockAging({ days: 90 })).filename).toBe("estoque-parado-90d.csv");
    fetch.mockResolvedValue({ filename: "../x.csv", csv: "x" });
    await expect(caller.exportStockAging({ days: 90 })).rejects.toThrow();
  });
});

describe("margin integrity boundary", () => {
  it("keeps incomplete margins explicit and accepts reports from APIs without the new fields", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const id = "3a4b5c6d-7e8f-4a9b-8c0d-1e2f3a4b5c6d";
    const base = {
      month: "2026-12", timezone: "UTC", currency: "BRL", metric: "margin", dimension: "product",
      thresholds: { aPct: 80, bPct: 95 }, total: 1200, grandTotal: 1200, excludedOtherCurrencyOrders: 0, generatedAt: "x",
      rows: [{ productId: id, customerId: null, sku: "LEGADO", name: "Legado", orders: 1, quantity: 1, revenueCents: 900, marginCents: 0, value: 0, rank: null, sharePct: null, cumulativePct: null, abcClass: null }],
    };
    fetch.mockResolvedValue({
      ...base,
      margin: { knownCents: 1200, complete: false, unknownCostLines: 1, unknownCostRevenueCents: 900, policy: "p" },
      rows: [{ ...base.rows[0], marginComplete: false, unknownCostRevenueCents: 900 }],
    });
    const r = await caller.salesAbc({ metric: "margin" });
    expect(r.margin).toMatchObject({ complete: false, unknownCostRevenueCents: 900 });
    expect(r.rows[0].marginComplete).toBe(false);
    fetch.mockResolvedValue(base);
    const old = await caller.salesAbc({ metric: "margin" });
    expect(old.margin).toBeNull();
    expect(old.rows[0]).toMatchObject({ marginComplete: true, unknownCostRevenueCents: 0 });
  });
});

describe("sales order edit boundary (ECOM-07)", () => {
  const id = "4b5c6d7e-8f9a-4b0c-9d1e-2f3a4b5c6d7e";
  const plan = {
    orderId: id, version: 0, editable: true, blockers: [], changed: true, policy: "p",
    lines: [{ productId: id, sku: "CABO", name: "Cabo", change: "CHANGED", quantityBefore: 2, quantityAfter: 4, unitPriceBefore: 1000, unitPriceAfter: 900, totalBefore: 2000, totalAfter: 3600 }],
    stock: [{ productId: id, sku: "CABO", name: "Cabo", reservedBefore: 2, reservedAfter: 4, delta: 2, available: 10, sufficient: true }],
    totals: { before: { subtotalCents: 2000, discountCents: 0, shippingCents: 0, totalCents: 2000 }, after: { subtotalCents: 3600, discountCents: 0, shippingCents: 0, totalCents: 3600 } },
    notes: { before: null, after: null },
  };
  it("is ADMIN-only, never forwards orgId and validates the plan", async () => {
    await expect(commerceRouter.createCaller(context("STAFF")).previewSalesOrderEdit({ id, expectedVersion: 0, lines: [{ productId: id, quantity: 1 }] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue(plan);
    await caller.previewSalesOrderEdit({ id, expectedVersion: 0, lines: [{ productId: id, quantity: 4, unitPriceCents: 900 }], orgId: "forged" } as any);
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/sales-orders/${id}/edit/preview`);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 0, lines: [{ productId: id, quantity: 4, unitPriceCents: 900 }] });
    fetch.mockReset();
    for (const bad of [{ lines: [] }, { lines: [{ productId: id, quantity: 0 }] }, { lines: [{ productId: "x", quantity: 1 }] }]) {
      await expect(caller.previewSalesOrderEdit({ id, expectedVersion: 0, ...(bad as any) })).rejects.toThrow();
    }
    await expect(caller.editSalesOrder({ id, expectedVersion: 0, lines: [{ productId: id, quantity: 1 }] } as any)).rejects.toThrow(); // entryKey required
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValue({ ...plan, stock: [{ ...plan.stock[0], reservedAfter: -1 }] });
    await expect(caller.previewSalesOrderEdit({ id, expectedVersion: 0, lines: [{ productId: id, quantity: 1 }] })).rejects.toThrow();
  });
});

describe("category hierarchy boundary (ECOM-01)", () => {
  const id = "5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f";
  it("forwards parent, move and catalog filter, keeps brands flat and accepts flat legacy responses", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ id, name: "Cabos", active: true, version: 0, parentId: id });
    await caller.createProductCategory({ name: "Cabos", parentId: id });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ name: "Cabos", parentId: id });
    fetch.mockClear();
    await caller.updateProductCategory({ id, expectedVersion: 1, parentId: "" });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 1, parentId: "" });
    fetch.mockClear();
    fetch.mockResolvedValue({ id, name: "Marca", active: true, version: 0 });
    await caller.updateProductBrand({ id, expectedVersion: 0, parentId: id } as any);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 0 }); // brands have no parent
    fetch.mockClear();
    fetch.mockResolvedValue({ items: [], total: 0, page: 1, pages: 1 });
    await caller.products({ page: 1, q: "", categoryId: id });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/products?page=1&q=&categoryId=${id}`);
    fetch.mockResolvedValue([{ id, name: "Plana", active: true, version: 0 }]);
    expect((await caller.productCategories())[0]).toMatchObject({ parentId: null, depth: 1 });
    await expect(caller.updateProductCategory({ id, expectedVersion: 0, parentId: "raiz" } as any)).rejects.toThrow();
  });
});

describe("product content boundary (ECOM-02)", () => {
  const id = "6d7e8f9a-0b1c-4d2e-9f3a-4b5c6d7e8f9a";
  it("preserves the product image URL, allows removal and rejects unsafe schemes", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    const imageUrl = "https://cdn.example.com/catalog/photo.jpg";
    fetch.mockResolvedValueOnce({ ...product, id, version: 1, imageUrl });
    await expect(caller.updateProduct({ id, expectedVersion: 0, imageUrl })).resolves.toMatchObject({ imageUrl });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toMatchObject({ imageUrl });

    fetch.mockResolvedValueOnce({ ...product, id, version: 2 });
    await expect(caller.updateProduct({ id, expectedVersion: 1, imageUrl: null })).resolves.toMatchObject({ imageUrl: null });
    expect(JSON.parse(fetch.mock.calls[1][2]!.body as string)).toMatchObject({ imageUrl: null });

    for (const url of ["http://cdn.example.com/photo.jpg", "javascript:alert(1)", "https://user:secret@cdn.example.com/photo.jpg"]) {
      await expect(caller.updateProduct({ id, expectedVersion: 2, imageUrl: url })).rejects.toThrow();
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("forwards content and sheet on edit, allows clearing and validates sizes", async () => {
    const caller = commerceRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ ...product, id, version: 1, shortDescription: "Resumo", technicalSheet: [{ name: "Tensão", value: "220", unit: "V" }] });
    const saved = await caller.updateProduct({ id, expectedVersion: 0, shortDescription: "Resumo", technicalSheet: [{ name: "Tensão", value: "220", unit: "V" }] });
    expect(saved.technicalSheet).toEqual([{ name: "Tensão", value: "220", unit: "V" }]);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 0, shortDescription: "Resumo", technicalSheet: [{ name: "Tensão", value: "220", unit: "V" }] });
    fetch.mockClear();
    await caller.updateProduct({ id, expectedVersion: 1, description: "", technicalSheet: null });
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ expectedVersion: 1, description: "", technicalSheet: null });
    fetch.mockReset();
    await expect(caller.updateProduct({ id, expectedVersion: 1, seoTitle: "x".repeat(71) })).rejects.toThrow();
    await expect(caller.updateProduct({ id, expectedVersion: 1, technicalSheet: Array.from({ length: 51 }, () => ({ name: "a", value: "b" })) })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValue({ ...product, id });
    expect((await caller.updateProduct({ id, expectedVersion: 1, name: "Filtro" })).technicalSheet).toBeNull(); // older API without the fields
  });
});

/**
 * Comercial · Lote 4 — API e Web são publicadas em separado, e uma aba aberta continua com o código que já carregou.
 * Os contratos abaixo são cópias congeladas do que a Web anterior (2875923; igual em produção, c721fe0) aceita e lê.
 * Remover junto com a compatibilidade: Plano Mestre, seção 22.2.
 */
describe("publicação separada da PR #1446", () => {
  const id = "0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d02";
  const page = { total: 1, page: 1, pages: 1 };
  const supplier = { id, orgId: "interno", name: "Fornecedor fictício", document: null, email: null, phone: null, notes: null, active: true, updatedAt: "2026-12-29T12:00:00.000Z" };
  const link = { productId: id, supplierSku: "CB-01", leadTimeDays: 7, lastCostCents: null, product: { sku: "CABO", name: "Cabo" } };
  const order = {
    id, status: "OPEN", currency: "BRL", totalCents: 100, notes: null, createdAt: "2026-12-29T12:00:00Z", expectedAt: null,
    supplier: { id, name: "Fornecedor fictício", document: null }, lineCount: 1, unitsOrdered: 1, unitsReceived: 0,
    receivedAt: null, canceledAt: null, cancelReason: null, paymentCondition: null, installmentCount: null, firstDueDays: null, intervalDays: null,
  };
  const totals = { OPEN: 1, PARTIALLY_RECEIVED: 0, RECEIVED: 0, CANCELED: 0 };
  const admin = () => commerceRouter.createCaller(context("ADMIN"));
  /** Trecho de tela da Web anterior: quebra se algum fornecedor vier sem a lista. */
  const oldScreen = (items: any[]) => items.map(s => [s.name, s.products.length, s.products.map((p: any) => `${p.product.sku} ${p.product.name} ${p.supplierSku} ${p.leadTimeDays}`)]);

  it("aba anterior com a Web nova: fornecedores continuam com os produtos vinculados", async () => {
    fetch.mockResolvedValue({ ...page, items: [{ ...supplier, products: [link] }, { ...supplier, products: [] }] });
    const answer = await admin().suppliers({ page: 1, q: "fio & cabo" });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/suppliers?page=1&q=fio%20%26%20cabo");
    expect(oldScreen(answer.items)).toEqual([["Fornecedor fictício", 1, ["CABO Cabo CB-01 7"]], ["Fornecedor fictício", 0, []]]);
    expect(answer.items[0]).not.toHaveProperty("orgId");
    // Sem a lista a tela anterior quebraria: a resposta é recusada em vez de seguir incompleta.
    fetch.mockResolvedValue({ ...page, items: [supplier] });
    await expect(admin().suppliers({})).rejects.toThrow();
  });

  it("aba anterior com a Web nova: a lista de compras aceita o pedido antigo e mantém os campos lidos", async () => {
    fetch.mockResolvedValue({ ...page, items: [order], totals, late: 0 });
    const answer = await admin().purchaseOrders({ page: 1, status: "OPEN" });
    expect(answer).toMatchObject({ total: 1, page: 1, pages: 1, totals, items: [{ id, lineCount: 1, unitsOrdered: 1, unitsReceived: 0, supplier: { name: "Fornecedor fictício" } }] });
  });

  it("a tela nova nunca recebe a lista de produtos", async () => {
    fetch.mockResolvedValue({ ...page, items: [{ ...supplier, linkedProducts: 1, openPurchaseOrders: 0, products: [link] }] });
    expect((await admin().supplierDirectory({})).items[0]).not.toHaveProperty("products");
    expect(fetch.mock.calls[0][1]).toBe("/commerce/suppliers/directory?page=1&active=all");
  });

  it("Web nova com API anterior: falha de leitura, nunca uma lista que ignorou os filtros", async () => {
    // A API anterior desconhece os filtros novos e responde a empresa inteira, sem `late`.
    fetch.mockResolvedValue({ ...page, items: [order], totals });
    await expect(admin().purchaseOrders({ delivery: "late" })).rejects.toThrow();
    // Na API anterior, `suppliers/:id` ainda trazia os produtos e não o total de compras.
    fetch.mockResolvedValue({ supplier: { ...supplier, products: [link] }, openPurchaseOrders: 0, purchaseOrders: [] });
    await expect(admin().supplier({ id })).rejects.toThrow();
  });
});

describe("Comercial · Lote 5 — Separação e envio", () => {
  const id = "0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d02", other = "0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d03";
  const admin = () => commerceRouter.createCaller(context("ADMIN"));
  const meta = { total: 1, page: 1, pages: 1 };
  const row = { id, createdAt: "2026-12-29T12:00:00Z", customer: null, hasNotes: true, charge: null, lineCount: 1, quantity: 5, shippedQuantity: 2 };
  const queue = { ...meta, items: [row], totals: { ALL: 1, NEW: 0, PARTIAL: 1, CHECKING: 0 }, pendingUnits: 3 };
  const detail = {
    id, shippedAt: "2026-12-29T12:00:00Z", carrier: "Correios", trackingCode: null, notes: null, author: null, lines: [{ id, productId: id, sku: "CABO", name: "Cabo", quantity: 2 }],
    order: { id, status: "OPEN", customer: null, charge: null, pendingUnits: 3 }, changes: [],
  };

  it("é só para administrador, e nada chega à API sem isso", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"] as Role[]) {
      const caller = commerceRouter.createCaller(context(role));
      for (const call of [() => caller.shippingQueue(), () => caller.shippingOrder({ id }), () => caller.shipments(), () => caller.shipment({ id }),
        () => caller.updateShipmentTracking({ id, carrier: "", trackingCode: "", expectedCarrier: null, expectedTrackingCode: null })])
        await expect(call()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("repassa só filtros validados e recusa identificador inválido", async () => {
    fetch.mockResolvedValue(queue);
    await admin().shippingQueue({ page: 2, q: " cabo & fio ", situation: "CHECKING", waitDays: 7, charge: "NONE", checking: [id, other], orgId: "alheia" } as any);
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/shipping/queue?page=2&q=cabo+%26+fio&situation=CHECKING&waitDays=7&charge=NONE&checking=${id}%2C${other}`);
    await admin().shippingQueue();
    expect(fetch.mock.calls[1][1]).toBe("/commerce/shipping/queue?page=1");
    fetch.mockReset();
    await expect(admin().shippingQueue({ checking: ["../products"] })).rejects.toThrow();
    await expect(admin().shippingQueue({ checking: Array(51).fill(id) })).rejects.toThrow();
    await expect(admin().shippingOrder({ id: "../products" })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a fila não carrega itens, e a bancada traz só o que a conferência usa", async () => {
    fetch.mockResolvedValue({ ...queue, items: [{ ...row, lines: [{ id }], notes: "texto" }] });
    const [item] = (await admin().shippingQueue()).items;
    expect(item).not.toHaveProperty("lines");
    expect(item).not.toHaveProperty("notes");
    const line = { id, productId: id, sku: "CABO", name: "Cabo", quantity: 5, shippedQuantity: 2, pending: 3, barcode: "789", kind: "SIMPLE", binLocation: null, components: [], unitCostCents: 999 };
    const order = { id, createdAt: "x", notes: null, customer: { id, name: "Ateliê", address: null, cpfCnpj: "interno", phone: "interno" }, charge: null, lines: [line], packageEstimate: null, sharedBarcodes: [{ barcode: "789", products: [{ productId: id, sku: "CABO", name: "Cabo" }, { productId: other, sku: "FIO", name: "Fio" }] }] };
    fetch.mockResolvedValue({ id, status: "OPEN", order, registered: null });
    const bench = await admin().shippingOrder({ id });
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/shipping/orders/${id}`);
    expect(JSON.stringify(bench)).not.toMatch(/interno|unitCostCents/);
    expect(bench.order!.sharedBarcodes[0].products).toHaveLength(2);
    // Sem saber dos códigos repetidos a leitura poderia contar o produto errado: a resposta é recusada.
    const { sharedBarcodes: _shared, ...incomplete } = order;
    fetch.mockResolvedValue({ id, status: "OPEN", order: incomplete, registered: null });
    await expect(admin().shippingOrder({ id })).rejects.toThrow();
  });

  it("o envio leva a chave e o que a tela viu, e a resposta aponta o envio desta tentativa", async () => {
    const sale = {
      id, status: "OPEN", channel: "DIRECT", customerId: null, customer: null, subtotalCents: 1000, discountCents: 0, shippingCents: 0, totalCents: 1000, currency: "BRL", notes: null, createdAt: "2026-12-29T12:00:00Z", fulfilledAt: null, canceledAt: null, cancelReason: null,
      lines: [], reservations: [], shipments: [{ id: other, carrier: null, trackingCode: null, notes: null, shippedAt: "2026-12-29T12:00:01Z", lines: [] }],
    };
    fetch.mockResolvedValue({ ...sale, shipmentId: id });
    const input = { id, entryKey: "tentativa-1", lines: [{ orderLineId: id, quantity: 2, shippedQuantity: 1 }] };
    const result = await admin().shipSalesOrder(input);
    expect([result.shipmentId, result.shipments[0].id]).toEqual([id, other]);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ entryKey: "tentativa-1", lines: input.lines });
    // Sem dizer qual foi o envio, a resposta não vale como confirmação: a tela pergunta pela chave.
    fetch.mockResolvedValue(sale);
    await expect(admin().shipSalesOrder(input)).rejects.toThrow();
  });

  it("aba anterior ao Lote 5 não envia: não chega nada à API e a tela pede para recarregar", async () => {
    const refused = { code: "CONFLICT", message: expect.stringMatching(/versão anterior\. Nada foi enviado agora\. Recarregue/) };
    const seen = { orderLineId: id, quantity: 2, shippedQuantity: 0 };
    await expect(admin().shipSalesOrder({ id, entryKey: "tentativa-1", lines: [{ orderLineId: id, quantity: 2 }] })).rejects.toMatchObject(refused);
    // Basta um item sem a informação.
    await expect(admin().shipSalesOrder({ id, entryKey: "tentativa-1", lines: [seen, { orderLineId: other, quantity: 1 }] })).rejects.toMatchObject(refused);
    await expect(admin().fulfillSalesOrder({ id })).rejects.toMatchObject(refused);
    // Sem permissão, continua sem permissão.
    await expect(commerceRouter.createCaller(context("STAFF")).fulfillSalesOrder({ id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a bancada pergunta pela tentativa sem resposta", async () => {
    const registered = { shipmentId: other, units: 2, toCharge: true };
    fetch.mockResolvedValue({ id, status: "FULFILLED", order: null, registered: { ...registered, entryKey: "interno" } });
    expect(await admin().shippingOrder({ id, attempt: "tentativa&1" })).toEqual({ id, status: "FULFILLED", order: null, registered });
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/shipping/orders/${id}?attempt=tentativa%261`);
    await expect(admin().shippingOrder({ id, attempt: "curta" })).rejects.toThrow();
  });

  it("a correção de rastreio leva só transportadora, rastreio e o que a pessoa viu", async () => {
    fetch.mockResolvedValue({ ...detail, trackingCode: "BR1" });
    await admin().updateShipmentTracking({ id, carrier: " Correios ", trackingCode: " BR1 ", expectedCarrier: "Correios", expectedTrackingCode: null, lines: [{ orderLineId: id, quantity: 9 }], notes: "x" } as any);
    const [, path, init] = fetch.mock.calls[0];
    expect([path, init!.method]).toEqual([`/commerce/shipping/shipments/${id}`, "PATCH"]);
    expect(JSON.parse(init!.body as string)).toEqual({ carrier: "Correios", trackingCode: "BR1", expectedCarrier: "Correios", expectedTrackingCode: null });
    fetch.mockReset();
    await expect(admin().updateShipmentTracking({ id, carrier: "x".repeat(81), trackingCode: "", expectedCarrier: null, expectedTrackingCode: null })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("aba anterior com a Web nova: fila e pedido continuam legíveis no contrato antigo", async () => {
    const old = { id, createdAt: "2026-12-02T12:00:00Z", customer: null, partiallyShipped: false, lines: [{ id, sku: "CABO", name: "Cabo", quantity: 2, shippedQuantity: 0, pending: 2, barcode: null, kind: "SIMPLE" }] };
    fetch.mockResolvedValue(queuePage([old]));
    const answer = await admin().pickingQueue({ page: 1, q: "" });
    expect(answer.items[0]).toMatchObject({ pickingRoute: [], packageEstimate: null, lines: [{ pending: 2, components: [] }] });
    // A aba da produção (c721fe0) chama sem entrada e percorre uma lista.
    fetch.mockResolvedValue([old]);
    expect(await admin().pickingQueue()).toEqual([expect.objectContaining({ id, pickingRoute: [], packageEstimate: null })]);
    expect(fetch.mock.calls.at(-1)?.[1]).toBe("/commerce/sales-orders/picking-queue");
    fetch.mockResolvedValue({ id, status: "OPEN", order: old });
    expect((await admin().pickingOrder({ id })).order?.id).toBe(id);
  });

  it("Web nova com API anterior: falha de leitura, nunca uma fila no formato antigo", async () => {
    fetch.mockResolvedValue(queuePage([]));
    await expect(admin().shippingQueue()).rejects.toThrow();
  });
});
