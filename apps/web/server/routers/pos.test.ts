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
  salesCount: 0, totalSoldCents: 0, cash: null, byMethod: null, movements: null, sales: null,
};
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
      fetch.mockResolvedValue({ items: [] });
      if (supervise) await expect(caller.sessions({})).resolves.toEqual({ items: [] });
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
    fetch.mockResolvedValue({ order: { id, channel: "POS", status: "FULFILLED", totalCents: 1000, currency: "BRL", lines: [] }, payments: [{ method: "CASH", amountCents: 1000, tenderedCents: 2000, changeCents: 1000 }] });
    const sold = await caller.sell({ entryKey: "sale-12345678", expectedCurrency: "BRL", lines: [{ productId: id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 1000, tenderedCents: 2000 }] });
    expect(sold.payments[0].changeCents).toBe(1000);
    expect(fetch.mock.calls[1][1]).toBe("/commerce/pos/sales");
    fetch.mockResolvedValue({ order: { id, channel: "INTERNAL", status: "OPEN", totalCents: 1000, currency: "BRL" }, payments: [] });
    await expect(caller.sell({ entryKey: "sale-12345678", expectedCurrency: "BRL", lines: [{ productId: id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 1000 }] })).rejects.toThrow();
    fetch.mockResolvedValue({ ...session, status: "CLOSED", closedAt: "2026-12-10T18:00:00Z", cash: { openingCents: 0, suppliesCents: 0, withdrawalsCents: 0, cashSalesCents: 0, changeGivenCents: 0, expectedCents: 0, countedCents: 10, differenceCents: 10 }, byMethod: [], movements: [], sales: [] });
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

  it("restricts refunds and reversals to supervisors and validates their contracts (ADR 0005 phase 1)", async () => {
    const staffCaller = posRouter.createCaller(context("STAFF"));
    await expect(staffCaller.refundable({ orderId: id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staffCaller.refund({ entryKey: "rf-12345678", salesOrderId: id, salesReturnId: id, method: "CASH", amountCents: 1, sessionId: id, reason: "Teste" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staffCaller.reverseMovement({ movementId: id, entryKey: "rv-12345678", reason: "Erro" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(staffCaller.pendingRefunds()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const caller = posRouter.createCaller(context("MANAGER"));
    const refundRow = { id, salesOrderId: id, salesReturnId: id, sessionId: null, method: "PIX", amountCents: 600, status: "PENDING_CONFIRMATION", reason: "Devolução", createdAt: "2026-12-01T12:00:00Z", authorizedByUserId: "u1", confirmedAt: null, confirmationRef: null, canceledAt: null, cancelReason: null };
    const refundable = { orderId: id, receiptNumber: "PDV-5B6C7D8E", currency: "BRL", totalCents: 2350, byMethod: [{ method: "PIX", paidCents: 1000, refundedCents: 600 }], returns: [{ id, createdAt: "2026-12-01T12:00:00Z", reason: "x", creditCents: 2000, refundedCents: 600, remainingCents: 1400 }], refunds: [refundRow], lines: [{ id, sku: "A", name: "A", quantity: 2, returnedQuantity: 2, unitPriceCents: 1000 }] };
    fetch.mockResolvedValue(refundable);
    await caller.refund({ entryKey: "rf-12345678", salesOrderId: id, salesReturnId: id, method: "PIX", amountCents: 600, reason: " Devolução " });
    expect(fetch.mock.calls[0][1]).toBe("/commerce/pos/refunds");
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ entryKey: "rf-12345678", salesOrderId: id, salesReturnId: id, method: "PIX", amountCents: 600, reason: "Devolução" });
    await expect(caller.refund({ entryKey: "rf-12345678", salesOrderId: id, salesReturnId: id, method: "PIX", amountCents: 0, reason: "Teste" })).rejects.toThrow();
    fetch.mockResolvedValue({ ...refundRow, status: "CONFIRMED", confirmedAt: "2026-12-01T13:00:00Z", confirmationRef: "E2E" });
    expect((await caller.confirmRefund({ refundId: id, confirmationRef: "E2E" })).status).toBe("CONFIRMED");
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/pos/refunds/${id}/confirm`);
    await expect(caller.cancelRefund({ refundId: id, reason: "x" })).rejects.toThrow();
    fetch.mockResolvedValue({ reversed: true });
    await caller.reverseMovement({ movementId: id, entryKey: "rv-12345678", reason: "Lançado em duplicidade" });
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/pos/movements/${id}/reverse`);
    fetch.mockResolvedValue({ ...refundable, refunds: [{ ...refundRow, status: "REVERTED" }] });
    await expect(caller.refundable({ orderId: id })).rejects.toThrow();
  });

  it("§31: cash report is supervisor-only, forwards the period and validates the contract", async () => {
    await expect(posRouter.createCaller(context("STAFF")).cashReport({ from: "2026-11-01", to: "2026-11-30" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const totals = {
      sessions: 1, openSessions: 0, salesCount: 2, totalSoldCents: 3350, receivedByMethod: { CASH: 1350, PIX: 1000, CARD: 1000, TRANSFER: 0, OTHER: 0 }, changeGivenCents: 650,
      suppliesCents: 2000, withdrawalsCents: 1000, reversedSuppliesCents: 2000, reversedWithdrawalsCents: 0, reversalsCount: 1, cashRefundsCents: 500,
      refundsOnSales: { confirmedCents: 500, pendingCents: 1000, canceledCount: 0 }, closedSessions: 1, expectedCents: 9850, countedCents: 9800, differenceCents: -50, sessionsWithDifference: 1,
    };
    const report = {
      scope: { from: "2026-11-01", to: "2026-11-30", timeZone: "America/Sao_Paulo", operatorUserId: id, basis: "b" },
      totalsByCurrency: [{ currency: "BRL", ...totals }],
      operators: [{ operatorUserId: id, operatorName: "Operadora Fictícia", currency: "BRL", ...totals }],
      sessions: { page: 2, pages: 2, total: 51, items: [{ id, operatorUserId: id, operatorName: null, status: "CLOSED", currency: "BRL", openedAt: "x", closedAt: "y", openingCents: 10000, expectedNowCents: null, ...totals }] },
      ledgerCheck: { paymentsCents: 3350, ledgerCents: 3350, matches: true },
      definitions: { differenceCents: "contado − esperado" },
    };
    fetch.mockResolvedValue(report);
    const manager = posRouter.createCaller(context("MANAGER"));
    await expect(manager.cashReport({ from: "2026-11-01", to: "2026-11-30", operatorUserId: id, page: 2 })).resolves.toMatchObject({ operators: [{ differenceCents: -50 }] });
    expect(fetch.mock.calls.at(-1)![1]).toBe(`/commerce/pos/reports/cash?from=2026-11-01&to=2026-11-30&operatorUserId=${id}&page=2`);
    fetch.mockResolvedValue({ ...report, ledgerCheck: { paymentsCents: 1, ledgerCents: 1 } });
    await expect(manager.cashReport({ from: "2026-11-01", to: "2026-11-30" })).rejects.toThrow();
    fetch.mockResolvedValue({ filename: "caixa-2026-11-01_a_2026-11-30.csv", rows: 1, csv: "\ufeffx" });
    await expect(manager.exportCashReport({ from: "2026-11-01", to: "2026-11-30" })).resolves.toMatchObject({ rows: 1 });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/commerce/pos/reports/cash/export?from=2026-11-01&to=2026-11-30");
    await expect(manager.cashReport({ from: "2026-11-01", to: "2026-11-30", operatorUserId: "nao-uuid" })).rejects.toThrow();
  });
});
