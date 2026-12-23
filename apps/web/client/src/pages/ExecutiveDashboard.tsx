import { MobileHome } from "@/components/MobileHome";
import { DashboardCommandCenter } from "@/components/dashboard/DashboardCommandCenter";
import { buildIndicators } from "@/components/dashboard/indicators";
import { buildAlertGroups } from "@/components/dashboard/OperationAlertsCard";
import { activeServiceOrdersFromMetrics } from "@/lib/dashboard-service-orders";
import { LumaAssistant } from "@/components/luma/LumaAssistant";
import { can } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements, useModuleAvailable } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import { useMemo } from "react";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import type { TodayItem } from "@/components/dashboard/DashboardCommandCenter";
import {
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
  operationalQueueTotals?: Partial<Record<string, number>>;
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
  const { timezone: organizationTimezone } = useOrganizationLocale();
  const premiumSkin = isPremiumSkinEnabled();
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
    : String(todayServicesCount);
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
        ? "Não foi possível consultar os alertas agora. Os números não foram zerados; tente atualizar."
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
  // V5 quick actions open the modules' own windows over the dashboard; each degrades with its module.
  const servicesAvailable = useModuleAvailable("gestao_servicos");
  const teamAvailable = useModuleAvailable("gestao_equipe");
  const allowedRoute = (path: string) => canVisitMobileRoute(role, path) && commercialRouteAccess(path, entitlements).kind === "allow";
  const showSales = premiumSkin && isAuthenticated && role === "ADMIN" && stockAvailable && insightsAvailable && allowedRoute("/sales-orders") && allowedRoute("/commercial-insights");
  const salesSnapshot = trpc.commerce.insights.useQuery({ month: undefined }, { enabled: showSales, retry: false });
  const days = showSales && !salesSnapshot.isError ? salesSnapshot.data?.daily.filter(day => day.registeredOrders !== null && day.registeredCents !== null) ?? [] : [];
  // Dashboard Original V5 indicators. Every value, percentage and minigraph comes from an official read:
  // commerce.insights (today vs. yesterday until the same time, daily series), dashboard.kpiComparison
  // (month-to-date vs. previous month, same elapsed time; active and overdue orders over the SAME
  // population OPEN/ASSIGNED/IN_PROGRESS), dashboard.customerGrowth (monthly, ADMIN only in the API)
  // and dashboard.kpis/history for the operational fallback. All periods use the organization timezone.
  const canReadGrowth = premiumSkin && isAuthenticated && role === "ADMIN" && allowedRoute("/customers");
  const customerGrowth = trpc.dashboard.customerGrowth.useQuery(undefined, { enabled: canReadGrowth, retry: false });
  const growthMonths = canReadGrowth && !customerGrowth.isError ? customerGrowth.data ?? [] : [];
  const kpiComparison = trpc.dashboard.kpiComparison.useQuery(undefined, { enabled: premiumSkin && isAuthenticated, retry: false });
  const comparisonData = kpiComparison.isError ? undefined : kpiComparison.data;
  const canReadReceiptsSeries = premiumSkin && isAuthenticated && !showSales && allowedRoute("/finances");
  const receiptsHistory = trpc.dashboard.history.useQuery({ days: "30" }, { enabled: canReadReceiptsSeries, retry: false });
  const receiptsSeries = canReadReceiptsSeries && receiptsHistory.data && receiptsHistory.data.every(point => point.receivedCents !== null)
    ? receiptsHistory.data.map(point => point.receivedCents as number)
    : undefined;
  // P2 (#1369): without kpiComparison, derive the same population from dashboard.kpis —
  // openServiceOrders (OPEN, ASSIGNED) + inProgressOrders (IN_PROGRESS) — which is the population
  // that overdueServiceOrders counts. Numerator and denominator never mix populations.
  const fallbackActiveOrders = activeServiceOrdersFromMetrics(metrics, kpisQuery.isLoading || kpisQuery.isError);
  const indicators = buildIndicators({
    showSales,
    sales: showSales ? {
      loading: salesSnapshot.isLoading,
      error: salesSnapshot.isError,
      currency: salesSnapshot.data?.currency,
      today: salesSnapshot.isError ? undefined : salesSnapshot.data?.today,
      monthOrders: salesSnapshot.data?.registered.orders,
      monthCents: salesSnapshot.data?.registered.totalCents,
      daily: days.map(day => ({ date: day.date, registeredOrders: day.registeredOrders!, registeredCents: day.registeredCents! })),
    } : undefined,
    serviceOrders: {
      allowed: allowedRoute("/service-orders"),
      loading: kpiComparison.isLoading && kpisQuery.isLoading,
      active: comparisonData?.serviceOrders.active ?? fallbackActiveOrders.active,
      overdueActive: comparisonData?.serviceOrders.overdueActive ?? fallbackActiveOrders.overdue,
      opened: comparisonData?.serviceOrders.opened,
      completed: comparisonData?.serviceOrders.completed,
    },
    customers: {
      allowed: allowedRoute("/customers"),
      loading: kpiComparison.isLoading,
      newThisMonth: comparisonData?.newCustomers,
      totalActive: kpisQuery.isLoading || kpisQuery.isError ? null : readNullableNumber(metrics, "totalCustomers"),
      monthly: growthMonths,
    },
    appointmentsToday: { allowed: allowedRoute("/calendar"), value: agendaValue },
    receivedWeek: {
      allowed: allowedRoute("/finances"),
      value: metricValue(weeklyRevenueField, true),
      changePct: !kpisQuery.isError && !kpisQuery.isLoading && readNullableNumber(metrics, weeklyRevenueField) !== null ? readNullableNumber(comparison, "revenueReceivedPct") : null,
      series: receiptsSeries,
      seriesLabels: receiptsHistory.data?.map(point => `${point.week.slice(8, 10)}/${point.week.slice(5, 7)}`),
      notice: financialAuthorityNotice(metrics.financialAuthority),
    },
  });
  const alertGroups = buildAlertGroups(
    (alerts.operationalQueue ?? []) as { type?: unknown; id?: string; title?: string; context?: string }[],
    role,
    showSales && !salesSnapshot.isError ? salesSnapshot.data?.stock.belowMinimum ?? null : null,
    alerts.operationalQueueTotals
  );
  const receiptsNotice = !kpisQuery.isLoading && !kpisQuery.isError && allowedRoute("/finances") ? financialAuthorityNotice(metrics.financialAuthority) : "";
  // Legacy layout charts. The Dashboard Original shows receipts in "Desempenho" and in the overview tab.
  const canSeeFinance = canVisitMobileRoute(role, "/finances");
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
  const retryAll = () => {
    void Promise.all([
      kpisQuery.refetch(),
      alertsQuery.refetch(),
      operationalStateQuery.refetch(),
    ]);
  };
  const legacySummary = kpiCards.map(({ label, value, path, Icon }) => ({
    label, value, path, icon: <Icon aria-hidden="true" className="size-4 shrink-0" />,
    trend: label === "Recebido na semana" && !kpisQuery.isError && !kpisQuery.isLoading && readNullableNumber(metrics, weeklyRevenueField) !== null
      ? readNullableNumber(comparison, "revenueReceivedPct") : null,
  }));

  // Legacy theme (VITE_PREMIUM_SKIN=false): decision-ordered operational sections.
  const legacyLayout = (
    <AppPageShell className="gap-3 sm:gap-4">
      <MobileHome
        role={role}
        name={user?.name}
        navigate={navigate}
        loading={pageLoading}
        failed={pageError}
        partial={isPartiallyUnavailable}
        empty={!hasOperationalData}
        summary={legacySummary}
        onRetry={retryAll}
      />
      <div className="hidden md:contents">
      <AppOperationalHeader
        className="rounded-none border-0 bg-transparent px-0 py-2 sm:px-0"
        density="compact"
        title="Operação de hoje"
      />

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
                description="Não foi possível consultar os indicadores. Para não mostrar números incorretos, os valores ficaram ocultos."
                onAction={() => void kpisQuery.refetch()}
              />
            ) : (
              <div className="grid w-full min-w-0 grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
                {kpiCards.map(({ label, value, context, cta, path, Icon }) => (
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
                ))}
              </div>
            )}
          </AppSectionBlock>

          <AppSectionBlock
            title="Ferramentas"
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
          totals={alerts.operationalQueueTotals}
          role={role}
          loading={alertsQuery.isLoading}
          error={alertsQuery.isError}
          onRetry={() => void alertsQuery.refetch()}
        />
      ) : null}
      {dashboardCharts}
    </AppPageShell>
  );

  if (!premiumSkin) return legacyLayout;

  // Dashboard Original V5 (Premium skin, every width): header and bottom navigation come from
  // MainLayout; the command center composes greeting, banner, indicators (with detail windows),
  // performance, alerts, quick actions (modules' own forms), overview and Luma. Data, RBAC and
  // commercial gates are unchanged; the user leaves only through "Acessar módulo completo".
  // Indicators already represented by the four main cards are not repeated below them.
  const coveredByCards = new Set(["O.S. em aberto", "Clientes", ...indicators.map(indicator => indicator.label)]);
  const secondary = hasOperationalData ? legacySummary.filter(item => !coveredByCards.has(item.label)) : [];
  // F2 · Lote 3 — faixa "Hoje": só dados que esta tela já consulta (dashboard.alerts), sem chamada nova.
  // Cada item respeita o perfil; erro de leitura vira "indisponível", nunca zero.
  const alertsReady = !alertsQuery.isLoading && !alertsQuery.isError;
  const countOf = (record: unknown) => (alertsReady ? readNullableNumber(asRecord(record), "count") : null);
  const todayItems: TodayItem[] = [
    ...(canVisitMobileRoute(role, "/appointments") ? [{ key: "appointments", label: "Atendimentos hoje", value: countOf(alerts.todayServices), path: "/appointments", tone: "neutral" as const }] : []),
    ...(canSeeFinance ? [{ key: "overdue-charges", label: "Cobranças vencidas", value: countOf(alerts.overdueCharges), detail: alertsReady && (alerts.overdueCharges?.count ?? 0) > 0 ? formatCurrencyFromCents(alerts.overdueCharges?.totalAmountCents ?? 0) : undefined, path: "/finances?status=overdue", tone: "attention" as const }] : []),
    ...(canSeeOrders ? [{ key: "overdue-orders", label: "O.S. atrasadas", value: countOf(alerts.overdueOrders), path: "/service-orders", tone: "attention" as const }] : []),
    ...(canSeeFinance ? [{ key: "uncharged", label: "Concluídas sem cobrança", value: countOf(alerts.doneOrdersWithoutCharge), path: "/finances", tone: "attention" as const }] : []),
  ];
  const todayLabel = formatOrganizationDate(new Date(), organizationTimezone, "", { weekday: "long", day: "numeric", month: "long" });
  return (
    <AppPageShell className="gap-3 sm:gap-4" data-dashboard="original">
      <DashboardCommandCenter
        role={role}
        name={user?.name}
        navigate={navigate}
        modules={{ services: servicesAvailable, team: teamAvailable, stock: stockAvailable }}
        canOpenRoute={path => allowedRoute(path.split("?")[0])}
        loading={pageLoading}
        failed={pageError}
        partial={isPartiallyUnavailable}
        empty={!hasOperationalData}
        onRetry={retryAll}
        notice={receiptsNotice}
        indicators={indicators}
        alerts={hasOperationalData ? { groups: alertGroups, loading: alertsQuery.isLoading, error: alertsQuery.isError, onRetry: () => void alertsQuery.refetch() } : null}
        performanceEnabled={isAuthenticated && allowedRoute("/finances")}
        overview={isAuthenticated ? <DashboardOverview role={role} metrics={metrics} loading={kpisQuery.isLoading} error={kpisQuery.isError} onRetry={() => void kpisQuery.refetch()} /> : null}
        assistant={premiumSkin && isAuthenticated && role ? (actions => <LumaAssistant role={role} actions={actions} />) : undefined}
        secondary={secondary}
        today={isAuthenticated && hasOperationalData ? { items: todayItems, loading: alertsQuery.isLoading, dateLabel: todayLabel } : undefined}
        firstSteps={!pageLoading && !pageError && !hasOperationalData ? (
          <AppSectionBlock
            title="Primeiros passos"
            subtitle={
              canCreateCustomer
                ? "Cadastre um cliente para agendar um atendimento ou abrir uma ordem de serviço."
                : "Ainda não há dados operacionais. Consulte os cadastros em Clientes."
            }
          >
            {renderCreationActions(true)}
          </AppSectionBlock>
        ) : null}
      />
    </AppPageShell>
  );
}
