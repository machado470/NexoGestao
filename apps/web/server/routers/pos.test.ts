import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient", () => ({ nexoFetch: vi.fn() }));
import { nexoFetch } from "../_core/nexoClient";
import { posRouter } from "./pos";
import { can, type Role } from "../../client/src/lib/rbac";
import { canVisitMobileRoute } from "../../client/src/lib/mobile-navigation";

const fetch = vi.mocked(nexoFetch);
const context = (role: string) => ({ user: { token: "local-audit-token", validated: true, role }, req: { headers: {}, cookies: {} }, res: {} }) as any;
const id = "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e";
const session = {
  id, status: "OPEN", currency: "BRL", operatorUserId: "u1", operatorName: null, openedAt: "2026-12-10T12:00:00Z", closedAt: null,
  salesCount: 0, totalSoldCents: 0, drawer: { openingCents: 0, suppliesCents: 0, withdrawalsCents: 0, reversedSuppliesCents: 0, reversedWithdrawalsCents: 0 }, closedByName: null, cash: null, byMethod: null, movements: null,
};
const paged = { total: 0, page: 1, pages: 1, items: [] };
const team = { currency: "BRL", totals: { all: { count: 0, soldCents: 0 }, open: { count: 0, stale: 0 }, difference: { count: 0, cents: 0 } }, pendingRefunds: { count: 0, cents: 0 }, operators: [], ...paged };
beforeEach(() => fetch.mockReset());

describe("POS boundary (ECOM-20)", () => {
  it.each([["ADMIN", true, true], ["MANAGER", true, true], ["STAFF", true, false], ["VIEWER", false, false]] as const)(
    "aligns permissions with the API for %s",
    async (role, operate, supervise) => {
      expect(can(role as Role, "pos:operate")).toBe(operate);
      expect(can(role as Role, "pos:supervise")).toBe(supervise);
      expect(canVisitMobileRoute(role as Role, "/pos")).toBe(operate);
      const caller = posRouter.createCaller(context(role));
      fetch.mockResolvedValue({ session: null });
      if (operate) await expect(caller.currentSession()).resolves.toEqual({ session: null });
      else await expect(caller.currentSession()).rejects.toMatchObject({ code: "FORBIDDEN" });
      fetch.mockResolvedValue(team);
      if (supervise) await expect(caller.sessions({})).resolves.toEqual(team);
      else await expect(caller.sessions({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  );

  it("forwards only validated input (never an orgId) and validates responses", async () => {
    const caller = posRouter.createCaller(context("STAFF"));
    fetch.mockResolvedValue({ session });
    await caller.openSession({ entryKey: "open-12345678", expectedCurrency: "BRL", openingCashCents: 5000 });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/pos/session");
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ entryKey: "open-12345678", expectedCurrency: "BRL", openingCashCents: 5000 });
    await expect(caller.openSession({ entryKey: "open-12345678", expectedCurrency: "BRL", openingCashCents: -1 })).rejects.toThrow();
    await expect(caller.recordMovement({ entryKey: "mv-12345678", kind: "WITHDRAWAL", amountCents: 0, reason: "Sangria" })).rejects.toThrow();
    await expect(caller.sell({ entryKey: "sale-12345678", expectedCurrency: "BRL", lines: [], payments: [{ method: "PIX", amountCents: 1 }] })).rejects.toThrow();
    await expect(caller.sell({ entryKey: "sale-12345678", expectedCurrency: "BRL", lines: [{ productId: id, quantity: 1 }], payments: [{ method: "BOLETO" as any, amountCents: 1 }] })).rejects.toThrow();
    fetch.mockResolvedValue({ order: { id, channel: "POS", status: "FULFILLED", totalCents: 1000, currency: "BRL", lines: [] }, payments: [{ method: "CASH", amountCents: 1000, tenderedCents: 2000, changeCents: 1000 }], replayed: false });
    const sold = await caller.sell({ entryKey: "sale-12345678", expectedCurrency: "BRL", lines: [{ productId: id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 1000, tenderedCents: 2000 }] });
    expect(sold.payments[0].changeCents).toBe(1000);
    expect(fetch.mock.calls[1][1]).toBe("/commerce/pos/sales");
    fetch.mockResolvedValue({ order: { id, channel: "INTERNAL", status: "OPEN", totalCents: 1000, currency: "BRL" }, payments: [] });
    await expect(caller.sell({ entryKey: "sale-12345678", expectedCurrency: "BRL", lines: [{ productId: id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 1000 }] })).rejects.toThrow();
    fetch.mockResolvedValue({ ...session, status: "CLOSED", closedAt: "2026-12-10T18:00:00Z", cash: { openingCents: 0, suppliesCents: 0, withdrawalsCents: 0, reversedSuppliesCents: 0, reversedWithdrawalsCents: 0, cashRefundsCents: 0, cashSalesCents: 0, changeGivenCents: 0, expectedCents: 0, countedCents: 10, differenceCents: 10 }, byMethod: [], movements: [] });
    expect((await caller.closeSession({ sessionId: id, countedCashCents: 10 })).cash?.differenceCents).toBe(10);
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/pos/sessions/${id}/close`);
    expect(JSON.parse(fetch.mock.calls.at(-1)![2]!.body as string)).toEqual({ countedCashCents: 10 });
    fetch.mockResolvedValue([{ id, sku: "A", name: "A", barcode: null, kind: "SIMPLE", saleCents: 100, currency: "BRL", available: 1 }]);
    await caller.products({ q: "Cabo & fio" });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/commerce/pos/products?q=Cabo+%26+fio");
  });

  it("looks up customers with minimal data and validates the non-fiscal receipt (§26)", async () => {
    const caller = posRouter.createCaller(context("STAFF"));
    await expect(caller.customers({ q: "a" })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValue([{ id, name: "Ana", phoneHint: "final 1234" }]);
    expect((await caller.customers({ q: "Ana & Cia" }))[0].phoneHint).toBe("final 1234");
    expect(fetch.mock.calls[0][1]).toBe("/commerce/pos/customers?q=Ana+%26+Cia");
    await expect(posRouter.createCaller(context("VIEWER")).receipt({ orderId: id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const receipt = {
      receiptNumber: "PDV-5B6C7D8E", orderId: id, issuedAt: "2026-12-01T12:00:00Z", organizationName: "Loja fictícia", operatorName: null, sessionId: id,
      customerName: null, currency: "BRL", lines: [{ sku: "A", name: "A", quantity: 1, unitPriceCents: 100, totalCents: 100, returnedQuantity: 0 }],
      subtotalCents: 100, discountCents: 0, totalCents: 100, payments: [{ method: "PIX", amountCents: 100, tenderedCents: null, changeCents: 0 }], changeCents: 0,
      hasReturns: false, notice: "Documento sem valor fiscal.",
    };
    fetch.mockResolvedValue(receipt);
    expect((await caller.receipt({ orderId: id })).receiptNumber).toBe("PDV-5B6C7D8E");
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/pos/sales/${id}/receipt`);
    fetch.mockResolvedValue({ ...receipt, receiptNumber: "NFCE-123" });
    await expect(caller.receipt({ orderId: id })).rejects.toThrow();
  });

  it("records return and refund as one supervised operation and never invents the refund status (Lote 7)", async () => {
    const staff = posRouter.createCaller(context("STAFF"));
    const give = { orderId: id, entryKey: "return-12345678", reason: " Troca ", expectedCents: 600, lines: [{ orderLineId: id, quantity: 1, condition: "SELLABLE" as const }] };
    await expect(staff.returnQuote({ orderId: id, lines: [] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staff.returnAndRefund(give)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staff.refundReturned({ orderId: id, entryKey: "refund-12345678", reason: "Troca", expectedCents: 600 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staff.confirmRefund({ refundId: id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staff.reverseMovement({ movementId: id, entryKey: "rv-12345678", reason: "Erro" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const manager = posRouter.createCaller(context("MANAGER"));
    const refund = { id, method: "PIX", amountCents: 600, status: "PENDING_CONFIRMATION", createdAt: "x", confirmedAt: null, confirmationRef: null, canceledAt: null, cancelReason: null };
    const sale = {
      id, receiptNumber: "PDV-5B6C7D8E", createdAt: "x", currency: "BRL", customerName: null, operatorName: null, subtotalCents: 600, discountCents: 0, totalCents: 600,
      lines: [{ id, sku: "A", name: "A", quantity: 1, returnedQuantity: 1, unitPriceCents: 600 }], payments: [{ method: "PIX", amountCents: 600, tenderedCents: null, changeCents: 0 }],
      returns: [{ id, createdAt: "x", reason: "Troca", creditCents: 600, lines: [{ name: "A", quantity: 1, damaged: false }] }], refunds: [refund], unrefundedCents: 0,
    };
    fetch.mockResolvedValue(sale);
    expect((await manager.returnAndRefund(give)).refunds[0].status).toBe("PENDING_CONFIRMATION");
    expect(fetch.mock.calls[0][1]).toBe(`/commerce/pos/sales/${id}/return-refund`);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ entryKey: give.entryKey, reason: "Troca", expectedCents: 600, lines: give.lines });
    await expect(manager.returnAndRefund({ ...give, lines: [] })).rejects.toThrow();
    fetch.mockResolvedValue({ ...sale, refunds: [{ ...refund, status: "REVERTED" }] });
    await expect(manager.returnAndRefund(give)).rejects.toThrow();
    fetch.mockResolvedValue({ status: "CONFIRMED" });
    await expect(manager.confirmRefund({ refundId: id, confirmationRef: "E2E" })).resolves.toEqual({ status: "CONFIRMED" });
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/pos/refunds/${id}/confirm`);
    await expect(manager.cancelRefund({ refundId: id, reason: "x" })).rejects.toThrow();
    fetch.mockResolvedValue({ reversed: true });
    await manager.reverseMovement({ movementId: id, entryKey: "rv-12345678", reason: "Lançado em duplicidade" });
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/pos/movements/${id}/reverse`);
  });

  it("lists sales and rechecks a lost attempt for whoever sells; the API decides the scope (Lote 7)", async () => {
    const staff = posRouter.createCaller(context("STAFF"));
    fetch.mockResolvedValue({ currency: "BRL", totals: { all: { count: 0, cents: 0 }, returned: { count: 0, cents: 0 }, pending: { count: 0, cents: 0 } }, operators: [], ...paged });
    await staff.sales({ q: "Cabo & fio", period: "all", situation: "pending" });
    expect(fetch.mock.calls[0][1]).toContain("/commerce/pos/sales?q=Cabo+%26+fio&period=all&situation=pending");
    await expect(staff.sales({ period: "ontem" as any })).rejects.toThrow();
    fetch.mockResolvedValue({ sale: null });
    await expect(staff.attempt({ entryKey: "sale-12345678" })).resolves.toEqual({ sale: null });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/commerce/pos/attempts/sale-12345678");
    await expect(posRouter.createCaller(context("VIEWER")).sales({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("exports the cash sheet for supervisors only (§31)", async () => {
    await expect(posRouter.createCaller(context("STAFF")).exportCashReport({ from: "2026-11-01", to: "2026-11-30" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const manager = posRouter.createCaller(context("MANAGER"));
    fetch.mockResolvedValue({ filename: "caixa-2026-11-01_a_2026-11-30.csv", rows: 1, csv: "\ufeffx" });
    await expect(manager.exportCashReport({ from: "2026-11-01", to: "2026-11-30" })).resolves.toMatchObject({ rows: 1 });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/commerce/pos/reports/cash/export?from=2026-11-01&to=2026-11-30");
    await expect(manager.exportCashReport({ from: "2026-11-01", to: "2026-11-30", operatorUserId: "nao-uuid" })).rejects.toThrow();
  });
});
