import { describe, expect, it } from "vitest";
import { reconciliationClean, settlementPreview } from "./FinancialLedgerPage";

describe("financial ledger page helpers (ADR 0005 phase 2)", () => {
  it("previews the net credited amount and refuses invalid fees", () => {
    expect(settlementPreview(2000, "0,50")).toEqual({ ok: true, feeCents: 50, netCents: 1950 });
    expect(settlementPreview(2000, "")).toEqual({ ok: true, feeCents: 0, netCents: 2000 });
    expect(settlementPreview(2000, "20,01")).toMatchObject({ ok: false, error: expect.stringMatching(/superar/) });
    expect(settlementPreview(2000, "abc")).toMatchObject({ ok: false });
  });
  it("allows the KPI switch only with a clean reconciliation", () => {
    const pair = { receivedCents: 1, refundedCents: 0 };
    const ok = { status: "MATCHED", scope: { month: null }, generatedAt: "x", totals: { CHARGES: { legacy: pair, ledger: pair, matches: true }, POS: { legacy: pair, ledger: pair, matches: true } }, checks: [{ check: "X", count: 0, sample: [] }], byCurrency: [], byMethod: [], byCurrencyCompare: [], policy: "" } as any;
    expect(reconciliationClean(ok)).toBe(true);
    expect(reconciliationClean({ ...ok, checks: [{ check: "X", count: 1, sample: ["a"] }] })).toBe(false);
    expect(reconciliationClean({ ...ok, status: "DIVERGED" })).toBe(false);
    // §29: totais iguais não bastam — forma de pagamento ou moeda divergente também bloqueia a troca.
    const other = { receivedCents: 0, refundedCents: 0 };
    expect(reconciliationClean({ ...ok, byMethod: [{ origin: "POS", method: "CARD", legacy: pair, ledger: other, matches: false }] })).toBe(false);
    expect(reconciliationClean({ ...ok, byCurrencyCompare: [{ currency: "BRL", legacy: pair, ledger: other, matches: false }] })).toBe(false);
    expect(reconciliationClean({ ...ok, byMethod: [{ origin: "POS", method: "CARD", legacy: pair, ledger: pair, matches: true }] })).toBe(true);
  });
});
