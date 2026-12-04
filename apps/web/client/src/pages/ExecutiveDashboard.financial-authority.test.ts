import { describe, expect, it } from "vitest";
import { financialAuthorityNotice } from "./ExecutiveDashboard";

describe("executive dashboard: financial authority notice (§30)", () => {
  it("warns about a parallel divergence and lists currencies left out of the totals", () => {
    expect(financialAuthorityNotice({ source: "LEDGER", currency: "BRL", reconciled: true, otherCurrencies: [] })).toBe("");
    expect(financialAuthorityNotice(undefined)).toBe("");
    expect(financialAuthorityNotice({ reconciled: null, otherCurrencies: [] })).toBe("");
    expect(financialAuthorityNotice({ reconciled: false, otherCurrencies: [] })).toMatch(/divergem/);
    const both = financialAuthorityNotice({ reconciled: false, otherCurrencies: [{ currency: "USD" }, { currency: "EUR" }] });
    expect(both).toMatch(/divergem/);
    expect(both).toMatch(/USD, EUR não entram nestes totais/);
  });
});
