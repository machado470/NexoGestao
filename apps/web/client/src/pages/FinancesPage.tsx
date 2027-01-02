import { transientReadOptions } from "@/lib/read-query-retry";
import { Wallet, CircleCheck, Clock, TriangleAlert, RefreshCw } from "lucide-react";
import { DetailModal, MetricCard } from "@/components/nexo-ui";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { chargeStatusFromRoute } from "@/lib/route-filters";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, formatRecordedMoney, formatRecordedTotal, type Instant } from "@/lib/organization-locale";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import {
  SETTLEMENT_METHOD_OPTIONS,
  useChargeSettlement,
} from "@/components/ChargeSettlementDialogs";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import { Button } from "@/components/ui/button";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { CreateChargeModal } from "@/components/CreateChargeModal";
import {
  AppDataTable,
  AppFiltersBar,
  AppOperationalHeader,
  AppPageErrorState,
  AppPageLoadingState,
  AppSectionBlock,
} from "@/components/internal-page-system";
import {
  AppAlert,
  AppAlertDescription,
  AppEmptyState,
  AppField,
  AppInfoCard,
  AppInput,
  AppSelect,
  AppStatusBadge,
  AppPageShell,
} from "@/components/app-system";
import {
  normalizeArrayPayload,
  normalizeObjectPayload,
} from "@/lib/query-helpers";
import type { OperationalSeverity } from "@/lib/operations/operational-intelligence";
import { trpc } from "@/lib/trpc";
import { FinanceAreaNavigation } from "@/components/FinanceAreaNavigation";
import { ReceivedByOriginSection } from "./ReceivedByOriginSection";
import { ReceivablesAgenda } from "./ReceivablesAgenda";
import { TreasurySection } from "./TreasurySection";
import { TreasuryCashFlowSection } from "./TreasuryCashFlowSection";
import { OrderSettlementPanel } from "@/components/finance/OrderSettlement";
import { refreshOrderMoney } from "@/lib/stock-refresh";
import { AdjustChargeButton } from "@/components/sales/AdjustChargeButton";
import { FinanceNextActions, financeNextActions, type NextActionCharge } from "@/components/finance/FinanceNextActions";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/rbac";
import { organizationToday, shiftDay } from "@/lib/local-date-time";

type Charge = Record<string, any> & { id: string | number };
type ChargeStatusFilter = "PENDING" | "PAID" | "OVERDUE" | "CANCELED";
/** Rótulos dos métodos: os mesmos do diálogo de recebimento compartilhado com a tela de OS. */
const methodOptions = SETTLEMENT_METHOD_OPTIONS;

function money(value: unknown, currency?: unknown) {
  return formatRecordedMoney(value, currency, "Moeda ou valor indisponível");
}

function factualLabel(value: unknown, fallback: string) {
  const text = String(value ?? "").trim();
  return text || fallback;
}

/** F2 · Lote 7: de onde a cobrança veio (O.S., pedido de venda ou lançamento avulso), pelos vínculos registrados. */
function chargeOrigin(charge: Charge): { label: string; href?: string } {
  if (charge.serviceOrderId || charge.serviceOrder?.id) return { label: `O.S. · ${serviceOrderLabel(charge)}`, href: `/service-orders?id=${charge.serviceOrderId ?? charge.serviceOrder?.id}` };
  if (charge.salesOrderId) return { label: "Pedido de venda", href: `/sales-orders?order=${encodeURIComponent(charge.salesOrderId)}` };
  return { label: "Cobrança avulsa" };
}

/** F2 · Lote 7: motivo da fila em linguagem simples, montado com os campos estruturados (sem "null" nem centavos crus). */
function queueReason(item: Charge) {
  const summary = item.financialOperationalSummary ?? {};
  const days = typeof summary.daysOverdue === "number" ? summary.daysOverdue : null;
  const overdue = item.status === "OVERDUE" || (days !== null && days > 0);
  const base = overdue ? (days ? `Vencida há ${days} dia(s)` : "Vencida") : "A vencer";
  const risk = summary.riskLevel && summary.riskLevel !== "NORMAL" ? ` · cliente em situação: ${riskLabel(summary.riskLevel).toLocaleLowerCase("pt-BR")}` : "";
  return `${base}${risk}`;
}

function serviceOrderLabel(charge: Charge) {
  return factualLabel(
    charge.serviceOrder?.title,
    charge.serviceOrderId ?? charge.serviceOrder?.id ?? "Não vinculada"
  );
}

const chargeStatusLabels: Record<string, string> = {
  PENDING: "Pendente",
  OVERDUE: "Vencida",
  PAID: "Paga",
  CANCELED: "Cancelada",
};

function statusLabel(value: unknown) {
  const status = String(value ?? "").trim();
  return chargeStatusLabels[status] ?? (status || "Não informado");
}

function statusTone(
  value: unknown
): "success" | "warning" | "danger" | "neutral" {
  if (value === "PAID") return "success";
  if (value === "OVERDUE") return "danger";
  if (value === "PENDING") return "warning";
  return "neutral";
}

function priorityLabel(value: unknown) {
  const labels: Record<string, string> = {
    HIGH: "Alta",
    MEDIUM: "Média",
    LOW: "Baixa",
  };
  const priority = String(value ?? "").trim();
  return labels[priority] ?? (priority || "Não classificada");
}

function riskLabel(value: unknown) {
  const labels: Record<string, string> = {
    NORMAL: "Normal",
    WARNING: "Atenção",
    RESTRICTED: "Restrito",
    SUSPENDED: "Suspenso",
  };
  const risk = String(value ?? "").trim();
  return labels[risk] ?? (risk || "Não informado");
}

function officialSeverity(value: unknown): OperationalSeverity {
  const severityByOfficialRisk: Record<string, OperationalSeverity> = {
    NORMAL: "healthy",
    WARNING: "pending",
    RESTRICTED: "overdue",
    SUSPENDED: "critical",
  };
  return severityByOfficialRisk[String(value)] ?? "pending";
}

function actionLabel(value: unknown) {
  const labels: Record<string, string> = {
    SEND_PAYMENT_LINK: "Enviar link de pagamento",
    SEND_REMINDER: "Enviar lembrete",
    CALL_CUSTOMER: "Contatar cliente",
    REVIEW_CHARGE: "Revisar cobrança",
    WAIT_FOR_DUE_DATE: "Aguardar vencimento",
  };
  const action = String(value ?? "").trim();
  return labels[action] ?? (action || "Sem recomendação");
}

export default function FinancesPage() {
  const { timezone, currency } = useOrganizationLocale();
  const premiumSkin = isPremiumSkinEnabled();
  // Keep the established mobile presentation through intermediate desktop widths.
  const cardListClass = premiumSkin
    ? "grid min-w-0 gap-3 lg:grid-cols-2 2xl:hidden"
    : "space-y-3 md:hidden";
  const tableListClass = premiumSkin ? "hidden min-w-0 2xl:block" : "hidden md:block";
  const date = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback, { dateStyle: "short" });

  const [, navigate] = useLocation();
  const routeSearch = useSearch();
  const routeParams = new URLSearchParams(routeSearch);
  const focusedChargeId = routeParams.get("chargeId");
  const customerId = routeParams.get("customerId");
  const paymentRequested = routeParams.get("action") === "pay";
  const openedPaymentLink = useRef<string | null>(null);
  // Lote F: a carteira de cobranças (consultar, receber, cancelar e criar) é da Gestão de serviços
  // desde a FI-1. Sem o módulo, o Financeiro continua com o resumo, a origem dos recebimentos e a
  // fila operacional; a carteira dá lugar a um aviso.
  const chargesAvailable = useModuleAvailable("gestao_servicos");
  const focusedChargeIdAvailable = chargesAvailable ? focusedChargeId : null;
  const focusedQuery = trpc.finance.charges.getById.useQuery(
    { id: focusedChargeId ?? "" },
    { enabled: Boolean(focusedChargeIdAvailable), ...transientReadOptions }
  );
  const focusedCharge = normalizeObjectPayload<Charge>(focusedQuery.data);
  const [openCreate, setOpenCreate] = useState(false);
  useCreateFromRoute("finance:update", setOpenCreate);
  const createTriggerRef = useRef<HTMLButtonElement | null>(null);
  // Indicadores e alertas chegam com o filtro na URL (?status=overdue, ?view=paid).
  const routeStatus = chargeStatusFromRoute(routeParams);
  const [status, setStatus] = useState<string>(routeStatus ?? "all");
  useEffect(() => { if (routeStatus) setStatus(routeStatus); }, [routeStatus, routeSearch]);
  const [portfolioPage, setPortfolioPage] = useState(1);
  const [portfolioView, setPortfolioView] = useState<"list" | "agenda">("list");
  const [search, setSearch] = useState("");
  // F2 · Lote 7: filtro local "pagas em parte" (saldo e pagamento registrados); vale sobre a página carregada.
  const [onlyPartial, setOnlyPartial] = useState(false);
  const [metricIndex, setMetricIndex] = useState<number | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const metricOrigin = useRef<HTMLElement | null>(null);
  const detailOrigin = useRef<HTMLElement | null>(null);
  const restoreFocus = (event: Event, origin: HTMLElement | null) => {
    event.preventDefault();
    if (origin?.isConnected && origin !== document.body) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    document.getElementById("finance-search")?.focus({ preventScroll: true });
  };

  // Busca, situação e cliente são filtrados no servidor: valem para a carteira inteira, não só para a página aberta.
  const term = useDebouncedValue(search).trim();
  const filters = {
    ...(status !== "all" ? { status: status as ChargeStatusFilter } : {}),
    ...(term ? { q: term } : {}),
    ...(customerId ? { customerId } : {}),
  };
  const filtered = Object.keys(filters).length > 0;
  const chargesQuery = trpc.finance.charges.list.useQuery(
    { page: portfolioPage, limit: 500, ...filters },
    { ...transientReadOptions, enabled: chargesAvailable }
  );
  // O fluxo de caixa precisa da carteira completa. Sem filtro, é a mesma consulta já em memória.
  const portfolioQuery = trpc.finance.charges.list.useQuery(
    { page: 1, limit: 500 },
    { ...transientReadOptions, enabled: chargesAvailable }
  );
  const portfolio = normalizeArrayPayload<Charge>(portfolioQuery.data);
  const portfolioPagination = portfolioQuery.data?.pagination;
  useEffect(() => { setPortfolioPage(1); setDetailId(null); }, [status, term, customerId]);
  const statsQuery = trpc.finance.charges.stats.useQuery({}, { ...transientReadOptions });
  const originQuery = trpc.finance.charges.receivedByOrigin.useQuery(undefined, { retry: false });
  const queueQuery = trpc.finance.operationalQueue.useQuery(
    { limit: 50 },
    { ...transientReadOptions }
  );
  // Lote A: cobranças de pedidos que esperam ajuste. Sem esta leitura, a API continua recusando receber e lembrar por elas.
  const suspendedQuery = trpc.finance.suspendedCharges.useQuery(undefined, { ...transientReadOptions, enabled: chargesAvailable });
  const adjustCharge = trpc.finance.reconcileCharge.useMutation();
  const suspended = new Map((suspendedQuery.data ?? []).map(item => [item.chargeId, item] as const));
  const chargeBadge = (charge: Charge) => suspended.has(String(charge.id)) ? { label: "Suspensa", tone: "warning" as const } : { label: statusLabel(charge.status), tone: statusTone(charge.status) };
  const charges = normalizeArrayPayload<Charge>(chargesQuery.data);
  const pagination = chargesQuery.data?.pagination;
  const queueAll = normalizeArrayPayload<Charge>(queueQuery.data);
  // F2 · Lote 7: no tema Premium a fila mostra só o que pede ação agora; o que apenas aguarda o vencimento já está
  // na carteira e nas próximas ações (sem repetir a mesma cobrança três vezes na página).
  const needsAction = (item: Charge) => item.financialOperationalSummary?.recommendedAction !== "WAIT_FOR_DUE_DATE";
  const queue = premiumSkin ? queueAll.filter(needsAction) : queueAll;
  const waitingCount = queueAll.length - queue.length;
  const stats = statsQuery.data as any;
  const financeMetrics = [
    { label: "Recebido", metric: stats?.paid, tone: "green", icon: <CircleCheck /> },
    { label: "A receber", metric: stats?.pending, tone: "orange", icon: <Clock /> },
    { label: "Vencido", metric: stats?.overdue, tone: "red", icon: <TriangleAlert /> },
  ] as const;
  const chosenMetric = metricIndex === null ? undefined : financeMetrics[metricIndex];
  // F2 · Lote 7: próximas ações. Pedidos só para quem acessa Pedidos de venda; tesouraria pela mesma leitura da seção.
  const { role } = useAuth();
  // Módulo Vendas: sem ele, o item "vendas sem cobrança" some (dependência degradada, Lote F).
  const salesAvailable = useModuleAvailable("vendas_pdv");
  const seesOrders = Boolean(role && can(role, "inventory:manage")) && premiumSkin && salesAvailable;
  const shippedQuery = trpc.commerce.salesOrders.useQuery({ page: 1, status: "FULFILLED" }, { ...transientReadOptions, enabled: seesOrders });
  const treasuryQuery = trpc.treasury.overview.useQuery({ accountPage: 1, payablePage: 1, movementPage: 1 }, { retry: false, refetchOnWindowFocus: false, enabled: premiumSkin });
  const today = organizationToday(timezone);
  // Sem o fuso confirmado não há "hoje": vencimentos não são classificados.
  const portfolioComplete = today !== "" && chargesAvailable && portfolioQuery.isSuccess && !portfolioQuery.isError && portfolioPagination?.total === portfolio.length && (portfolioPagination?.pages ?? 1) <= 1;
  const scrollToPortfolio = () => document.getElementById("finance-portfolio")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const nextActions = financeNextActions({
    today,
    in7days: shiftDay(today, 7),
    currency,
    overdue: statsQuery.isSuccess && !statsQuery.isError ? stats?.overdue : null,
    portfolio: portfolioComplete ? (portfolio as NextActionCharge[]) : undefined,
    shippedOrders: shippedQuery.isSuccess && shippedQuery.data.items.every(item => item.charge !== undefined) ? shippedQuery.data.items : undefined,
    payables: today && treasuryQuery.isSuccess && treasuryQuery.data ? { items: treasuryQuery.data.payables.items, complete: treasuryQuery.data.payables.pages <= 1 } : undefined,
    suspended: suspendedQuery.data,
    onOverdue: () => { setOnlyPartial(false); setStatus("OVERDUE"); scrollToPortfolio(); },
    onDueSoon: () => { setOnlyPartial(false); setStatus("PENDING"); scrollToPortfolio(); },
    onPartial: () => { setStatus("all"); setOnlyPartial(true); scrollToPortfolio(); },
  });
  const metricValue = (metric: any) => statsQuery.isError ? "Indisponível" : !statsQuery.isSuccess || statsQuery.isFetching ? "…" : formatRecordedTotal(metric?.amountCents, stats?.currencies, currency);
  const metricCount = (metric: any) => statsQuery.isSuccess && !statsQuery.isFetching && !statsQuery.isError && typeof metric?.count === "number" ? `${metric.count} ${metric.count === 1 ? "item" : "itens"}` : "Sem contagem";

  const visibleCharges = useMemo(() => {
    // Enquanto a resposta do servidor não chega, a digitação filtra o que já está na tela.
    const typing = search.trim();
    const local = typing === term ? "" : typing.toLocaleLowerCase("pt-BR");
    return charges.filter(charge => {
      if (customerId && String(charge.customerId) !== customerId) return false;
      if (onlyPartial && !(Number(charge.paidAmountCents ?? 0) > 0 && Number(charge.balanceCents ?? 0) > 0)) return false;
      if (status !== "all" && String(charge.status) !== status) return false;
      if (!local) return true;
      return [charge.id, charge.customer?.name, charge.serviceOrder?.title, charge.serviceOrderId, charge.serviceOrder?.id]
        .some(value => String(value ?? "").toLocaleLowerCase("pt-BR").includes(local));
    });
  }, [charges, search, term, status, customerId, onlyPartial]);

  const detailCharge = chargesAvailable && chargesQuery.isSuccess && !chargesQuery.isError ? charges.find(charge => String(charge.id) === detailId) : undefined;
  const utils = trpc.useUtils();
  const refresh = async () => {
    void refreshOrderMoney(utils);
    const results = await Promise.allSettled([
      ...(chargesAvailable ? [chargesQuery.refetch(), ...(filtered || portfolioPage > 1 ? [portfolioQuery.refetch()] : [])] : []),
      ...(focusedChargeIdAvailable ? [focusedQuery.refetch()] : []),
      statsQuery.refetch(),
      originQuery.refetch(),
      queueQuery.refetch(),
      ...(chargesAvailable ? [suspendedQuery.refetch()] : []),
    ]);
    return results.every(
      result => result.status === "fulfilled" && !result.value.isError
    );
  };

  // Recebimento e cancelamento: o mesmo hook e os mesmos diálogos da tela de OS (Lote E).
  const settlement = useChargeSettlement({ refresh });
  const openPayment = settlement.openPayment;

  useEffect(() => {
    if (!focusedChargeIdAvailable || !paymentRequested) {
      openedPaymentLink.current = null;
      return;
    }
    if (
      focusedQuery.isFetching ||
      focusedQuery.isError ||
      !focusedCharge ||
      String(focusedCharge.id) !== focusedChargeId ||
      openedPaymentLink.current === focusedChargeId
    )
      return;
    openedPaymentLink.current = focusedChargeId;
    // Fora de PENDING/OVERDUE o hook avisa que a cobrança não aceita pagamento.
    openPayment(focusedCharge);
  }, [
    focusedChargeId,
    paymentRequested,
    focusedCharge,
    focusedQuery.isFetching,
    focusedQuery.isError,
  ]);

  const newChargeAction = (className?: string) =>
    chargesAvailable ? (
      <Button className={className} data-create-focus="charge" onClick={event => { createTriggerRef.current = event.currentTarget; setOpenCreate(true); }}>Nova cobrança</Button>
    ) : undefined;

  const renderQueueAction = (item: Charge) => {
    const summary = item.financialOperationalSummary ?? {};
    return (<>
{summary.recommendedActionTarget === "CUSTOMER" &&
                      item.customerId ? (
                        <Button
                          size="sm"
                          onClick={() =>
                            navigate(
                              `/whatsapp?customerId=${item.customerId}&chargeId=${item.id}`
                            )
                          }
                        >
                          {actionLabel(summary.recommendedAction)}
                        </Button>
                      ) : summary.recommendedActionTarget === "CHARGE" && chargesAvailable ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openPayment(item)}
                        >
                          Abrir cobrança
                        </Button>
                      ) : (
                        <span>Sem destino definido</span>
                      )}
    </>);
  };
  const renderChargeActions = (charge: Charge) => {
    const held = suspended.get(String(charge.id));
    return held ? (
      <AdjustChargeButton charge={{ id: held.chargeId, amountCents: held.amountCents, correctCents: held.correctCents, paidCents: Number(charge.paidAmountCents ?? 0) }} currency={held.currency} adjust={adjustCharge.mutateAsync} onSaved={() => void refresh()} />
    ) : (
<div className="flex flex-wrap gap-2">
                      {["PENDING", "OVERDUE"].includes(
                        String(charge.status)
                      ) ? (
                        <>
                          <Button size="sm" onClick={() => openPayment(charge)}>
                            Registrar pagamento
                          </Button>
                          {/* F2 · Lote 7.1: com pagamento registrado a API recusa o cancelamento; o botão não aparece. */}
                          {Number(charge.paidAmountCents ?? 0) > 0 ? null : <Button
                            size="sm"
                            variant="outline"
                            onClick={() => settlement.openCancellation(charge)}
                          >
                            Cancelar
                          </Button>}
                        </>
                      ) : (
                        premiumSkin ? null : <span>Sem ação disponível</span>
                      )}
                    </div>
    );
  };

  return (
    <AppPageShell data-finance={premiumSkin ? "premium" : undefined} className={cn("operational-mobile-page mobile-module-page min-w-0 gap-4", premiumSkin && "nexo-dash")} data-testid="finances-authoritative-page">
      {premiumSkin ? <section aria-label="Financeiro" className="nexo-dash-hero rounded-2xl border border-[var(--border-subtle)] p-4 sm:p-5">
        <div className="flex min-w-0 flex-wrap items-center gap-3"><span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><Wallet className="size-5" /></span><div className="min-w-0 flex-1"><h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-2xl">Financeiro</h1><p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">Cobranças, recebimentos e pendências.</p></div><Button variant="outline" className="min-h-11" aria-label="Atualizar financeiro" onClick={() => void refresh()}><RefreshCw aria-hidden="true" className="size-4" />Atualizar</Button>{newChargeAction("nexo-brand-action min-h-11 w-full rounded-xl sm:w-auto")}</div>
      </section> : <>
      <MobileModuleHeader title="Financeiro" description="Cobranças, recebimentos e pendências."
        context={chargesAvailable && chargesQuery.isSuccess ? `${charges.length} ${charges.length === 1 ? "cobrança carregada" : "cobranças carregadas"}` : undefined}
        primaryAction={newChargeAction("min-h-11")}
        onRefresh={() => void refresh()}
      />
      <div className="hidden md:block">
      <AppOperationalHeader
        title={premiumSkin ? "Financeiro" : "Financeiro operacional"}
        description="Acompanhe cobranças, recebimentos e pendências."
        primaryAction={newChargeAction()}
        secondaryActions={
          <Button variant="outline" onClick={() => void refresh()}>
            Atualizar
          </Button>
        }
        contextChips={
          <>
            {chargesAvailable ? (
              <AppStatusBadge
                label={`${charges.length} cobrança(s) na lista`}
              />
            ) : null}
            <AppStatusBadge label={`Avaliação: ${date(stats?.evaluatedAt)}`} />
          </>
        }
      />
      </div>
      </>}

      <FinanceAreaNavigation current="/finances" />

      {focusedChargeIdAvailable ? (
        <AppSectionBlock
          title="Cobrança selecionada"
          subtitle="Registro aberto a partir do link."
        >
          {focusedQuery.isLoading ? (
            <AppPageLoadingState title="Carregando cobrança selecionada" />
          ) : focusedQuery.isError ||
            !focusedCharge ||
            String(focusedCharge.id) !== focusedChargeId ? (
            <AppPageErrorState
              title="Cobrança indisponível"
              description="O registro não foi encontrado ou você não possui acesso."
              actionLabel="Tentar novamente"
              onAction={() => void focusedQuery.refetch()}
            />
          ) : (
            <div className="space-y-2">
              <p>
                {factualLabel(
                  focusedCharge.customer?.name,
                  "Cliente não informado"
                )}{" "}
                · {chargeBadge(focusedCharge).label}
              </p>
              <p>Saldo oficial: {money(focusedCharge.balanceCents, focusedCharge.currency)}</p>
              {["PENDING", "OVERDUE"].includes(String(focusedCharge.status)) && !suspended.has(String(focusedCharge.id)) ? (
                <Button onClick={() => openPayment(focusedCharge)}>
                  Registrar pagamento
                </Button>
              ) : null}
              {focusedCharge.salesOrderId ? <OrderSettlementPanel orderId={String(focusedCharge.salesOrderId)} currency={String(focusedCharge.currency)} onChanged={() => void refresh()} /> : null}
            </div>
          )}
          <Button variant="outline" onClick={() => navigate("/finances")}>
            Ver carteira completa
          </Button>
        </AppSectionBlock>
      ) : null}
      {customerId ? (
        <AppAlert>
          <AppAlertDescription>
            Carteira filtrada pelo cliente selecionado.
            <Button variant="outline" onClick={() => navigate("/finances")}>
              Ver todos os clientes
            </Button>
          </AppAlertDescription>
        </AppAlert>
      ) : null}

      <AppSectionBlock
        className="mobile-flat-section"
        title="Resumo financeiro"
        compact
      >
        {premiumSkin ? null : <ReceivedByOriginSection data={originQuery.data} loading={originQuery.isLoading} error={originQuery.isError} fetching={originQuery.isFetching} />}
        {statsQuery.isLoading ? (
          <AppPageLoadingState title="Carregando indicadores" />
        ) : statsQuery.isError ? (
          <AppAlert>
            <AppAlertDescription>
              Indicadores indisponíveis. A carteira permanece visível.{" "}
              <Button
                variant="outline"
                onClick={() => void statsQuery.refetch()}
              >
                Tentar novamente
              </Button>
            </AppAlertDescription>
          </AppAlert>
        ) : premiumSkin ? (
          <section aria-label="Indicadores financeiros" className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3">
            {financeMetrics.map((item, index) => <MetricCard key={item.label} label={item.label} value={metricValue(item.metric)} note={metricCount(item.metric)} tone={item.tone} icon={item.icon} wide={index === 0} className={index === 0 ? "md:col-span-1" : undefined} onOpen={() => { metricOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setMetricIndex(index); }} />)}
          </section>
        ) : (
          <div className={cn("finance-summary-grid grid grid-cols-1 gap-2 min-[480px]:grid-cols-3", premiumSkin && "md:gap-4")}>
            {[
              ["Recebido", stats?.paid],
              ["A receber", stats?.pending],
              ["Vencido", stats?.overdue],
            ].map(([title, metric]) => (
              <AppInfoCard key={String(title)} className={cn("min-w-0", premiumSkin && "md:p-4 md:space-y-2")}>
                <p className="text-sm text-muted-foreground">{String(title)}</p>
                <strong className={cn("block break-words text-base font-semibold tabular-nums sm:text-lg", premiumSkin && "md:text-xl xl:text-2xl")}>{formatRecordedTotal((metric as any)?.amountCents, stats?.currencies, currency)}</strong>
                <p>
                  {typeof (metric as any)?.count === "number"
                    ? `${(metric as any).count} ${(metric as any).count === 1 ? "item" : "itens"}`
                    : "Quantidade indisponível"}
                </p>
              </AppInfoCard>
            ))}
          </div>
        )}
        {Array.isArray(stats?.currencies) && stats.currencies.length > 1 ? <p className="mt-2 text-sm text-muted-foreground">Há cobranças em moedas diferentes. Consulte os valores por cobrança.</p> : null}
        {premiumSkin ? <div className="mt-3 min-w-0 space-y-3">
          <FinanceNextActions
            items={nextActions}
            coverage={portfolioQuery.isLoading || statsQuery.isLoading ? "loading" : portfolioComplete && statsQuery.isSuccess && !statsQuery.isError ? "complete" : "partial"}
          />
          {/* Recebidos por origem (cobranças e PDV) logo abaixo, recolhidos: o detalhe continua a um toque. */}
          <details data-finance-origin className="group min-w-0 rounded-2xl border border-[var(--border-subtle)]">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">Recebimentos por origem (cobranças e PDV)<span aria-hidden="true" className="text-[var(--text-secondary)] group-open:rotate-180">▾</span></summary>
            <div className="p-2 pt-0"><ReceivedByOriginSection data={originQuery.data} loading={originQuery.isLoading} error={originQuery.isError} fetching={originQuery.isFetching} /></div>
          </details>
        </div> : null}

      </AppSectionBlock>

      <TreasuryCashFlowSection receivables={chargesAvailable && portfolioQuery.isSuccess && !portfolioQuery.isError && !portfolioQuery.isFetching && portfolioPagination?.total === portfolio.length && portfolioPagination.pages <= 1 ? portfolio : undefined} />
      <TreasurySection timezone={timezone} />

      <div id="finance-portfolio" className="min-w-0 scroll-mt-20" />
      <AppSectionBlock
        title="Carteira de cobranças"
        className="mobile-flat-section"
        subtitle="Encontre uma cobrança e consulte seus pagamentos."
      >
        {!chargesAvailable ? (
          <div data-testid="finances-charges-module-unavailable">
            <AppEmptyState
              title="Carteira de cobranças no módulo Gestão de serviços"
              description="Cobranças nascem da OS e são recebidas por ela. O resumo e a fila do Financeiro continuam disponíveis."
              action={<Button variant="outline" onClick={() => navigate("/billing")}>Ver planos</Button>}
            />
          </div>
        ) : (<>
        <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Visualização da carteira">
          <Button variant={portfolioView === "list" ? "default" : "outline"} aria-pressed={portfolioView === "list"} onClick={() => setPortfolioView("list")}>Carteira</Button>
          <Button variant={portfolioView === "agenda" ? "default" : "outline"} aria-pressed={portfolioView === "agenda"} onClick={() => setPortfolioView("agenda")}>Agenda de recebíveis</Button>
        </div>
        <AppFiltersBar className="module-filters mb-3 grid gap-2 sm:grid-cols-2">
          <AppField label="Buscar cliente ou O.S." htmlFor="finance-search">
            <AppInput
              id="finance-search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Cliente, cobrança ou O.S."
            />
          </AppField>
          <AppField label="Status da cobrança" htmlFor="finance-status">
            <AppSelect
              id="finance-status"
              ariaLabel="Filtrar por status"
              value={status}
              onValueChange={setStatus}
              options={[
                { value: "all", label: "Todos" },
                { value: "PENDING", label: "Pendentes" },
                { value: "OVERDUE", label: "Vencidas" },
                { value: "PAID", label: "Pagas" },
                { value: "CANCELED", label: "Canceladas" },
              ]}
            />
          </AppField>
        </AppFiltersBar>
        {premiumSkin && !chargesQuery.isError && !chargesQuery.isLoading ? (
          <div className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-[var(--text-secondary)]">{visibleCharges.length} de {charges.length} cobranças carregadas</p>
            <span className="flex flex-wrap items-center gap-2">
              {/* Só aparece quando há cobrança com pagamento e saldo: a regra atual exige pagamento do valor exato. */}
              {onlyPartial || charges.some(charge => Number(charge.paidAmountCents ?? 0) > 0 && Number(charge.balanceCents ?? 0) > 0) ? <Button size="sm" variant={onlyPartial ? "default" : "outline"} aria-pressed={onlyPartial} className="min-h-11" onClick={() => setOnlyPartial(value => !value)}>Pagas em parte</Button> : null}
              {search || status !== "all" || onlyPartial ? <Button size="sm" variant="ghost" className="min-h-11" onClick={() => { setSearch(""); setStatus("all"); setOnlyPartial(false); }}>Limpar filtros</Button> : null}
            </span>
          </div>
        ) : null}
        {pagination && (!premiumSkin || pagination.pages > 1) && <div className="mb-3 space-y-2 text-sm"><p className="text-[var(--text-muted)]">{filtered ? "Busca e filtros consideram a carteira inteira." : "Busque por cliente, O.S. ou código da cobrança."}{pagination.pages > 1 ? " A agenda mostra a página aberta." : ""}</p><div className="flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" disabled={portfolioPage <= 1 || chargesQuery.isFetching} onClick={() => { setDetailId(null); setPortfolioPage(n => n - 1); }}>Anterior</Button><span role="status">Página {portfolioPage} de {Math.max(1, pagination.pages)} · {pagination.total} {filtered ? "encontradas" : "registros"}</span><Button variant="outline" size="sm" disabled={portfolioPage >= pagination.pages || chargesQuery.isFetching} onClick={() => { setDetailId(null); setPortfolioPage(n => n + 1); }}>Próxima</Button></div></div>}
        {chargesQuery.isError ? (
          <AppPageErrorState error={chargesQuery.error}
            title="Carteira indisponível"
            description="Sua sessão continua válida. A cobrança selecionada pode ser consultada independentemente da carteira."
            actionLabel="Tentar novamente"
            onAction={() => void chargesQuery.refetch()}
          />
        ) : chargesQuery.isLoading ? (
          <AppPageLoadingState title="Carregando cobranças" />
        ) : portfolioView === "agenda" ? (
          <ReceivablesAgenda charges={visibleCharges} timezone={timezone} onOpen={id => navigate(`/finances?chargeId=${encodeURIComponent(id)}`)} />
        ) : visibleCharges.length === 0 ? (
          // F2 · Lote 3: carteira vazia de verdade (primeira utilização) ≠ filtro sem resultado.
          charges.length === 0 && !search.trim() && status === "all" && !customerId ? (
            <AppEmptyState
              title="Nenhuma cobrança ainda"
              description="As cobranças nascem das ordens de serviço concluídas ou podem ser lançadas aqui. Quando houver, elas aparecem nesta carteira com vencimento e situação."
              action={newChargeAction("min-h-11")}
            />
          ) : (
            <AppEmptyState
              title="Nenhuma cobrança encontrada"
              description="Nenhuma cobrança corresponde aos filtros."
              action={<Button variant="outline" className="min-h-11" onClick={() => { setSearch(""); setStatus("all"); }}>Limpar filtros</Button>}
            />
          )
        ) : (
          <>
          <div className={cardListClass} aria-label={premiumSkin ? "Cobranças em cartões" : "Cobranças no celular"}>
            {visibleCharges.map(charge => <article key={String(charge.id)} aria-label={`Cobrança de ${factualLabel(charge.customer?.name, "cliente não informado")}`} className="module-list-item min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="min-w-0 flex-1 break-words font-semibold">{factualLabel(charge.customer?.name, "Cliente não informado")}</h3><AppStatusBadge {...chargeBadge(charge)} /></div>
              {premiumSkin ? (() => { const origin = chargeOrigin(charge); return <p data-charge-origin className="break-words text-xs text-[var(--text-muted)]">{origin.href ? <a href={origin.href} className="font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline">{origin.label}</a> : origin.label} · Vence {date(charge.dueDate)}</p>; })() : <p className="break-words text-xs text-[var(--text-muted)]">O.S.: {serviceOrderLabel(charge)} · Vence {date(charge.dueDate)}</p>}
              {premiumSkin && Number(charge.paidAmountCents ?? 0) > 0 && Number(charge.balanceCents ?? 0) > 0 ? (
                <div data-charge-partial className="space-y-1 text-sm">
                  <p className="flex flex-wrap justify-between gap-1"><span>Falta receber <strong className="tabular-nums">{money(charge.balanceCents, charge.currency)}</strong></span><span className="text-[var(--text-secondary)] tabular-nums">pago {money(charge.paidAmountCents, charge.currency)} de {money(charge.amountCents, charge.currency)}</span></p>
                  <progress aria-label={`Pago ${money(charge.paidAmountCents, charge.currency)} de ${money(charge.amountCents, charge.currency)}`} value={Number(charge.paidAmountCents)} max={Number(charge.amountCents) || 1} className="nexo-progress" />
                </div>
              ) : premiumSkin ? (
                <p className="break-words text-xl font-semibold tabular-nums">{money(charge.status === "PAID" ? charge.amountCents : charge.balanceCents, charge.currency)}{charge.status === "PAID" ? <span className="ml-2 text-xs font-normal text-[var(--text-secondary)]">recebido</span> : null}</p>
              ) : null}
              {premiumSkin ? null : <dl className="space-y-2 text-sm"><div className="min-w-0"><dt className="text-xs text-[var(--text-muted)]">{premiumSkin && charge.status === "PAID" ? "Valor original" : "Saldo da cobrança"}</dt><dd className="mt-1 break-words text-xl font-semibold tabular-nums">{money(premiumSkin && charge.status === "PAID" ? charge.amountCents : charge.balanceCents, charge.currency)}</dd></div><div className="flex min-w-0 flex-wrap gap-x-2 text-xs text-[var(--text-muted)]"><dt>{premiumSkin && charge.status === "PAID" ? "Saldo da cobrança" : "Valor original"}</dt><dd className="break-words">{money(premiumSkin && charge.status === "PAID" ? charge.balanceCents : charge.amountCents, charge.currency)}</dd></div></dl>}
              {premiumSkin ? <Button variant="outline" className="min-h-11 w-full" aria-haspopup="dialog" onClick={event => { detailOrigin.current = event.currentTarget; setDetailId(String(charge.id)); }}>Pagamentos e detalhes</Button> : <details className="rounded-lg border border-[var(--border-subtle)] p-2"><summary className="min-h-11 cursor-pointer py-2 text-sm">Pagamentos e detalhes</summary>
                <div className="space-y-2 text-sm"><p>Pago: {money(charge.paidAmountCents, charge.currency)}</p>
                {Number(charge.refundedAmountCents ?? 0) > 0 ? <p>Estornado: {money(charge.refundedAmountCents, charge.currency)} · Recebido líquido: {money(charge.netReceivedAmountCents, charge.currency)}</p> : null}
                <p>{typeof charge.daysOverdue === "number" ? `${charge.daysOverdue} dia(s) de atraso` : "Atraso não calculado"}</p>
                {Array.isArray(charge.payments) && charge.payments.length ? charge.payments.map((payment: any, index: number) => <p key={index}>{money(payment.amountCents, charge.currency)} · {date(payment.paidAt)} · {methodOptions.find(option => option.value === payment.method)?.label ?? factualLabel(payment.method, "Método não informado")}</p>) : <p>Pagamentos não informados neste período.</p>}
                </div>
              </details>}
              {renderChargeActions(charge)}
            </article>)}
          </div>
          <div className={tableListClass}>
          <AppDataTable label="Carteira de cobranças" className="min-w-[980px]">
            <thead>
              <tr>
                <th scope="col">Cliente / origem</th>
                <th scope="col">Status</th>
                <th scope="col">Vencimento / dias em atraso</th>
                <th scope="col">Valores</th>
                <th scope="col">Pagamentos registrados</th>
                <th scope="col">Ações</th>
              </tr>
            </thead>
            <tbody>
              {visibleCharges.map(charge => (
                <tr key={String(charge.id)}>
                  <td>
                    <strong>
                      {factualLabel(
                        charge.customer?.name,
                        "Cliente não informado"
                      )}
                    </strong>
                    <span className="block text-xs text-muted-foreground">
                      {premiumSkin ? chargeOrigin(charge).label : <>O.S.:{" "}{serviceOrderLabel(charge)}</>}
                    </span>
                  </td>
                  <td>
                    <AppStatusBadge
                      {...chargeBadge(charge)}
                    />
                  </td>
                  <td>
                    {date(charge.dueDate)}
                    <span className="block text-xs">
                      {typeof charge.daysOverdue === "number"
                        ? `${charge.daysOverdue} dia(s) de atraso`
                        : "Atraso não calculado"}
                    </span>
                  </td>
                  <td>
                    <span className="block">
                      Original: {money(charge.amountCents, charge.currency)}
                    </span>
                    <span className="block">
                      Pago: {money(charge.paidAmountCents, charge.currency)}
                    </span>
                    {Number(charge.refundedAmountCents ?? 0) > 0 ? (
                      <span className="block text-xs">Estornado: {money(charge.refundedAmountCents, charge.currency)} · Recebido líquido: {money(charge.netReceivedAmountCents, charge.currency)}</span>
                    ) : null}
                    <strong>Saldo: {money(charge.balanceCents, charge.currency)}</strong>
                  </td>
                  <td>
                    {Array.isArray(charge.payments) &&
                    charge.payments.length > 0 ? (
                      charge.payments.map((payment: any, index: number) => (
                        <span
                          className="block text-xs"
                          key={`${payment.paidAt ?? "payment"}-${index}`}
                        >
                          {money(payment.amountCents, charge.currency)} · {date(payment.paidAt)}{" "}
                          ·{" "}
                          {methodOptions.find(option => option.value === payment.method)?.label ?? factualLabel(payment.method, "Método não informado")}
                        </span>
                      ))
                    ) : (
                      <span>Não informado</span>
                    )}
                  </td>
                  <td>
                    {premiumSkin && <Button variant="outline" size="sm" className="mb-2" aria-haspopup="dialog" onClick={event => { detailOrigin.current = event.currentTarget; setDetailId(String(charge.id)); }}>Ver detalhes</Button>}
                    {renderChargeActions(charge)}
                  </td>
                </tr>
              ))}
            </tbody>
          </AppDataTable>
          </div>
          </>
        )}
        </>)}
      </AppSectionBlock>

      <ResponsiveDetails title="Pendências prioritárias" controls>
      <AppSectionBlock
        title="Cobranças que pedem atenção"
        compact
      >
        {queueQuery.isError ? (
          <AppAlert>
            <AppAlertDescription>
              Fila indisponível. Nenhuma recomendação local foi criada.{" "}
              <Button
                variant="outline"
                onClick={() => void queueQuery.refetch()}
              >
                Tentar novamente
              </Button>
            </AppAlertDescription>
          </AppAlert>
        ) : queueQuery.isLoading ? (
          <AppPageLoadingState title="Carregando cobranças que pedem atenção" />
        ) : queue.length === 0 ? (
          <AppEmptyState
            title={waitingCount ? `Nenhuma cobrança pede ação agora · ${waitingCount} aguardando o vencimento` : "Nenhuma cobrança pede atenção agora"}
            description="Quando uma cobrança vencer ou precisar de contato, ela aparece aqui com a ação sugerida."
          />
        ) : (
          <>
          {premiumSkin && waitingCount ? <p data-queue-waiting className="mb-2 text-sm text-[var(--text-secondary)]">Mais {waitingCount} {waitingCount === 1 ? "cobrança só aguarda" : "cobranças só aguardam"} o vencimento; {waitingCount === 1 ? "ela está" : "elas estão"} na carteira.</p> : null}
          <div className={cardListClass} aria-label={premiumSkin ? "Fila financeira em cartões" : "Fila financeira no celular"}>
            {queue.map(item => {
              const summary = item.financialOperationalSummary ?? {};
              return <article key={String(item.id)} className="module-list-item min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-3" aria-label={`Pendência de ${factualLabel(item.customer?.name, "cliente não informado")}`}>
                <h3 className="break-words font-semibold">{factualLabel(item.customer?.name, "Cliente não informado")}</h3>
                {premiumSkin ? (summary.priority === "HIGH" || summary.priority === "MEDIUM" ? <div className="flex flex-wrap gap-2"><AppStatusBadge label={`Prioridade ${priorityLabel(summary.priority).toLocaleLowerCase("pt-BR")}`} tone={summary.priority === "HIGH" ? "danger" : "warning"} /></div> : null) : <div className="flex flex-wrap gap-2"><AppStatusBadge label={priorityLabel(summary.priority)} /><AppStatusBadge label={riskLabel(summary.riskLevel)} /></div>}
                <p className="break-words text-sm text-[var(--text-secondary)]">{premiumSkin ? `${queueReason(item)} · ${actionLabel(summary.recommendedAction)}` : factualLabel(summary.priorityReason, "Motivo não informado")}</p>
                <dl className="grid grid-cols-2 gap-3 text-sm"><div className="min-w-0"><dt>Saldo</dt><dd className="break-words font-semibold">{money(item.balanceCents, item.currency)}</dd></div><div className="min-w-0"><dt>Vencimento</dt><dd>{date(item.dueDate)}</dd></div></dl>
                <div>{renderQueueAction(item)}</div>
              </article>;
            })}
          </div>
          <div className={tableListClass}>
          <AppDataTable label="Pendências financeiras" className="min-w-[900px]">
            <thead>
              <tr>
                <th scope="col">Cliente</th>
                <th scope="col">Saldo e vencimento</th>
                <th scope="col">Prioridade</th>
                <th scope="col">Risco</th>
                <th scope="col">Recomendação</th>
                <th scope="col">Ação</th>
              </tr>
            </thead>
            <tbody>
              {queue.map(item => {
                const summary = item.financialOperationalSummary ?? {};
                return (
                  <tr
                    key={String(item.id)}
                    data-operational-severity={officialSeverity(
                      summary.riskLevel
                    )}
                  >
                    <td>
                      <strong>
                        {factualLabel(
                          item.customer?.name,
                          "Cliente não informado"
                        )}
                      </strong>
                      <span className="block text-xs text-muted-foreground">
                        {premiumSkin ? queueReason(item) : factualLabel(
                          summary.priorityReason,
                          "Motivo não informado"
                        )}
                      </span>
                    </td>
                    <td>
                      {money(item.balanceCents, item.currency)}
                      <span className="block text-xs">
                        Vence {date(item.dueDate)}
                      </span>
                    </td>
                    <td>
                      <AppStatusBadge label={priorityLabel(summary.priority)} />
                    </td>
                    <td>
                      <AppStatusBadge label={riskLabel(summary.riskLevel)} />
                    </td>
                    <td>{actionLabel(summary.recommendedAction)}</td>
                    <td>
                      {renderQueueAction(item)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </AppDataTable>
          </div>
          </>
        )}
      </AppSectionBlock>

      </ResponsiveDetails>

      {premiumSkin && <>
        <DetailModal open={Boolean(chosenMetric)} onOpenChange={next => { if (!next) setMetricIndex(null); }} onCloseAutoFocus={event => restoreFocus(event, metricOrigin.current)} title={chosenMetric?.label ?? "Indicador financeiro"} description="Resumo da empresa" icon={chosenMetric?.icon}>
          {chosenMetric && <div className="space-y-3"><strong className="block break-words text-3xl font-bold tabular-nums">{metricValue(chosenMetric.metric)}</strong><p>{metricCount(chosenMetric.metric)}</p><p className="text-sm text-[var(--text-muted)]">Resumo oficial da organização, independente dos filtros da carteira. Avaliação: {date(stats?.evaluatedAt)}.</p>{Array.isArray(stats?.currencies) && stats.currencies.length > 1 && <p className="text-sm">Há moedas diferentes. Não é possível somá-las em um único valor.</p>}{statsQuery.isError && <Button variant="outline" onClick={() => void statsQuery.refetch()}>Tentar novamente</Button>}</div>}
        </DetailModal>
        <DetailModal open={Boolean(detailId && chargesAvailable)} onOpenChange={next => { if (!next) setDetailId(null); }} onCloseAutoFocus={event => restoreFocus(event, detailOrigin.current)} title="Detalhes da cobrança" description="Valores registrados, vencimento e pagamentos" icon={<Wallet />} size="lg">
          {detailCharge ? <div className="space-y-3"><h3 className="break-words font-semibold">{factualLabel(detailCharge.customer?.name, "Cliente não informado")}</h3><AppStatusBadge {...chargeBadge(detailCharge)} /><p className="break-words text-sm text-[var(--text-muted)]">{chargeOrigin(detailCharge).label} · Vence {date(detailCharge.dueDate)}</p><dl className="grid min-w-0 gap-3 sm:grid-cols-2 text-sm"><div><dt>Saldo</dt><dd className="break-words text-xl font-bold tabular-nums">{money(detailCharge.balanceCents, detailCharge.currency)}</dd></div><div><dt>Valor original</dt><dd className="break-words">{money(detailCharge.amountCents, detailCharge.currency)}</dd></div><div><dt>Pago</dt><dd className="break-words">{money(detailCharge.paidAmountCents, detailCharge.currency)}</dd></div><div><dt>Dias em atraso</dt><dd>{typeof detailCharge.daysOverdue === "number" ? `${detailCharge.daysOverdue} dia(s)` : "Atraso não calculado"}</dd></div></dl>{detailCharge.salesOrderId ? <OrderSettlementPanel orderId={String(detailCharge.salesOrderId)} currency={String(detailCharge.currency)} onChanged={() => void refresh()} /> : <>{Number(detailCharge.refundedAmountCents ?? 0) > 0 && <p className="break-words text-sm">Estornado: {money(detailCharge.refundedAmountCents, detailCharge.currency)} · Recebido líquido: {money(detailCharge.netReceivedAmountCents, detailCharge.currency)}</p>}<h3 className="font-semibold">Pagamentos registrados</h3>{Array.isArray(detailCharge.payments) && detailCharge.payments.length ? <ul className="space-y-2 text-sm">{detailCharge.payments.map((payment: any, index: number) => <li key={index} className="break-words rounded-lg border border-[var(--border-subtle)] p-2">{money(payment.amountCents, detailCharge.currency)} · {date(payment.paidAt)} · {methodOptions.find(option => option.value === payment.method)?.label ?? factualLabel(payment.method, "Método não informado")}</li>)}</ul> : <p className="text-sm text-[var(--text-muted)]">Pagamentos não informados neste período.</p>}</>}<p className="text-sm text-[var(--text-muted)]">Para registrar pagamento ou cancelar, use as ações da carteira.</p></div> : chargesQuery.isFetching ? <AppPageLoadingState title="Consultando cobrança" /> : <AppEmptyState title="Cobrança indisponível agora" description="Feche a janela e consulte novamente." />}
        </DetailModal>
      </>}
      {settlement.dialogs}

      {chargesAvailable ? <CreateChargeModal
          returnFocusRef={createTriggerRef}
          returnFocusFallback='[data-create-focus="charge"]'
        initialCustomerId={customerId}
        isOpen={openCreate}
        onClose={() => setOpenCreate(false)}
        onSuccess={() => {
          setOpenCreate(false);
          void refresh();
        }}
      /> : null}
    </AppPageShell>
  );
}
