import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const overview = readFileSync(new URL("./DashboardOverview.tsx", import.meta.url), "utf8");
const mobile = readFileSync(new URL("./MobileAppNavigation.tsx", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../pages/ExecutiveDashboard.tsx", import.meta.url), "utf8");

describe("approved dashboard overview integration", () => {
  it("uses independent real-data tabs and respects the existing commercial/RBAC filters", () => {
    for (const label of ["Vendas", "Financeiro", "Estoque", "Clientes"]) expect(overview).toContain(label);
    expect(overview).toContain("canVisitMobileRoute(role, tab.route)");
    expect(overview).toContain("isNavigationItemVisible(");
    expect(overview).toContain('useModuleAvailable("inteligencia_empresarial")');
    expect(overview).toContain('useModuleAvailable("estoque_produtos")');
    expect(overview).toContain('const commercialRead = role === "ADMIN" && insightsAvailable && stockAvailable &&');
    expect(overview).toContain("trpc.commerce.insights.useQuery");
    expect(overview).toContain("enabled: commercialRead");
    expect(dashboard).toContain("<DashboardOverview role={role} metrics={metrics}");
  });
  it("uses the same financial history without duplicated card surfaces", () => {
    const history = readFileSync(new URL("./DashboardHistoryCharts.tsx", import.meta.url), "utf8");
    expect(overview).toContain("<DashboardHistoryCharts canSeeFinance canSeeAppointments={false} canSeeOrders={false} embedded />");
    expect(history).toContain('const ChartPanel = embedded ? "section" : OperationalInnerCard;');
    expect(history).toContain('return embedded ? <div className="min-w-0">{content}</div> : <AppSectionBlock');
    expect(history.match(/trpc\.dashboard\.history\.useQuery\(/g)).toHaveLength(1);
  });
  it("labels unavailable data instead of simulating it", () => {
    expect(overview).toContain("data.registered.orders > 0");
    expect(overview).toContain("Distribuição por integração ainda indisponível");
    expect(overview).toContain("Posição atual, não histórica");
    expect(overview).toContain("Clientes cadastrados");
    expect(overview).toContain("number(metrics.createdCustomers)");
    expect(overview).not.toContain("12430");
  });
  it("keeps the mobile menu derived from visible routes and real plan entitlements", () => {
    expect(mobile).toContain("sections.flatMap(section => section.items)");
    expect(mobile).toContain("entitlements?.plan.name");
    expect(mobile).toContain("orderedMenuItems(savedOrder, menuItems)");
    expect(mobile).toContain("aria-pressed={editingOrder}");
    expect(mobile).toContain('data-menu-grid="premium"');
    expect(mobile).not.toContain("collapsedGroups");
    expect(mobile).not.toContain("6 de 8 módulos");
  });
});
