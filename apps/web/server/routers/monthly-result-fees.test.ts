import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient", () => ({ nexoFetch: vi.fn() }));
import { nexoFetch } from "../_core/nexoClient";
import { expensesRouter } from "./expenses";
import { feesDisplay, monthlyResultSchema } from "../../shared/ledger";

// §34 — ADR 0006 opção B: contrato do resultado mensal antes e depois de taxas (dados fictícios).
const fetch = vi.mocked(nexoFetch);
const context = (role: string) => ({ user: { token: "local-audit-token", validated: true, role }, req: { headers: {}, cookies: {} }, res: {} }) as any;
const originFees = (feesCents: number, voided = 0) => ({ feesCents, settlementFeesCents: feesCents + voided, voidedFeesCents: voided, settlementsCount: 1, voidedSettlementsCount: voided ? 1 : 0 });
const result = {
  month: "2026-11", currency: "BRL", kpiSource: "LEDGER",
  totalRevenueMonth: 40000, refundedAmountMonth: 0, netRevenueMonth: 40000, totalExpensesMonth: 30000,
  netMonthlyResult: 10000, feesMonth: 2500, feesBreakdown: { settlementFeesCents: 2500, voidedFeesCents: 0 },
  feesByOrigin: { charges: originFees(2500), pos: originFees(0) }, feesOtherCurrencies: [{ currency: "USD", feesCents: 400 }],
  feesBasis: "SETTLEMENT_DATE_WITH_VOID_REVERSAL", netMonthlyResultAfterFees: 7500, otherCurrencies: [], committedPercentage: 75,
};
beforeEach(() => fetch.mockReset());

describe("monthly result after fees (ADR 0006 B)", () => {
  it("ADMIN reads the validated contract; the result before fees is preserved", async () => {
    fetch.mockResolvedValue({ success: true, data: result });
    const out = await expensesRouter.createCaller(context("ADMIN")).getMonthlyFinancialResult({ month: "2026-11" });
    expect(fetch.mock.calls[0][1]).toBe("/expenses/monthly-result?month=2026-11");
    expect(out).toMatchObject({ netMonthlyResult: 10000, feesMonth: 2500, netMonthlyResultAfterFees: 7500, committedPercentage: 75 });
  });

  it.each(["MANAGER", "STAFF", "VIEWER", "CONTRACTOR", "OPERADOR", "FINANCEIRO"])("refuses %s without calling the API (ADMIN only, like the API)", async role => {
    await expect(expensesRouter.createCaller(context(role)).getMonthlyFinancialResult({ month: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects an invalid month and a response without the option B fields", async () => {
    await expect(expensesRouter.createCaller(context("ADMIN")).getMonthlyFinancialResult({ month: "2026-13" })).rejects.toBeTruthy();
    const { feesMonth: _f, netMonthlyResultAfterFees: _n, ...legacy } = result;
    fetch.mockResolvedValue(legacy);
    await expect(expensesRouter.createCaller(context("ADMIN")).getMonthlyFinancialResult({ month: "2026-11" })).rejects.toBeTruthy();
  });

  it("accepts negative fees (voids above new fees) and keeps other currencies apart", () => {
    const negative = { ...result, feesMonth: -2500, feesBreakdown: { settlementFeesCents: 0, voidedFeesCents: 2500 }, netMonthlyResult: 0, netMonthlyResultAfterFees: 2500,
      feesByOrigin: { charges: { ...originFees(0), feesCents: -2500, settlementFeesCents: 0, voidedFeesCents: 2500 }, pos: originFees(0) } };
    expect(monthlyResultSchema.parse(negative).netMonthlyResultAfterFees).toBe(2500);
    expect(monthlyResultSchema.safeParse({ ...result, feesBasis: "RECEIPT_DATE" }).success).toBe(false);
  });

  it("§35: accepts expenses in other currencies apart and an API without the field", () => {
    expect(monthlyResultSchema.parse({ ...result, expensesOtherCurrencies: [{ currency: "USD", totalExpenses: 4000, count: 1 }] }).expensesOtherCurrencies).toEqual([{ currency: "USD", totalExpenses: 4000, count: 1 }]);
    expect(monthlyResultSchema.parse(result).expensesOtherCurrencies).toBeUndefined();
    expect(monthlyResultSchema.safeParse({ ...result, expensesOtherCurrencies: [{ currency: "USD", totalExpenses: -1, count: 1 }] }).success).toBe(false);
  });

  it("fee sign shown to the user", () => {
    expect(feesDisplay(2500)).toEqual({ sign: "−", cents: 2500, tone: "reduces" });
    expect(feesDisplay(-1300)).toEqual({ sign: "+", cents: 1300, tone: "increases" });
    expect(feesDisplay(0)).toEqual({ sign: "", cents: 0, tone: "none" });
  });
});
