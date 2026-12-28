import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("ExecutiveDashboard decision center", () => {
  const source = readFileSync(
    "client/src/pages/ExecutiveDashboard.tsx",
    "utf8"
  );

  it("renders the operational structure in decision order", () => {
    const sections = [
      "Operação de hoje",
      "Resumo empresarial",
      "Ferramentas",
    ];
    sections.forEach(section => expect(source).toContain(section));
    const renderedSections = sections
      .slice(1)
      .map(section => source.search(new RegExp(`<AppSectionBlock\\s+title="${section}"`)));
    renderedSections.forEach((position, index) => {
      expect(position).toBeGreaterThan(-1);
      if (index > 0)
        expect(position).toBeGreaterThan(renderedSections[index - 1]);
    });

    expect(source).not.toContain('title="Bloco executivo"');

    expect(source).not.toContain("TabsTrigger");
    expect(source).not.toContain("trpc.timeline.listByOrg.useQuery");
    expect(source).not.toContain("Indicadores e detalhes da operação");
    const pendingChartPosition = source.indexOf("<DashboardPendingChart");
    expect(pendingChartPosition).toBeGreaterThan(renderedSections.at(-1)!);
    expect(source.indexOf("{dashboardCharts}")).toBeGreaterThan(pendingChartPosition);
    expect(source).toContain('<DashboardHistoryCharts');
  });

  it("keeps overview panels visible when an empty operational assessment still has overdue charges or recorded customers", () => {
    expect(source).toMatch(/const hasVisibleOperationalEvidence =[\s\S]*?readNumber\(metrics, "totalCustomers"\) > 0[\s\S]*?!alertsQuery\.isError[\s\S]*?overdueCharges > 0/);
    expect(source).toContain('dashboardState !== "EMPTY" || hasVisibleOperationalEvidence');
    expect(source).toContain("!pageLoading && !pageError && !hasOperationalData");
  });

  it("keeps the reported zero for receipts distinct from missing data", () => {
    expect(source).toContain("Sem pagamentos registrados no período.");
    expect(source).toContain('value === null ? "Não informado"');
  });

  it("omits the retired panels and their dedicated queries", () => {
    for (const title of ["Próxima melhor ação", "Atenção imediata", "Fluxo operacional", "Etapas operacionais"]) {
      expect(source).not.toContain(title);
    }
    expect(source).not.toContain("trpc.dashboard.nextBestAction.useQuery");
    expect(source).not.toContain("trpc.dashboard.executivePipeline.useQuery");
  });

  it("gives every KPI context and CTA routes to its owning module", () => {
    expect(source).toContain("Indicadores de apoio para decidir rápido.");
    expect(source).toContain("/finances?view=paid");
    expect(source).toContain("/service-orders?status=open");
    expect(source).toContain("/finances?view=charges&status=overdue");
    expect(source).toContain("/whatsapp");
  });

  it("uses the real backend comparison and renders honest pulse readings", () => {
    [
      "revenueReceivedPct",
      "completedServiceOrdersPct",
      "overdueChargesPct",
      "failedMessagesPct",
    ].forEach(field => expect(source).toContain(field));
    expect(source).toContain("melhorou");
    expect(source).toContain("piorou");
    expect(source).toContain("describeMicroTrend");
    expect(source).toContain("Sem base histórica suficiente");
    expect(source).not.toContain(
      "Tendência histórica: indisponível neste lote"
    );
  });

  it("uses the returned queue only as input for the pending chart", () => {
    expect(source).toContain("items={alerts.operationalQueue}");
    expect(source).not.toContain("renderOperationalQueue");
  });

  it("uses the agenda source for the sixth card and separates the chart units", () => {
    expect(source).toContain('readNullableNumber(asRecord(alerts.todayServices), "count")');
    expect(source).toContain('label: "Agendamentos de hoje"');
    expect(source).toContain('path: "/calendar"');
    expect(source).toContain('canSeeFinance={canSeeFinance}');
    expect(source).toContain('canSeeOrders={canSeeOrders}');
    expect(source).not.toContain("contextChips=");
    expect(source).not.toContain('title="WhatsApp executivo"');
    expect(source).not.toContain('title="Acessos rápidos contextuais"');
    expect(source).not.toContain("listPendingApprovals.useQuery");
  });

  it("does not disguise errors as a healthy empty operation", () => {
    expect(source).toContain("Não foi possível ler a operação");
    expect(source).toContain("!pageLoading && !pageError && !hasOperationalData");
  });

  it("keeps valid sections visible when an auxiliary source is unavailable", () => {
    expect(source).toContain("const isPartiallyUnavailable");
    expect(source).toContain("Leitura parcial.");
    expect(source).toContain("Tentar fontes indisponíveis novamente");
    expect(source).toMatch(
      /const pageError =[\s\S]*kpisQuery\.isError &&[\s\S]*operationalStateQuery\.isError/
    );
  });

  it("only promotes loading or error to page scope when every independent source shares that state", () => {
    expect(source).toMatch(
      /const pageLoading =[\s\S]*kpisQuery\.isLoading &&[\s\S]*operationalStateQuery\.isLoading/
    );
    expect(source).toContain("Os números não foram zerados");
  });

  it("degrades independent official contracts without manufacturing empty success", () => {
    expect(source).toContain("Carregando KPIs operacionais");
    expect(source).toContain("KPIs indisponíveis");
    expect(source).toContain("Para não mostrar números incorretos, os valores ficaram ocultos.");
  });

  it("renders permission-aware shortcuts in the empty dashboard", () => {
    expect(source).toContain("resolveExecutiveDashboardState");
    expect(source).toContain('dashboardState !== "EMPTY"');
    expect(source).toContain('title="Primeiros passos"');
    expect(source).toContain('canCreateCustomer ? "/customers?action=create" : "/customers"');
    expect(source).toContain('canCreateCustomer ? "Cadastrar cliente" : "Ver clientes"');
    expect(source).toContain('can(role, "appointments:create")');
    expect(source).toContain('can(role, "orders:create")');
    expect(source).toContain('href="/appointments?action=create"');
    expect(source).toContain('href="/service-orders?action=create"');
  });

  it("keeps the legacy metric hierarchy and composes the Dashboard Original V5 command center in the Premium skin", () => {
    const center = readFileSync("client/src/components/dashboard/DashboardCommandCenter.tsx", "utf8");
    expect(source).toContain("const premiumSkin = isPremiumSkinEnabled()");
    expect(source).toContain("if (!premiumSkin) return legacyLayout;");
    expect(source).toContain("<NexoExecutiveMetric");
    expect(source).toContain("<MobileHome");
    expect(source).toContain("<DashboardCommandCenter");
    expect(source).toContain('data-dashboard="original"');
    expect(source).toContain("canVisitMobileRoute(role, \"/pos\")");
    expect(source).toContain("canVisitMobileRoute(role, \"/inventory\")");
    // O cabeçalho aprovado substitui a faixa Hoje; os indicadores continuam intactos.
    expect(center).not.toContain("em um só lugar");
    expect(center).not.toContain("<TodayStrip");
    expect(center).toContain("<IndicatorCards indicators={indicators} onOpen={setIndicatorKey} />");
    expect(center).toContain("nexo-dashboard-greeting");
    expect(center).toContain("<IndicatorWindow");
    expect(center).toContain("<QuickActionWindows");
  });

  it("feeds the V5 indicators only from official reads, gated by role and module", () => {
    expect(source).toContain('const canReadGrowth = premiumSkin && isAuthenticated && role === "ADMIN" && allowedRoute("/customers")');
    expect(source).toContain("trpc.dashboard.customerGrowth.useQuery(undefined, { enabled: canReadGrowth, retry: false })");
    expect(source).toContain("trpc.dashboard.kpiComparison.useQuery(undefined, { enabled: premiumSkin && isAuthenticated, retry: false })");
    expect(source).toContain('trpc.dashboard.history.useQuery({ days: "30" }, { enabled: canReadReceiptsSeries, retry: false })');
    expect(source).toContain('receiptsHistory.data.every(point => point.receivedCents !== null)');
    expect(source).toContain("today: salesSnapshot.isError ? undefined : salesSnapshot.data?.today");
    expect(source).toContain("financialAuthorityNotice(metrics.financialAuthority)");
    expect(source).toContain('performanceEnabled={isAuthenticated && allowedRoute("/finances")}');
    expect(source).not.toMatch(/series: \[\d/);
    expect(source).not.toMatch(/changePct: \d/);
  });

  it("keeps the official operational assessment for the empty state", () => {
    expect(source).toContain("operationalStateQuery.data?.dashboardState");
    expect(source).not.toContain("operationalSignals.useQuery");
    expect(source).not.toContain('? "ATTENTION" : undefined');
  });

  it("does not keep the previous mocked operational fixtures", () => {
    expect(source).not.toContain("defaultAttentionItems");
    expect(source).not.toContain("defaultQueue");
    expect(source).not.toContain("operationalPipeline");
    expect(source).not.toContain("pulseSignals");
    expect(source).not.toContain("187400");
  });
});

describe("dashboard BFF error semantics", () => {
  const routerSource = readFileSync("server/routers/dashboard.ts", "utf8");

  it("propagates metrics and alerts failures instead of returning fake empty success", () => {
    const dashboardReadSection = routerSource.slice(
      routerSource.indexOf("kpis:"),
      routerSource.indexOf("operationalState:")
    );
    expect(dashboardReadSection).not.toContain("catch");
    expect(dashboardReadSection).not.toContain(
      "return {} as Record<string, unknown>"
    );
  });
});
