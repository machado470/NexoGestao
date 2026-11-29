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
      "Fila operacional",
    ];
    sections.forEach(section => expect(source).toContain(section));
    const renderedSections = sections
      .slice(1)
      .map(section =>
        section === "Fila operacional"
          ? source.indexOf("{!isMobile ? renderOperationalQueue() : null}")
          : source.search(new RegExp(`<AppSectionBlock\\s+title="${section}"`))
      );
    renderedSections.forEach((position, index) => {
      expect(position).toBeGreaterThan(-1);
      if (index > 0)
        expect(position).toBeGreaterThan(renderedSections[index - 1]);
    });

    expect(source).not.toContain('title="Bloco executivo"');

    expect(source).not.toContain("TabsTrigger");
    expect(source).not.toContain("trpc.timeline.listByOrg.useQuery");
    expect(source.indexOf("{hasOperationalData ? dashboardCharts : null}")).toBeGreaterThan(renderedSections.at(-1)!);
    expect(source).toContain('title="Indicadores em gráficos"');
  });

  it("limits the operational queue instead of rendering giant lists", () => {
    expect(source).toContain(".slice(0, 10)");
    expect(source).not.toContain("<table");
    expect(source).toContain("Responsável:");
    expect(source).not.toContain("Motivo:</strong>");
  });

  it("keeps overview panels visible when an empty operational assessment still has overdue charges or recorded customers", () => {
    expect(source).toMatch(/const hasVisibleOperationalEvidence =[\s\S]*?readNumber\(metrics, "totalCustomers"\) > 0[\s\S]*?!alertsQuery\.isError[\s\S]*?overdueCharges > 0/);
    expect(source).toContain('dashboardState !== "EMPTY" || hasVisibleOperationalEvidence');
    expect(source).toContain("!pageLoading && !pageError && !hasOperationalData");
  });

  it("keeps zero and missing states honest without repeating noisy fallbacks", () => {
    expect(source).toContain("Sem pagamentos registrados no período.");
    expect(source).toContain(
      "Alguns itens não retornaram responsável pela fonte atual."
    );
    expect(source).toContain("Responsável não informado");
    expect(source).toContain("item.responsibleMissing");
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

  it("uses the light transversal queue exposed by dashboard alerts as operational incidents", () => {
    expect(source).toContain("alerts.operationalQueue");
    expect(source).toContain("OVERDUE_SERVICE_ORDER");
    expect(source).toContain("OVERDUE_CHARGE");
    expect(source).toContain("UNCONFIRMED_APPOINTMENT");
    expect(source).toContain("CUSTOMER_AWAITING_RESPONSE");
    expect(source).toContain('path: "/appointments"');
    expect(source).toContain('path: "/whatsapp"');
    expect(source).toContain(
      "Itens que exigem execução, ordenados por urgência."
    );
    expect(source).toContain("Atraso confirmado pela fonte oficial");
    expect(source).toContain("Vencimento confirmado pela fonte oficial");
    expect(source).not.toContain("Date.now()");
    expect(source).toContain("Valor não informado pela fonte");
  });

  it("uses the agenda source for the sixth card and separates the chart units", () => {
    expect(source).toContain('readNullableNumber(asRecord(alerts.todayServices), "count")');
    expect(source).toContain('label: "Agendamentos de hoje"');
    expect(source).toContain('path: "/calendar"');
    expect(source).toContain('title="Financeiro"');
    expect(source).toContain('title="Operação"');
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
    expect(source).toContain("nenhum zero foi presumido");
  });

  it("degrades independent official contracts without manufacturing empty success", () => {
    expect(source).toContain("Carregando KPIs operacionais");
    expect(source).toContain("Carregando fila operacional");
    expect(source).toContain("KPIs indisponíveis");
    expect(source).toContain("Nenhum valor zero foi fabricado");
    expect(source).toContain("Fila operacional indisponível");
    expect(source).toContain("não representa uma fila vazia");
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
