import { describe, expect, it } from "vitest";
import { monitorAdvice, reconciliationClean, settlementPreview } from "./FinancialLedgerPage";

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
  it("§30: monitor advice never suggests deleting history and points back to documents when the ledger is the source", () => {
    expect(monitorAdvice({ state: "OK", kpiSource: "LEDGER" })).toMatch(/Nenhuma ação/);
    expect(monitorAdvice({ state: "RECORDING_DISABLED", kpiSource: "LEDGER" })).toMatch(/Volte a fonte.*documentos.*reativação/);
    expect(monitorAdvice({ state: "RECORDING_DISABLED", kpiSource: "LEGACY" })).toMatch(/reativação/);
    expect(monitorAdvice({ state: "DIVERGED", kpiSource: "LEDGER" })).toMatch(/volte a fonte/);
    expect(monitorAdvice({ state: "DIVERGED", kpiSource: "LEGACY" })).toMatch(/antes de trocar/);
    for (const state of ["OK", "DIVERGED", "RECORDING_DISABLED"] as const) expect(monitorAdvice({ state, kpiSource: "LEDGER" })).not.toMatch(/apag(ue|ar) (o|os) (razão|registros)/);
  });
});

describe("mês do Razão antes de o fuso ser confirmado", () => {
  it("nenhuma consulta nem arquivo sai com mês vazio", async () => {
    const { readFileSync } = await import("node:fs");
    for (const file of ["FinancialLedgerPage", "LedgerReportsSection", "FinanceReviewSection"]) {
      const source = readFileSync(`client/src/pages/${file}.tsx`, "utf8");
      const queries = source.split("\n").filter(line => /useQuery\(\{ ?month/.test(line));
      expect(queries.length).toBeGreaterThan(0);
      for (const line of queries) expect(line).toContain('enabled: month !== ""');
    }
    expect(readFileSync("client/src/pages/LedgerReportsSection.tsx", "utf8")).toMatch(/disabled=\{[^}]*!month/);
  });
});
