import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildIndicators, type IndicatorInput } from "./indicators";
import { buildAlertGroups, OperationAlertsCard } from "./OperationAlertsCard";
import { dashboardDisplayName } from "./DashboardCommandCenter";
import { GroupedBars, isDrawableSeries, niceCeil } from "./DashboardCharts";
import { AlertRow, MetricCard, TrendCapsule, UserAvatar, avatarInitial, formatTrend, trendTone } from "@/components/nexo-ui";

const base: IndicatorInput = {
  showSales: true,
  sales: {
    loading: false,
    error: false,
    currency: "BRL",
    today: { orders: 46, totalCents: 466300, previous: { orders: 41, totalCents: 395000 }, ordersChangePct: 12.2, totalChangePct: 18.1 },
    monthOrders: 314,
    monthCents: 3171000,
    daily: [
      { date: "2026-12-09", registeredOrders: 30, registeredCents: 300000 },
      { date: "2026-12-10", registeredOrders: 38, registeredCents: 380000 },
      { date: "2026-12-11", registeredOrders: 46, registeredCents: 466300 },
    ],
  },
  serviceOrders: {
    allowed: true,
    loading: false,
    active: 23,
    overdueActive: 3,
    opened: { current: 9, previous: 12, changePct: -25 },
    completed: { current: 7, previous: 7, changePct: 0 },
  },
  customers: { allowed: true, loading: false, newThisMonth: { current: 18, previous: 15, changePct: 20 }, totalActive: 412, monthly: [{ month: "nov.", newCustomers: 15 }, { month: "dez.", newCustomers: 18 }] },
};

describe("Dashboard V5 indicators", () => {
  it("builds the four approved cards in order with real comparisons", () => {
    const indicators = buildIndicators(base);
    expect(indicators.map(item => item.label)).toEqual(["Pedidos hoje", "Vendas hoje", "O.S. em andamento", "Novos clientes"]);
    expect(indicators.map(item => item.tone)).toEqual(["orange", "purple", "green", "blue"]);
    expect(indicators[0].trend).toMatchObject({ changePct: 12.2, basis: "vs. ontem até o mesmo horário" });
    expect(indicators[3].trend).toMatchObject({ changePct: 20, basis: "vs. mês anterior até o mesmo dia e horário" });
  });

  it("never shows a percentage for the service-order snapshot and keeps value, note and detail on one population (P2)", () => {
    const orders = buildIndicators(base)[2];
    expect(orders.trend).toBeUndefined();
    expect(orders.value).toBe("23");
    expect(orders.note).toBe("3 atrasadas");
    expect(orders.noteTone).toBe("danger");
    expect(orders.detail.rows.find(row => row.label === "Proporção atrasada")?.value).toBe("13%");
    expect(orders.detail.rows.find(row => row.label === "Em andamento")?.hint).toBe("abertas, atribuídas e em execução");
  });

  it("keeps a neutral state without comparable data and never invents values", () => {
    const indicators = buildIndicators({
      ...base,
      sales: { ...base.sales!, today: undefined },
      customers: { allowed: true, loading: false, totalActive: null },
      serviceOrders: { allowed: true, loading: false, active: null, overdueActive: null },
    });
    expect(indicators[0].trend).toBeNull();
    expect(indicators[0].note).toBe("hoje");
    expect(indicators[2].value).toBe("Indisponível");
    expect(indicators[2].note).toBeUndefined();
    expect(indicators[3]).toMatchObject({ label: "Clientes ativos", value: "Indisponível", note: "carteira" });
  });

  it("falls back to operational cards without the commercial reading", () => {
    const indicators = buildIndicators({
      ...base,
      showSales: false,
      sales: undefined,
      appointmentsToday: { allowed: true, value: "7" },
      receivedWeek: { allowed: true, value: "R$ 12.430,00", changePct: -4, series: [100, 200], seriesLabels: ["01/12", "08/12"] },
    });
    expect(indicators.map(item => item.label)).toEqual(["Agendamentos de hoje", "Recebido na semana", "O.S. em andamento", "Novos clientes"]);
    expect(indicators[1].trend?.changePct).toBe(-4);
  });

  it("respects role and module gates", () => {
    const indicators = buildIndicators({ ...base, showSales: false, sales: undefined, customers: { ...base.customers, allowed: false }, appointmentsToday: { allowed: false, value: "0" }, receivedWeek: { allowed: false, value: "", changePct: null } });
    expect(indicators.map(item => item.label)).toEqual(["O.S. em andamento"]);
  });
});

describe("Dashboard V5 alerts", () => {
  it("groups only official sources, filtered by role, with danger first", () => {
    const queue = [
      { type: "UNCONFIRMED_APPOINTMENT", id: "a1", title: "Agendamento", context: "Amanhã 9h" },
      { type: "OVERDUE_SERVICE_ORDER", id: "o1", title: "O.S. 12", context: "Venceu ontem" },
      { type: "OVERDUE_SERVICE_ORDER", id: "o2", title: "O.S. 13" },
    ];
    const groups = buildAlertGroups(queue, "ADMIN", 3);
    expect(groups.map(group => group.key)).toEqual(["OVERDUE_SERVICE_ORDER", "UNCONFIRMED_APPOINTMENT", "LOW_STOCK"]);
    expect(groups[0]).toMatchObject({ count: 2, severity: "danger" });
    expect(groups[0].items.map(item => item.id)).toEqual(["o1", "o2"]);
    expect(groups[2]).toMatchObject({ title: "Estoque baixo", count: 3, path: "/inventory" });
  });

  it("only highlights an authorized overdue balance when the alert data is available", () => {
    const queue = [{ type: "OVERDUE_CHARGE", id: "c1", title: "Cobrança" }];
    const groups = buildAlertGroups(queue, "ADMIN", null, { OVERDUE_CHARGE: 2 });
    const render = (error: boolean, riskAmount?: string) => renderToStaticMarkup(
      <OperationAlertsCard groups={groups} loading={false} error={error} onRetry={() => {}} navigate={() => {}} role="ADMIN" riskAmount={riskAmount} />
    );
    expect(render(false, "R$ 350,00")).toContain("Recebimentos em atraso");
    expect(render(false, "R$ 350,00")).toContain("R$ 350,00");
    expect(render(false)).not.toContain("Recebimentos em atraso");
    expect(render(true, "R$ 350,00")).not.toContain("R$ 350,00");
    const restricted = renderToStaticMarkup(<OperationAlertsCard groups={buildAlertGroups(queue, "STAFF")} loading={false} error={false} onRetry={() => {}} navigate={() => {}} role="STAFF" riskAmount="R$ 350,00" />);
    expect(restricted).not.toContain("R$ 350,00");
  });

  it("omits low stock without a source or without access to inventory", () => {
    expect(buildAlertGroups([], "ADMIN", null)).toEqual([]);
    expect(buildAlertGroups([], "ADMIN", 0)).toEqual([]);
    expect(buildAlertGroups([], "VIEWER", 5).some(group => group.key === "LOW_STOCK")).toBe(false);
  });
});

describe("Dashboard V5 kit", () => {
  it("colours variations by effect, not only by sign", () => {
    expect(trendTone(12)).toBe("positive");
    expect(trendTone(-4)).toBe("negative");
    expect(trendTone(12, "lower-is-better")).toBe("negative");
    expect(trendTone(-12, "lower-is-better")).toBe("positive");
    expect(trendTone(0)).toBe("neutral");
    expect(trendTone(null)).toBe("neutral");
    expect(formatTrend(12.24)).toBe("12%");
    expect(formatTrend(-4.36)).toBe("4,4%");
  });

  it("renders a neutral capsule without a base", () => {
    const html = renderToStaticMarkup(<TrendCapsule changePct={null} basis="vs. ontem" />);
    expect(html).toContain('data-tone="neutral"');
    expect(html).toContain("Sem base comparável vs. ontem");
    expect(html).not.toMatch(/\d+%/);
  });

  it("renders the metric card with its own minigraph box and opens details", () => {
    const html = renderToStaticMarkup(<MetricCard label="Pedidos hoje" value="46" icon={<i />} tone="orange" trend={{ changePct: 12, basis: "vs. ontem" }} series={[1, 3, 2]} onOpen={() => {}} />);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-label="Pedidos hoje: 46. Ver detalhes"');
    expect(html).toContain('id="spark-');
    const neutral = renderToStaticMarkup(<MetricCard label="Novos clientes" value="0" icon={<i />} tone="blue" onOpen={() => {}} />);
    expect(neutral).toContain(">0</strong>");
    expect(neutral).not.toContain('id="spark-');
  });

  it("renders alert rows with the real count", () => {
    const html = renderToStaticMarkup(<AlertRow icon={<i />} title="O.S. atrasadas" description="2 ordens atrasadas." count={2} severity="danger" onOpen={() => {}} />);
    expect(html).toContain("O.S. atrasadas: 2.");
    expect(html).toContain(">2</span>");
  });

  it("draws a perfectly round, non-shrinking avatar with the initial or the photo", () => {
    expect(avatarInitial("william machado")).toBe("W");
    expect(avatarInitial("  ")).toBe("U");
    const html = renderToStaticMarkup(<UserAvatar name="William" size={34} />);
    expect(html).toContain("width:34px;height:34px;min-width:34px");
    expect(html).toMatch(/aspect-square shrink-0 grow-0[^"]*rounded-full/);
    expect(renderToStaticMarkup(<UserAvatar name="William" photoUrl="https://example.test/a.jpg" />)).toContain('src="https://example.test/a.jpg"');
    expect(dashboardDisplayName("william machado")).toBe("William");
  });

  it("supports compact cash charts without changing the default sales chart", () => {
    const props = {
      data: [{ label: "01/12", values: [120] }, { label: "02/12", values: [250] }],
      series: [{ name: "Recebimentos", color: "orange" }],
      label: "Pagamentos por dia",
    };
    const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
    const compact = renderToStaticMarkup(<GroupedBars {...props} formatValue={value => currency.format(value)} formatAxisValue={value => currency.format(value)} plotClassName="h-28 sm:h-32" />);
    expect(compact).toContain("h-28 sm:h-32");
    expect(compact).toContain(currency.format(250));
    expect(compact).toContain(currency.format(125));
    const regular = renderToStaticMarkup(<GroupedBars {...props} />);
    expect(regular).toContain("h-40 sm:h-48");
    expect(regular).not.toContain("R$");
  });

  it("keeps chart helpers honest", () => {
    expect(isDrawableSeries([1, 2])).toBe(true);
    expect(isDrawableSeries([1])).toBe(false);
    expect(niceCeil(48320)).toBe(50000);
  });
});

describe("Dashboard V5 boundaries", () => {
  const read = (file: string) => readFileSync(`client/src/${file}`, "utf8");

  it("quick actions reuse the modules' own modals and refresh the dashboard reads", () => {
    const quick = read("components/dashboard/QuickActions.tsx");
    for (const modal of ["<CreateCustomerModal", "<CreateServiceOrderModal", "<CreateAppointmentModal", "<CreateChargeModal"]) expect(quick).toContain(modal);
    expect(quick).toContain("utils.dashboard.invalidate()");
    expect(quick).toContain('commercialRouteAccess(action.route, entitlements).kind === "allow"');
    expect(quick).not.toMatch(/fake|mock|simulad/i);
  });

  it("refreshes the dashboard whenever a quick-action window closes and keeps the customer continuation (Codex P2)", () => {
    const quick = read("components/dashboard/QuickActions.tsx");
    expect(quick).toContain("const close = () => {\n    onClose();\n    void refreshDashboard();");
    expect(quick).toContain("onOpenChange={open => { if (!open) close(); }}");
    expect(quick).toContain("navigate(`/customers?customerId=${encodeURIComponent(String(created.id))}`)");
    expect(quick.match(/onClose=\{close\}/g)?.length).toBe(3);
  });

  it("charts drop a stale selection when their dataset changes (Codex P2)", () => {
    const charts = read("components/dashboard/DashboardCharts.tsx");
    expect(charts).toContain("useEffect(() => setActive(null), [dataKey]);");
    expect(charts).toContain("const selected = active !== null && active < data.length ? active : null;");
    expect(charts).toContain("useEffect(() => setActive(null), [pointsKey]);");
    expect(charts).not.toMatch(/data\[active\]/);
  });

  it("Luma shows no input or send control while the chat is unavailable", () => {
    const luma = read("components/AssistantEntryPanel.tsx");
    expect(luma).toContain("Chat em preparação");
    expect(luma).not.toMatch(/<input|<textarea|contentEditable|ArrowUp/);
  });

  it("the profile menu lists only real destinations", () => {
    const layout = read("components/MainLayout.tsx");
    const block = layout.slice(layout.indexOf("<ProfileMenu"), layout.indexOf("/>", layout.indexOf("items={[")) + 2);
    expect(block).toContain('navigate("/profile")');
    expect(block).toContain('canVisitMobileRoute(role, "/settings")');
    expect(block).toContain("toggleTheme");
    expect(block).not.toMatch(/Notificações|Alterar foto/);
  });
});
