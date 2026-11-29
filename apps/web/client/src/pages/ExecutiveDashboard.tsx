import { useIsMobile } from "@/hooks/useMobile";
import { MobileHome } from "@/components/MobileHome";
import { can } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useMemo } from "react";
import {
  ArrowRight,
  CalendarClock,
  CircleDollarSign,
  ClipboardList,
  MessageSquareWarning,
  WalletCards,
  UsersRound,
} from "lucide-react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { OperationalInnerCard } from "@/components/operational";
import { trpc } from "@/lib/trpc";
import { useRenderWatchdog } from "@/hooks/useRenderWatchdog";
import { presentationStatusLabel } from "@/lib/presentation-status";
import {
  resolveExecutiveDashboardState,
} from "@/lib/executive-dashboard-state";
import {
  AppOperationalHeader,
  AppPageEmptyState,
  AppPageErrorState,
  AppPageLoadingState,
  AppPageShell,
  AppSectionBlock,
  AppStatusBadge,
} from "@/components/internal-page-system";
import { NexoExecutiveMetric } from "@/components/app";
import { DashboardSnapshotChart } from "@/components/DashboardSnapshotChart";
type DashboardRecord = Record<string, unknown>;
type QueueItem = {
  id: string;
  type: string;
  entity: string;
  context: string;
  status: string;
  dueLabel: string;
  responsible: string;
  responsibleMissing: boolean;
  ctaLabel: string;
  path: string;
};
type QueueRecord = DashboardRecord & {
  id?: unknown;
  responsibleName?: unknown;
  assigneeName?: unknown;
  ownerName?: unknown;
  type?: unknown;
  title?: unknown;
  context?: unknown;
  amountCents?: unknown;
  startsAt?: unknown;
  dueAt?: unknown;
  dueDate?: unknown;
  deadlineAt?: unknown;
  lastMessageAt?: unknown;
  serviceOrderId?: unknown;
  chargeId?: unknown;
  appointmentId?: unknown;
  messageId?: unknown;
};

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
  operationalQueue?: QueueRecord[];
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
function readString(record: DashboardRecord, key: string) {
  return typeof record[key] === "string" ? (record[key] as string) : "";
}

function formatShortDateTime(value: unknown) {
  if (typeof value !== "string" && !(value instanceof Date))
    return "Prazo não informado";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Prazo não informado";

  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatCurrencyFromCents(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value / 100);
}

function formatCurrencyMentions(value: string) {
  return value.replace(/(\d+)\s+centavos\b/gi, (_, cents: string) =>
    formatCurrencyFromCents(Number(cents))
  );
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

function readResponsible(record: DashboardRecord) {
  const responsible =
    readString(record, "responsibleName") ||
    readString(record, "assigneeName") ||
    readString(record, "ownerName");

  return {
    label: responsible || "—",
    missing: !responsible,
  };
}

function buildQueue(alerts: DashboardAlerts): QueueItem[] {
  return (alerts.operationalQueue ?? []).slice(0, 10).map(item => {
    const type = String(item.type);
    if (type === "OVERDUE_SERVICE_ORDER")
      return {
        id: String(item.id),
        type: "O.S. atrasada",
        entity: String(item.title ?? "Ordem de serviço"),
        context: formatCurrencyMentions(
          String(item.context ?? "Prazo operacional vencido")
        ),
        status: "Prazo vencido",
        dueLabel: "Atraso confirmado pela fonte oficial",
        responsible: readResponsible(asRecord(item)).label,
        responsibleMissing: readResponsible(asRecord(item)).missing,
        ctaLabel: "Destravar",
        path: `/service-orders?id=${String(item.serviceOrderId ?? item.id)}`,
      };
    if (type === "OVERDUE_CHARGE") {
      const amountLabel =
        typeof item.amountCents === "number"
          ? formatCurrencyFromCents(item.amountCents)
          : null;
      const context = formatCurrencyMentions(
        String(item.context ?? "Prazo financeiro vencido")
      )
        .replace(
          new RegExp(
            `${(amountLabel ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(?:-|·)?\\s*`,
            "i"
          ),
          ""
        )
        .replace(/^\s*(?:-|·)\s*/, "");
      return {
        id: String(item.id),
        type: "Cobrança vencida",
        entity: String(item.title ?? "Cliente"),
        context: `${amountLabel ? `${amountLabel} pendentes` : "Valor não informado pela fonte"}${context ? ` · ${context}` : ""}`,
        status: "Vencida",
        dueLabel: "Vencimento confirmado pela fonte oficial",
        responsible: readResponsible(asRecord(item)).label,
        responsibleMissing: readResponsible(asRecord(item)).missing,
        ctaLabel: "Cobrar",
        path: "/finances?view=charges&status=overdue",
      };
    }
    if (type === "CUSTOMER_AWAITING_RESPONSE")
      return {
        id: String(item.id),
        type: "Cliente aguardando resposta",
        entity: String(item.title ?? "Conversa WhatsApp"),
        context: formatCurrencyMentions(
          String(item.context ?? "Conversa aguardando resposta da operação")
        ),
        status: "Aguardando operador",
        dueLabel: formatShortDateTime(item.lastMessageAt),
        responsible: readResponsible(asRecord(item)).label,
        responsibleMissing: readResponsible(asRecord(item)).missing,
        ctaLabel: "Responder cliente",
        path: "/whatsapp",
      };
    if (type === "UNCONFIRMED_APPOINTMENT")
      return {
        id: String(item.id),
        type: "Agendamento sem confirmação",
        entity: String(item.title ?? "Agendamento futuro"),
        context: formatCurrencyMentions(
          String(item.context ?? "Confirmação pendente")
        ),
        status: "Sem confirmação",
        dueLabel: formatShortDateTime(item.startsAt),
        responsible: readResponsible(asRecord(item)).label,
        responsibleMissing: readResponsible(asRecord(item)).missing,
        ctaLabel: "Confirmar agenda",
        path: "/appointments",
      };
    return {
      id: String(item.id),
      type: "Mensagem com falha",
      entity: String(item.title ?? "Mensagem WhatsApp"),
      context: formatCurrencyMentions(
        String(item.context ?? "Falha retornada pelo backend")
      ),
      status: "Falha de envio",
      dueLabel: "Falha recente",
      responsible: readResponsible(asRecord(item)).label,
      responsibleMissing: readResponsible(asRecord(item)).missing,
      priority: "high",
      ctaLabel: "Resolver mensagem",
      path: "/whatsapp",
    };
  });
}

export default function ExecutiveDashboard() {
  useRenderWatchdog("ExecutiveDashboard");
  const isMobile = useIsMobile();
  const [, navigate] = useLocation();
  const { isAuthenticated, role, user } = useAuth();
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
  const queue = useMemo(() => buildQueue(alerts), [alerts]);
  const hasMissingResponsible = queue.some(item => item.responsibleMissing);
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
      context:
        weeklyRevenueInCents !== 0
          ? `Recebimentos líquidos dos estornos confirmados no período. ${revenueTrend}.`
          : readNumber(metrics, "paymentsReceivedCount") === 0 && readNumber(metrics, "refundedWeeklyAmountInCents") === 0
            ? `Sem pagamentos registrados no período. ${revenueTrend}.`
            : `Saldo zerado após recebimentos e estornos do período. ${revenueTrend}.`,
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

  const kpiSnapshot = (field: string) =>
    kpisQuery.isLoading || kpisQuery.isError ? null : readNullableNumber(metrics, field);
  const weeklyReceived = kpiSnapshot(weeklyRevenueField);
  const overdueAmount = alertsQuery.isLoading || alertsQuery.isError
    ? null
    : readNullableNumber(asRecord(alerts.overdueCharges), "totalAmountCents");
  const canSeeFinance = canVisitMobileRoute(role, "/finances");
  const operationSeries = [
    { label: "Agendamentos de hoje", value: todayServicesCount, display: agendaValue, path: "/calendar" },
    { label: "O.S. em aberto", value: kpiSnapshot("openServiceOrders"), display: metricValue("openServiceOrders"), path: "/service-orders" },
    { label: "Clientes ativos", value: kpiSnapshot("totalCustomers"), display: metricValue("totalCustomers"), path: "/customers" },
  ].filter(({ path }) => canVisitMobileRoute(role, path));
  const dashboardCharts = canSeeFinance || operationSeries.length > 0 ? (
    <AppSectionBlock title="Indicadores em gráficos" compact>
      <div className="grid gap-3 lg:grid-cols-2">
        {canSeeFinance ? (
          <DashboardSnapshotChart
            title="Financeiro"
            series={[
              {
                label: "Recebido na semana",
                value: weeklyReceived,
                display: metricValue(weeklyRevenueField, true),
              },
              {
                label: "Vencidas na fila (até 10)",
                value: overdueAmount,
                display: overdueAmount === null
                  ? alertsQuery.isLoading ? "…" : "Indisponível"
                  : formatCurrencyFromCents(overdueAmount),
              },
            ]}
          />
        ) : null}
        {operationSeries.length > 0 ? <DashboardSnapshotChart title="Operação" series={operationSeries} /> : null}
      </div>
    </AppSectionBlock>
  ) : null;
  const renderCreationActions = (compact = false) => (
    <div className="grid gap-2 lg:grid-cols-3">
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
        operationalQueue={isMobile && hasOperationalData ? renderOperationalQueue() : null}
        summary={kpiCards.map(({ label, value, path, Icon }) => ({
          label, value, path, icon: <Icon aria-hidden="true" className="size-4 shrink-0" />,
        }))}
        onRetry={() => {
          void Promise.all([
            kpisQuery.refetch(),
            alertsQuery.refetch(),
            operationalStateQuery.refetch(),
          ]);
        }}
      />
      <details
        open={!isMobile}
        className={hasOperationalData ? "min-w-0 md:contents" : "hidden md:contents"}
      >
        <summary className="min-h-11 py-3 text-sm font-medium md:hidden">Indicadores e detalhes da operação</summary>
        <div className="min-w-0 md:contents">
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
                description="O contrato oficial de indicadores não pôde ser consultado. Nenhum valor zero foi fabricado."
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

          {!isMobile ? renderOperationalQueue() : null}
        </div>
      ) : null}
        </div>
      </details>
      {hasOperationalData ? dashboardCharts : null}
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
    </AppPageShell>
  );

  function renderOperationalQueue() {
    return (
    <AppSectionBlock
      title="Fila operacional"
      compact
      className={dashboardSectionClass}
      subtitle="Itens que exigem execução, ordenados por urgência."
    >
      {alertsQuery.isLoading ? (
        <AppPageLoadingState title="Carregando fila operacional" />
      ) : alertsQuery.isError ? (
        <AppPageErrorState
          title="Fila operacional indisponível"
          description="A fonte oficial da fila não pôde ser consultada. A ausência de itens não representa uma fila vazia."
          onAction={() => void alertsQuery.refetch()}
        />
      ) : queue.length > 0 ? (
        <div className="w-full min-w-0">
          <div
            role="region"
            aria-label="Itens da fila operacional"
            tabIndex={0}
            className="max-h-[340px] w-full min-w-0 overflow-auto rounded-xl border border-[var(--border-subtle)]/70 p-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            <div className="grid min-w-0 gap-2 text-xs">
              {queue.slice(0, 10).map(item => (
                <OperationalInnerCard
                  key={`${item.type}-${item.id}`}
                  className="grid min-w-0 gap-2 border-[var(--border-subtle)]/60 bg-[var(--surface-primary)]/35 p-2.5 text-[var(--text-secondary)] md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {item.type}
                      </span>
                      <AppStatusBadge
                        label={presentationStatusLabel(item.status)}
                      />
                    </div>
                    <strong className="mt-1 block break-words text-sm text-[var(--text-primary)]">
                      {item.entity}
                    </strong>
                    <p className="mt-0.5 line-clamp-3 break-words text-xs">
                      {item.context}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-[var(--text-muted)]">
                      <span>{item.dueLabel}</span>
                      <span>
                        Responsável:{" "}
                        <span
                          className={
                            item.responsibleMissing
                              ? "text-[var(--text-muted)]"
                              : "text-[var(--text-secondary)]"
                          }
                          title={
                            item.responsibleMissing
                              ? "Responsável não informado"
                              : item.responsible
                          }
                          aria-label={
                            item.responsibleMissing
                              ? "Responsável não informado"
                              : undefined
                          }
                        >
                          {item.responsible}
                        </span>
                      </span>
                    </div>
                  </div>
                  <Button
                    className="min-h-11 justify-self-start px-3 text-xs md:min-h-8 md:justify-self-end"
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate(item.path)}
                  >
                    {item.ctaLabel}
                  </Button>
                </OperationalInnerCard>
              ))}
            </div>
          </div>
          {hasMissingResponsible ? (
            <p className="mt-2 text-xs text-[var(--text-muted)]">
              Alguns itens não retornaram responsável pela fonte atual.
            </p>
          ) : null}
          <Button
            className="mt-2 min-h-11 px-0 py-0 md:min-h-8 text-[var(--nx-brand-text,var(--accent-primary))]"
            variant="link"
            size="sm"
            onClick={() => navigate("/timeline")}
          >
            Abrir Timeline
            <ArrowRight className="ml-1 h-3.5 w-3.5" />
          </Button>
        </div>
      ) : (
        <AppPageEmptyState
          title="Fila operacional sem itens retornados"
          description="Não há itens acionáveis na leitura atual. A operação não preenche a fila com exemplos."
        />
      )}
    </AppSectionBlock>
    );
  }
}
