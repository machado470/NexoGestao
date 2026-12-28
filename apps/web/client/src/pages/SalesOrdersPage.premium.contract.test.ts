import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const commerce = readFileSync(new URL("./CommercePages.tsx", import.meta.url), "utf8");
const sales = commerce.slice(commerce.indexOf("export function SalesOrdersPage()"));
const monitor = readFileSync(new URL("./SalesMonitorSection.tsx", import.meta.url), "utf8");

describe("Premium sales presentation", () => {
  it("separates mobile and desktop views without unmounting the existing monitor or ABC section", () => {
    expect(sales).toContain('useRouteView(["orders", "monitor", "abc"] as const, "orders")');
    expect(sales).toContain('premiumSkin && salesView !== "monitor" && "hidden"');
    expect(sales).toContain('premiumSkin && salesView !== "orders" && "hidden"');
    expect(sales).toContain('premiumSkin && salesView !== "abc" && "hidden"');
    expect(sales).toContain('<SalesMonitorSection active={!premiumSkin || salesView === "monitor"} />');
    expect(sales).toContain('<AbcSection active={!premiumSkin || salesView === "abc"}');
    expect(sales).toContain("salesPremium={premiumSkin}");
    expect(sales).toContain('id={`sales-${view}-tab`}');
    expect(sales).toContain("<MetricCard");
    expect(sales).toContain("onCloseAutoFocus={event => restoreFocus");
    expect(sales).toContain("<SalesOrderDetail key={expanded} id={expanded} onChanged={refresh} />");
  });
  it("counts the whole portfolio from the official list and preserves reservation flow", () => {
    // Comercial · Lote 1: os totais vêm na resposta da lista; antes eram três leituras completas a mais.
    expect(sales).toContain("useLastKnown(orders.data?.totals)");
    expect(sales.match(/trpc\.commerce\.salesOrders\.useQuery/g)).toHaveLength(1);
    expect(sales).toContain('orders.isError ? "Indisponível"');
    expect(sales).not.toContain("pageOrders.filter");
    expect(sales).toContain("create.mutateAsync({ ...payload, entryKey })");
    expect(sales).toContain("expectedCurrency: requiredCurrency(currency)");
    expect(sales).toContain("<SalesOrderDetail id={order.id} onChanged={refresh} />");
  });
  it("keeps the authoritative monitor, polling, currency, and TV mode", () => {
    expect(monitor).toContain("trpc.commerce.salesMonitor.useQuery");
    expect(monitor).toContain("enabled: active,");
    expect(monitor).toContain("refetchInterval: 60_000");
    expect(monitor).toContain("refetchIntervalInBackground: false");
    expect(monitor).toContain("void monitor.refetch()");
    expect(monitor).toContain("money(data.today.revenueCents, data.currency)");
    expect(monitor).toContain("data.excludedOtherCurrencyOrders");
    expect(monitor).toContain("Modo TV");
    expect(monitor).toContain("data.returnsToday.creditCents");
  });
});
