import { MobileHome, type MobileSummaryItem } from "@/components/MobileHome";
import { AssistantEntryPanel } from "@/components/AssistantEntryPanel";
import { can } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements, useModuleAvailable } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import { useMemo } from "react";
import {
  ArrowRight,
  CalendarClock,
  Package,
  ShoppingCart,
  CircleDollarSign,
  ClipboardList,
  MessageSquareWarning,
  WalletCards,
  UsersRound,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { useRenderWatchdog } from "@/hooks/useRenderWatchdog";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import {
  resolveExecutiveDashboardState,
} from "@/lib/executive-dashboard-state";
import {
  AppOperationalHeader,
  AppPageErrorState,
  AppPageLoadingState,
  AppPageShell,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { NexoExecutiveMetric } from "@/components/app";
import { DashboardPendingChart } from "@/components/DashboardPendingChart";
import { DashboardHistoryCharts } from "@/components/DashboardHistoryCharts";
import { DashboardOverview } from "@/components/DashboardOverview";
type DashboardRecord = Record<string, unknown>;
type DashboardAlerts = {
  overdueOrders?: { count?: number; items?: DashboardRecord[] };
  overdueCharges?: {
    count?: number;
    totalAmountCents?: number;
    items?: DashboardRecord[];
  };
  todayServices?: { count?: number; items?: DashboardRecord[] };
  customersWithPending?: { count?: number; items?: DashboardRecord[] };
  doneOrdersWithoutCharge?: {
    count?: number;
    totalAmountCents?: number;
    items?: DashboardRecord[];
  };
  operationalQueue?: { type?: unknown }[];
};

/**
 * Fonte de dados do cockpit operacional:
 * - dashboard.kpis: volumes, comparação histórica, WhatsApp Signals e governança quando o BFF entregar.
 * - dashboard.alerts: alertas financeiros/O.S. e fila transversal leve.
 * - dashboard.operationalState: estado oficial e estado vazio.
 * O cliente realiza apenas formatação, tradução visual e navegação contextual.
 * Estado e severidade permanecem autoritativos.
 */
const fullWidthLayoutClass = "w-full min-w-0";
const dashboardSectionClass = fullWidthLayoutClass;

function asRecord(value: unknown): DashboardRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as DashboardRecord)
    : {};
}

function asAlerts(value: unknown): DashboardAlerts {
  return asRecord(value) as DashboardAlerts;
}

function readNumber(record: DashboardRecord, key: string) {
  return typeof record[key] === "number" && Number.isFinite(record[key])
    ? (record[key] as number)
    : 0;
}

function readNullableNumber(record: DashboardRecord, key: string) {
  return typeof record[key] === "number" && Number.isFinite(record[key])
    ? (record[key] as number)
    : null;
}
function formatCurrencyFromCents(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value / 100);
}

function describeMicroTrend(
  value: number | null,
  lowerIsBetter = false,
  unit: "pct" | "count" = "pct"
) {
  if (value === null) return "Sem base histórica suficiente";
  if (value === 0) return "Estável";
  const improved = lowerIsBetter ? value < 0 : value > 0;
  const arrow = value > 0 ? "↑" : "↓";
  const amount = Math.abs(value).toLocaleString("pt-BR");
  if (unit === "pct")
    return `${arrow} ${improved ? "melhorou" : "piorou"} ${amount}%`;
  return `${arrow} ${value > 0 ? "+" : "-"}${amount} desde o período anterior`;
}

/**
 * §30 — notice for the receipts KPIs: the parallel read found documents and ledger divergent (R5), or there are
 * receipts in currencies other than the organization's, which are never added to its totals (R2). Pure, tested.
 */
export function financialAuthorityNotice(value: unknown): string {
  const info = asRecord(value);
  const parts: string[] = [];
  if (info.reconciled === false) parts.push("Atenção: documentos e razão divergem nesta leitura — confira em Razão e conciliação.");
  const others = Array.isArray(info.otherCurrencies)
    ? info.otherCurrencies.map(o => asRecord(o).currency).filter((c): c is string => typeof c === "string")
    : [];
  if (others.length) parts.push(`Recebimentos em ${others.join(", ")} não entram nestes totais (sem conversão).`);
  return parts.join(" ");
}

export default function ExecutiveDashboard() {
  useRenderWatchdog("ExecutiveDashboard");
  const [, navigate] = useLocation();
  const { isAuthenticated, role, user } = useAuth();
  const premiumSkin = isPremiumSkinEnabled();
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const kpisQuery = trpc.dashboard.kpis.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });
  const alertsQuery = trpc.dashboard.alerts.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });
  const operationalStateQuery = trpc.dashboard.operationalState.useQuery(
    undefined,
    {
      enabled: isAuthenticated,
      retry: false,
    }
  );
  const metrics = useMemo(() => asRecord(kpisQuery.data), [kpisQuery.data]);
  const alerts = useMemo(() => asAlerts(alertsQuery.data), [alertsQuery.data]);
  // Métricas e alertas formam a leitura mínima. Sinais auxiliares degradam
  // apenas seus próprios blocos e nunca escondem dados operacionais válidos.
  const pageLoading =
    kpisQuery.isLoading &&
    alertsQuery.isLoading &&
    operationalStateQuery.isLoading;
  // Uma falha global só existe quando nenhuma fonte do cockpit pode sustentar
  // uma seção. Qualquer contrato válido permanece visível e degrada apenas os
  // blocos que dependem da fonte indisponível.
  const pageError =
    kpisQuery.isError &&
    alertsQuery.isError &&
    operationalStateQuery.isError;
  const unavailableSources = [
    kpisQuery.isError ? "KPIs" : null,
    alertsQuery.isError ? "alertas e fila" : null,
    operationalStateQuery.isError ? "estado operacional" : null,
  ].filter((source): source is string => Boolean(source));
  const isPartiallyUnavailable = unavailableSources.length > 0 && !pageError;
  const dashboardState = resolveExecutiveDashboardState({
    isLoading: pageLoading,
    isError: pageError,
    backendState: operationalStateQuery.data?.dashboardState,
  });
  const comparison = asRecord(metrics.comparison);
  const overdueOrders = alerts.overdueOrders?.count ?? 0;
  const todayServicesCount = alertsQuery.isError || alertsQuery.isLoading
    ? null
    : readNullableNumber(asRecord(alerts.todayServices), "count");
  const agendaValue = todayServicesCount === null
    ? alertsQuery.isLoading ? "…" : "Indisponível"
    : todayServicesCount >= 10 ? "10+" : String(todayServicesCount);
  const overdueCharges = alerts.overdueCharges?.count ?? 0;
  const missingCharges = alerts.doneOrdersWithoutCharge?.count ?? 0;
  const failedMessages = readNumber(
    asRecord(metrics.whatsappSignals),
    "failedMessages"
  );
  const revenueTrend = describeMicroTrend(
    readNullableNumber(comparison, "revenueReceivedPct")
  );
  const completedOrdersTrend = describeMicroTrend(
    readNullableNumber(comparison, "completedServiceOrdersPct")
  );
  const overdueChargesTrend = describeMicroTrend(
    readNullableNumber(comparison, "overdueChargesPct"),
    true
  );
  const failedMessagesTrend = describeMicroTrend(
    readNullableNumber(comparison, "failedMessagesPct"),
    true
  );
  const hasVisibleOperationalEvidence =
    readNumber(metrics, "totalCustomers") > 0 ||
    readNumber(metrics, "openServiceOrders") > 0 ||
    (!alertsQuery.isError &&
      (overdueOrders > 0 ||
        overdueCharges > 0 ||
        (todayServicesCount ?? 0) > 0 ||
        missingCharges > 0));
  const hasOperationalData =
    dashboardState !== "EMPTY" || hasVisibleOperationalEvidence;
  const canCreateCustomer = role !== null && can(role, "customers:create");
  const canCreateAppointment = role !== null && can(role, "appointments:create");
  const canCreateOrder = role !== null && can(role, "orders:create");
  const weeklyRevenueField = metrics.netWeeklyRevenueInCents !== undefined
    ? "netWeeklyRevenueInCents"
    : "weeklyRevenueInCents";
  const weeklyRevenueInCents = readNumber(metrics, weeklyRevenueField);
  const metricValue = (field: string, money = false) => {
    if (kpisQuery.isLoading) return "…";
    if (kpisQuery.isError) return "Indisponível";
    const value = readNullableNumber(metrics, field);
    return value === null ? "Não informado" : money ? formatCurrencyFromCents(value) : String(value);
  };
  const kpiCards = [
    {
      label: "Recebido na semana",
      value: metricValue(weeklyRevenueField, true),
      context: [
        weeklyRevenueInCents !== 0
          ? `Recebimentos líquidos dos estornos confirmados no período. ${revenueTrend}.`
          : readNumber(metrics, "paymentsReceivedCount") === 0 && readNumber(metrics, "refundedWeeklyAmountInCents") === 0
            ? `Sem pagamentos registrados no período. ${revenueTrend}.`
            : `Saldo zerado após recebimentos e estornos do período. ${revenueTrend}.`,
        financialAuthorityNotice(metrics.financialAuthority),
      ].filter(Boolean).join(" "),
      cta: "Ver pagamentos",
      path: "/finances?view=paid",
      Icon: WalletCards,
    },
    {
      label: "O.S. em aberto",
      value: metricValue("openServiceOrders"),
      context: alertsQuery.isError
        ? `Atrasos indisponíveis nesta leitura. ${completedOrdersTrend}.`
        : overdueOrders > 0
          ? `${overdueOrders} atrasada(s) exigem ação. ${completedOrdersTrend}.`
          : `Sem atraso retornado. ${completedOrdersTrend}.`,
      cta: "Abrir execução",
      path: "/service-orders?status=open",
      Icon: ClipboardList,
    },
    {
      label: "Caixa em risco",
      value: alertsQuery.isError
        ? "Indisponível"
        : formatCurrencyFromCents(alerts.overdueCharges?.totalAmountCents ?? 0),
      context: alertsQuery.isError
        ? "O contrato oficial de alertas não respondeu; nenhum zero foi presumido."
        : overdueCharges > 0
          ? `${formatCurrencyFromCents(alerts.overdueCharges?.totalAmountCents ?? 0)} vencidos exigem cobrança. ${overdueChargesTrend}.`
          : `Sem carteira vencida retornada. ${overdueChargesTrend}.`,
      cta: "Abrir cobranças",
      path: "/finances?view=charges&status=overdue",
      Icon: CircleDollarSign,
    },
    {
      label: "Falhas de comunicação",
      value: kpisQuery.isLoading ? "…" : kpisQuery.isError ? "Indisponível" : String(failedMessages),
      context:
        failedMessages > 0
          ? `Falhas podem bloquear confirmações. ${failedMessagesTrend}.`
          : `Sem falhas bloqueando operação. ${failedMessagesTrend}.`,
      cta: "Revisar WhatsApp",
      path: "/whatsapp",
      Icon: MessageSquareWarning,
    },
    {
      label: "Clientes",
      value: metricValue("totalCustomers"),
      context: "Clientes ativos da empresa.",
      cta: "Ver clientes",
      path: "/customers",
      Icon: UsersRound,
    },
    {
      label: "Agendamentos de hoje",
      value: agendaValue,
      context: "Agendados ou confirmados na lista do dia.",
      cta: "Abrir agenda",
      path: "/calendar",
      Icon: CalendarClock,
    },
  ].filter(({ path }) => canVisitMobileRoute(role, path));

  // Use the current civil month returned by the existing commercial contract.
  // Future days are null. The last observed day is today in the organization's timezone.
  const entitlements = useCommercialEntitlements();
  const stockAvailable = useModuleAvailable("estoque_produtos");
  const insightsAvailable = useModuleAvailable("inteligencia_empresarial");
  const allowedRoute = (path: string) => canVisitMobileRoute(role, path) && commercialRouteAccess(path, entitlements).kind === "allow";
  const showSales = premiumSkin && isAuthenticated && role === "ADMIN" && stockAvailable && insightsAvailable && allowedRoute("/sales-orders") && allowedRoute("/commercial-insights");
  const salesSnapshot = trpc.commerce.insights.useQuery({ month: undefined }, { enabled: showSales, retry: false });
  const days = showSales && !salesSnapshot.isError ? salesSnapshot.data?.daily.filter(day => day.registeredOrders !== null && day.registeredCents !== null) ?? [] : [];
  const today = days[days.length - 1];
  const salesValue = today && today.registeredCents !== null && salesSnapshot.data
    ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: salesSnapshot.data.currency }).format(today.registeredCents / 100)
    : salesSnapshot.isLoading ? "…" : "Indisponível";
  const primarySummary: MobileSummaryItem[] = [
    ...(showSales ? [
      { label: "Pedidos hoje", value: today?.registeredOrders != null ? String(today.registeredOrders) : salesSnapshot.isLoading ? "…" : "Indisponível", path: "/sales-orders", icon: <ShoppingCart className="size-4" />, color: "var(--accent-primary)", series: days.slice(-7).map(day => day.registeredOrders!) },
      { label: "Vendas de hoje", value: salesValue, path: "/commercial-insights", icon: <CircleDollarSign className="size-4" />, color: "#b990ef", series: days.slice(-7).map(day => day.registeredCents!) },
    ] : []),
    ...(allowedRoute("/service-orders") ? [{ label: "O.S. em andamento", value: metricValue("inProgressOrders"), path: "/service-orders", icon: <ClipboardList className="size-4" />, color: "var(--success)" }] : []),
    ...(allowedRoute("/customers") ? [{ label: "Clientes ativos", value: metricValue("totalCustomers"), path: "/customers", icon: <UsersRound className="size-4" />, color: "var(--info)" }] : []),
  ];
  // For organizations without commercial insights, retain their operational cards.
  if (!showSales) {
    const fallback = kpiCards.filter(card => ["Recebido na semana", "Agendamentos de hoje"].includes(card.label) && allowedRoute(card.path)).map(({label,value,path,Icon}) => ({label,value,path,icon:<Icon className="size-4" />}));
    primarySummary.unshift(...fallback);
  }
  // The premium performance block uses the existing historical payment read, not order value.
  // In the premium home the financial history is rendered in the dedicated overview tab.
  const canSeeFinance = !premiumSkin && canVisitMobileRoute(role, "/finances");
  const canSeeAppointments = canVisitMobileRoute(role, "/calendar");
  const canSeeOrders = canVisitMobileRoute(role, "/service-orders");
  const dashboardCharts = canSeeFinance || canSeeAppointments || canSeeOrders ? (
    <DashboardHistoryCharts
      canSeeFinance={canSeeFinance}
      canSeeAppointments={canSeeAppointments}
      canSeeOrders={canSeeOrders}
    />
  ) : null;
  const renderCreationActions = (compact = false) => (
    <div className={premiumSkin && compact ? "grid gap-2 md:grid-cols-2 xl:grid-cols-3" : "grid gap-2 lg:grid-cols-3"}>
      {canVisitMobileRoute(role, "/customers") ? (
      <Button asChild variant={compact ? "outline" : "default"} className="h-auto min-h-16 w-full justify-start whitespace-normal px-4 py-3 text-left">
        <Link href={canCreateCustomer ? "/customers?action=create" : "/customers"}>
          <UsersRound aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0">
            <span className="block">{canCreateCustomer ? "Cadastrar cliente" : "Ver clientes"}</span>
            <span className="block text-xs font-normal">
              {canCreateCustomer ? "Inclua um cliente na carteira." : "Consulte os cadastros da carteira."}
            </span>
          </span>
        </Link>
      </Button>
      ) : null}
      {canCreateAppointment ? (
        <Button asChild variant="outline" className="h-auto min-h-16 w-full justify-start whitespace-normal px-4 py-3 text-left">
          <Link href="/appointments?action=create">
            <CalendarClock aria-hidden="true" className="size-5 shrink-0" />
            <span className="min-w-0">
              <span className="block">Novo agendamento</span>
              <span className="block text-xs font-normal">Reserve um horário para o atendimento.</span>
            </span>
          </Link>
        </Button>
      ) : null}
      {canCreateOrder ? (
        <Button asChild variant="outline" className="h-auto min-h-16 w-full justify-start whitespace-normal px-4 py-3 text-left">
          <Link href="/service-orders?action=create">
            <ClipboardList aria-hidden="true" className="size-5 shrink-0" />
            <span className="min-w-0">
              <span className="block">Nova ordem de serviço</span>
              <span className="block text-xs font-normal">Registre um serviço para execução.</span>
            </span>
          </Link>
        </Button>
      ) : null}
      {premiumSkin && compact && canVisitMobileRoute(role, "/pos") ? (
        <Button asChild variant="outline" className="h-auto min-h-16 w-full justify-start whitespace-normal px-4 py-3 text-left">
          <Link href="/pos">
            <ShoppingCart aria-hidden="true" className="size-5 shrink-0" />
            <span className="min-w-0"><span className="block">Abrir PDV</span><span className="block text-xs font-normal">Acesse o caixa de vendas.</span></span>
          </Link>
        </Button>
      ) : null}
      {premiumSkin && compact && canVisitMobileRoute(role, "/inventory") ? (
        <Button asChild variant="outline" className="h-auto min-h-16 w-full justify-start whitespace-normal px-4 py-3 text-left">
          <Link href="/inventory">
            <Package aria-hidden="true" className="size-5 shrink-0" />
            <span className="min-w-0"><span className="block">Consultar estoque</span><span className="block text-xs font-normal">Confira produtos e saldos.</span></span>
          </Link>
        </Button>
      ) : null}
    </div>
  );
  return (
    <AppPageShell className="gap-3 sm:gap-4">
      <MobileHome
        role={role}
        name={user?.name}
        navigate={navigate}
        loading={pageLoading}
        failed={pageError}
        partial={isPartiallyUnavailable}
        empty={!hasOperationalData}
        primarySummary={primarySummary}
        greetingInShell={premiumSkin}
        performance={premiumSkin && isAuthenticated && allowedRoute("/finances") ? <DashboardHistoryCharts featured canSeeFinance canSeeAppointments={false} canSeeOrders={false} /> : null}
        summary={kpiCards.map(({ label, value, path, Icon }) => ({
          label, value, path, icon: <Icon aria-hidden="true" className="size-4 shrink-0" />,
          trend: label === "Recebido na semana" && !kpisQuery.isError && !kpisQuery.isLoading && readNullableNumber(metrics, weeklyRevenueField) !== null
            ? readNullableNumber(comparison, "revenueReceivedPct") : null,
        }))}
        onRetry={() => {
          void Promise.all([
            kpisQuery.refetch(),
            alertsQuery.refetch(),
            operationalStateQuery.refetch(),
          ]);
        }}
      />
      <div className="hidden md:contents">
      {premiumSkin ? (
        <section aria-labelledby="nexo-dashboard-greeting" className="min-w-0 space-y-3">
          <div>
            <h1 id="nexo-dashboard-greeting" className="text-2xl font-semibold tracking-tight text-[var(--text-primary)] lg:text-3xl">Olá{firstName ? `, ${firstName}` : ""}</h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">Acompanhe o panorama da sua empresa.</p>
          </div>
          <div className="relative isolate overflow-hidden rounded-xl border border-[var(--border-subtle)] px-5 py-5 lg:px-6 lg:py-6" style={{ backgroundImage: "linear-gradient(110deg, var(--surface-primary), var(--accent-soft))" }}>
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 -z-10 hidden w-1/3 opacity-25 lg:block">
              <svg viewBox="0 0 240 120" preserveAspectRatio="xMidYMid slice" className="h-full w-full" fill="none" stroke="var(--nx-brand-text)" strokeWidth="1.5">
                <path d="M10 120V85Q10 70 25 70H70Q85 70 85 55V35Q85 20 100 20H240" />
                <path d="M48 120V100Q48 85 63 85H118Q133 85 133 70V55Q133 40 148 40H240" />
                <path d="M90 120V112Q90 97 105 97H164Q179 97 179 82V75Q179 60 194 60H240" />
              </svg>
            </div>
            <p className="text-xs font-semibold tracking-widest text-[var(--nx-brand-text)]">NEXOGESTÃO</p>
            <h2 className="mt-2 text-xl font-semibold tracking-tight text-[var(--text-primary)] lg:text-2xl">Sua operação em um só lugar.</h2>
            <p className="mt-2 max-w-lg text-sm leading-relaxed text-[var(--text-secondary)]">Conecte processos, acompanhe os resultados e encontre os próximos passos da sua operação.</p>
          </div>
        </section>
      ) : (
        <AppOperationalHeader
          className="rounded-none border-0 bg-transparent px-0 py-2 sm:px-0"
          density="compact"
          title="Operação de hoje"
        />
      )}

      {pageLoading ? (
        <AppPageLoadingState
          title="Carregando mesa de comando"
          description="Buscando riscos, fila e indicadores operacionais reais."
        />
      ) : null}
      {pageError ? (
        <AppPageErrorState
          title="Não foi possível ler a operação"
          description="As fontes do Dashboard estão indisponíveis. Tente novamente para consultar os indicadores e a fila."
          onAction={() => {
            void kpisQuery.refetch();
            void alertsQuery.refetch();
            void operationalStateQuery.refetch();
          }}
        />
      ) : null}
      {isPartiallyUnavailable ? (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-xl border border-[var(--warning)]/35 bg-[var(--warning)]/10 p-3 text-sm text-[var(--text-secondary)] sm:flex-row sm:items-center sm:justify-between"
        >
          <p>
            <strong className="text-[var(--text-primary)]">
              Leitura parcial.
            </strong>{" "}
            Indisponível agora: {unavailableSources.join(", ")}. Os dados
            visíveis permanecem válidos.
          </p>
          <Button
            className="shrink-0"
            variant="secondary"
            size="sm"
            onClick={() => {
              if (kpisQuery.isError) void kpisQuery.refetch();
              if (alertsQuery.isError) void alertsQuery.refetch();
              if (operationalStateQuery.isError)
                void operationalStateQuery.refetch();
            }}
          >
            Tentar fontes indisponíveis novamente
          </Button>
        </div>
      ) : null}
      {hasOperationalData ? (
        <div className="w-full min-w-0 space-y-3 sm:space-y-4">
          <AppSectionBlock
            title="Resumo empresarial"
            compact
            className={`${dashboardSectionClass} hidden md:block`}
            subtitle="Indicadores de apoio para decidir rápido."
          >
            {kpisQuery.isLoading ? (
              <AppPageLoadingState title="Carregando KPIs operacionais" />
            ) : kpisQuery.isError ? (
              <AppPageErrorState
                title="KPIs indisponíveis"
                description="O contrato oficial de indicadores não pôde ser consultado. Nenhum valor zero foi fabricado."
                onAction={() => void kpisQuery.refetch()}
              />
            ) : (
              <div className="grid w-full min-w-0 grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {kpiCards.map(({ label, value, context, cta, path, Icon }) => (
                  premiumSkin ? (
                    <Button
                      key={label}
                      type="button"
                      variant="outline"
                      onClick={() => navigate(path)}
                      className="h-full min-h-36 w-full min-w-0 flex-col items-stretch justify-start gap-2 whitespace-normal rounded-xl bg-[var(--surface-elevated)] p-4 text-left hover:border-[var(--nx-line-strong)]"
                    >
                      <span className="flex w-full min-w-0 items-start justify-between gap-2">
                        <span className="min-w-0 text-xs font-medium text-[var(--text-secondary)]">{label}</span>
                        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--nx-brand-text)]"><Icon className="size-4" /></span>
                      </span>
                      <strong className="w-full text-2xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] text-[var(--text-primary)]">{value}</strong>
                      <span className="w-full text-xs font-normal leading-relaxed text-[var(--text-secondary)]">{context}</span>
                      <span className="mt-auto flex w-full items-center justify-between gap-2 pt-1 text-xs font-medium text-[var(--nx-brand-text)]">{cta}<ArrowRight aria-hidden="true" className="size-3.5 shrink-0" /></span>
                    </Button>
                  ) : (
                  <NexoExecutiveMetric
                    key={label}
                    title={label}
                    value={value}
                    context={context}
                    icon={<Icon className="h-4 w-4" />}
                    ctaLabel={cta}
                    onClick={() => navigate(path)}
                    compact
                  />
                  )
                ))}
              </div>
            )}
          </AppSectionBlock>

          <AppSectionBlock
            title="Ferramentas"
            subtitle={premiumSkin ? "Ações rápidas para sua operação." : undefined}
            compact
            className={`${dashboardSectionClass} hidden md:block`}
          >
            {renderCreationActions(true)}
          </AppSectionBlock>

        </div>
      ) : null}
      </div>
      {!pageLoading && !pageError && !hasOperationalData ? (
        <AppSectionBlock
          title="Primeiros passos"
          subtitle={
            canCreateCustomer
              ? "Cadastre um cliente para agendar um atendimento ou abrir uma ordem de serviço."
              : "Ainda não há dados operacionais. Consulte os cadastros em Clientes."
          }
        >
          {renderCreationActions()}
        </AppSectionBlock>
      ) : null}
      {hasOperationalData ? (
        <DashboardPendingChart
          items={alerts.operationalQueue}
          role={role}
          loading={alertsQuery.isLoading}
          error={alertsQuery.isError}
          onRetry={() => void alertsQuery.refetch()}
        />
      ) : null}
      {premiumSkin && isAuthenticated ? <DashboardOverview role={role} metrics={metrics} loading={kpisQuery.isLoading} error={kpisQuery.isError} onRetry={() => void kpisQuery.refetch()} /> : null}
      {dashboardCharts}
      {premiumSkin && isAuthenticated && role ? <AssistantEntryPanel role={role} /> : null}
    </AppPageShell>
  );

}
