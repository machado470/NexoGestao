import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { orderCode } from "@/components/sales/SalesPortfolio";

const commerce = readFileSync(new URL("./CommercePages.tsx", import.meta.url), "utf8");
const sales = commerce.slice(commerce.indexOf("export function SalesOrdersPage()"));
const monitor = readFileSync(new URL("./SalesMonitorSection.tsx", import.meta.url), "utf8");
const portfolio = readFileSync(new URL("../components/sales/SalesPortfolio.tsx", import.meta.url), "utf8");
const editor = readFileSync(new URL("./SalesOrderEditor.tsx", import.meta.url), "utf8");

describe("Premium sales presentation", () => {
  it("keeps monitor and ABC mounted behind the shared tabs and reads only the open one", () => {
    expect(sales).toContain('useRouteView<SalesView>(["orders", "monitor", "abc"], "orders")');
    expect(sales).toContain("<SegmentedTabs tabs={salesViews}");
    expect(sales).toContain('hidden={salesView !== "monitor"}');
    expect(sales).toContain('hidden={salesView !== "abc"}');
    expect(sales).toContain('<SalesMonitorSection active={salesView === "monitor"} />');
    expect(sales).toContain('<AbcSection active={salesView === "abc"}');
  });
  it("has a single version of the screen, with no switch to the previous one", () => {
    const detail = commerce.slice(commerce.indexOf("function SalesOrderDetail("), commerce.indexOf("export function abcHasSales"));
    for (const source of [sales, detail, monitor, portfolio]) expect(source).not.toMatch(/premiumSkin|isPremiumSkinEnabled/);
    expect(sales).not.toContain("<MetricCard");
  });
  it("opens the order beside the list or in a window, never both, and returns the focus", () => {
    const shared = readFileSync(new URL("../components/commerce/BesideDetail.tsx", import.meta.url), "utf8");
    expect(sales).toContain("<BesideDetail record={record}");
    expect(shared).toContain("if (detail?.beside)");
    expect(shared).toContain("event.currentTarget.contains(event.target as Node)");
    expect(shared).toContain("event.preventDefault(); focusOrigin();");
  });
  it("uses the official counts as the filter and preserves the reservation flow", () => {
    // Comercial · Lote 1: os totais vêm na resposta da lista; antes eram três leituras completas a mais.
    expect(sales).toContain("useLastKnown(orders.data?.totals)");
    expect(sales.match(/trpc\.commerce\.salesOrders\.useQuery/g)).toHaveLength(1);
    expect(sales).toContain("<SalesStatusFilter totals={totals} failed={orders.isError}");
    expect(portfolio).toContain('failed ? "Indisponível"');
    expect(sales).toContain("create.mutateAsync({ ...payload, entryKey })");
    expect(sales).toContain("expectedCurrency: requiredCurrency(currency)");
  });
  it("drops the notice of the registered order as soon as an order changes", () => {
    // Homologação, 31/12/2026: "Pedido registrado e estoque reservado" seguia na tela depois de cancelar o mesmo pedido.
    expect(sales).toContain('onChanged={() => { setNotice(""); refresh(); }}');
  });
  it("identifies each order with the code already used by the charge note and the counter receipt", () => {
    expect(orderCode("a1b2c3d4-0000-4000-8000-000000000000")).toBe("#A1B2C3D4");
    expect(readFileSync(new URL("../../../../api/src/commerce/pos.ts", import.meta.url), "utf8")).toContain("PDV-${orderId.slice(0, 8).toUpperCase()}");
    expect(commerce).toContain("{orderCode(order.id)}");
  });
  it("asks before discarding an order edit", () => {
    expect(editor).toContain("useFormDiscardGuard({");
    expect(editor).toContain("onOpenChange={next => { if (!next) guard.requestClose(); }}");
    expect(editor).not.toContain("onClick={() => setOpen(false)}");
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
