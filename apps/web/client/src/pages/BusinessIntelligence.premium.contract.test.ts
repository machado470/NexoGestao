import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const commercial = readFileSync(new URL("./CommercialInsightsPage.tsx", import.meta.url), "utf8");
const commerce = readFileSync(new URL("./CommercePages.tsx", import.meta.url), "utf8");
const health = commerce.slice(commerce.indexOf("export function FinancialHealthPage()"), commerce.indexOf("\nfunction SalesOrderDetail("));
const cockpit = readFileSync(new URL("./OperationalCockpitPage.tsx", import.meta.url), "utf8");

describe("Premium business intelligence presentation", () => {
  it("preserves commercial data sources and presentation boundaries", () => {
    for (const marker of ["trpc.commerce.insights.useQuery","data.definitions.registered","data.definitions.shipped","data.definitions.received","data.definitions.returned","data.daily.map","data.excludedOtherCurrencyOrders","data.unavailable.join","<StockAgingSection />","md:h-64","void insights.refetch()","Voltar ao mês atual"]) expect(commercial).toContain(marker);
  });
  it("preserves health data sources and presentation boundaries", () => {
    for (const marker of ["trpc.commerce.health.useQuery","expectedCurrency: requiredCurrency(currency)","expense.mutateAsync({ ...payload, entryKey })","classify.mutateAsync(payload)","report.data?.currencies.map","money(value, r.currency)","report.data.officialResult.netMonthlyResultAfterFees","report.data.differences.map","report.data?.unclassifiedExpenseCount","Saldo em aberto na consulta, independente do mês.","void report.refetch()"]) expect(health).toContain(marker);
  });
  it("preserves cockpit data sources and presentation boundaries", () => {
    for (const marker of ["trpc.operations.tenantSummary.useQuery(undefined","refetchInterval: autoRefresh ? 30_000 : false","aria-pressed={autoRefresh}","<OutboxHealthSection />","statusLabel(fact.status)","reasonDescription(fact.reasonCode)","formatTimestamp(fact.observedAt)","formatNullable(value)"]) expect(cockpit).toContain(marker);
  });
  it("keeps the cockpit passive", () => {
    expect(cockpit).not.toContain(".useMutation(");
  });
});
