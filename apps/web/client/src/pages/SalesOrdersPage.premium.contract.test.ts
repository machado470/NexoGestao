import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const commerce = readFileSync(new URL("./CommercePages.tsx", import.meta.url), "utf8");
const sales = commerce.slice(commerce.indexOf("export function SalesOrdersPage()"));
const monitor = readFileSync(new URL("./SalesMonitorSection.tsx", import.meta.url), "utf8");

describe("Premium sales presentation", () => {
  it("separates mobile and desktop views without unmounting the existing monitor or ABC section", () => {
    expect(sales).toContain('useState<"orders" | "monitor" | "abc">("orders")');
    expect(sales).toContain('premiumSkin && salesView !== "monitor" && "hidden"');
    expect(sales).toContain('premiumSkin && salesView !== "orders" && "hidden"');
    expect(sales).toContain('premiumSkin && salesView !== "abc" && "hidden"');
    expect(sales).toContain("<SalesMonitorSection />");
    expect(sales).toContain("<AbcSection />");
    expect(sales).toContain("salesPremium={premiumSkin}");
    expect(sales).toContain('id={`sales-${view}-tab`}');
    expect(sales).toContain("<MetricCard");
    expect(sales).toContain("onCloseAutoFocus={event => restoreFocus");
    expect(sales).toContain("<SalesOrderDetail key={expanded} id={expanded} onChanged={refresh} />");
  });
  it("counts the whole portfolio from the official list and preserves reservation flow", () => {
    for (const status of ["OPEN", "FULFILLED", "CANCELED"]) expect(sales).toContain(`useQuery({ page: 1, status: "${status}" }, totalOptions)`);
    expect(sales).toContain('metric.query.isError ? "Indisponível"');
    expect(sales).not.toContain("pageOrders.filter");
    expect(sales).toContain("create.mutateAsync({ ...payload, entryKey })");
    expect(sales).toContain("expectedCurrency: requiredCurrency(currency)");
    expect(sales).toContain("<SalesOrderDetail id={order.id} onChanged={refresh} />");
  });
  it("keeps the authoritative monitor, polling, currency, and TV mode", () => {
    expect(monitor).toContain("trpc.commerce.salesMonitor.useQuery");
    expect(monitor).toContain("refetchInterval: 60_000");
    expect(monitor).toContain("refetchIntervalInBackground: false");
    expect(monitor).toContain("void monitor.refetch()");
    expect(monitor).toContain("money(data.today.revenueCents, data.currency)");
    expect(monitor).toContain("data.excludedOtherCurrencyOrders");
    expect(monitor).toContain("Modo TV");
    expect(monitor).toContain("data.returnsToday.creditCents");
  });
});
