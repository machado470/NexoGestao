import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./FinancesPage.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

describe("Finance Premium V1", () => {
  it("uses the shared premium kit while retaining the legacy layout", () => {
    expect(source).toContain('data-finance={premiumSkin ? "premium" : undefined}');
    expect(source).toContain("nexo-dash-hero");
    expect(source).toContain("<MetricCard");
    expect(source).toContain("<MobileModuleHeader");
    expect(source).toContain("<AppOperationalHeader");
    expect(css).toContain('[data-finance="premium"]');
  });

  it("keeps official amounts, currencies, counts and organization scope", () => {
    for (const marker of ["finance.charges.stats.useQuery", "stats?.paid", "stats?.pending", "stats?.overdue", "formatRecordedTotal(metric?.amountCents, stats?.currencies, currency)", "Resumo oficial da organização, independente dos filtros da carteira.", "Não é possível somá-las em um único valor."]) expect(source).toContain(marker);
    expect(source).toContain('statsQuery.isError ? "Indisponível"');
    expect(source).toContain("statsQuery.isFetching");
  });

  it("opens only the selected charge and restores focus without changing scroll", () => {
    expect(source).toContain("charges.find(charge => String(charge.id) === detailId)");
    expect(source).toContain("Boolean(detailId && chargesAvailable)");
    expect(source).toContain("onCloseAutoFocus={event => restoreFocus");
    expect(source).toContain("origin.focus({ preventScroll: true })");
    expect(source).toContain("Cobrança indisponível nesta consulta");
    expect(source).toContain("detailCharge.payments.map");
  });

  it("keeps the commercial gate, official queue and shared mutation forms", () => {
    for (const marker of ['useModuleAvailable("gestao_servicos")', "useChargeSettlement({ refresh })", "{settlement.dialogs}", "<CreateChargeModal", "<ReceivedByOriginSection", "finance.operationalQueue.useQuery", "settlement.openCancellation(charge)"]) expect(source).toContain(marker);
    expect(source).not.toContain("finance.charges.pay.useMutation");
    expect(source).not.toContain("finance.charges.cancel.useMutation");
  });
});
