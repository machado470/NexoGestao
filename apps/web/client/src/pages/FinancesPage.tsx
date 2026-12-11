import { transientReadOptions } from "@/lib/read-query-retry";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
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
import { ReceivedByOriginSection } from "./ReceivedByOriginSection";

type Charge = Record<string, any> & { id: string | number };
/** Rótulos dos métodos: os mesmos do diálogo de recebimento compartilhado com a tela de OS. */
const methodOptions = SETTLEMENT_METHOD_OPTIONS;

function money(value: unknown, currency?: unknown) {
  return formatRecordedMoney(value, currency, "Moeda ou valor indisponível");
}

function factualLabel(value: unknown, fallback: string) {
  const text = String(value ?? "").trim();
  return text || fallback;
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
  return labels[action] ?? (action || "Sem recomendação oficial");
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
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");

  const chargesQuery = trpc.finance.charges.list.useQuery(
    { page: 1, limit: 500 },
    { ...transientReadOptions, enabled: chargesAvailable }
  );
  const statsQuery = trpc.finance.charges.stats.useQuery({}, { ...transientReadOptions });
  const queueQuery = trpc.finance.operationalQueue.useQuery(
    { limit: 50 },
    { ...transientReadOptions }
  );
  const charges = normalizeArrayPayload<Charge>(chargesQuery.data);
  const queue = normalizeArrayPayload<Charge>(queueQuery.data);
  const stats = statsQuery.data as any;

  const visibleCharges = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return charges.filter(charge => {
      if (customerId && String(charge.customerId) !== customerId) return false;
      if (status !== "all" && String(charge.status) !== status) return false;
      if (!term) return true;
      return [charge.customer?.name, charge.serviceOrder?.title, charge.serviceOrderId, charge.serviceOrder?.id]
        .some(value => String(value ?? "").toLocaleLowerCase("pt-BR").includes(term));
    });
  }, [charges, search, status, customerId]);

  const refresh = async () => {
    const results = await Promise.allSettled([
      ...(chargesAvailable ? [chargesQuery.refetch()] : []),
      ...(focusedChargeIdAvailable ? [focusedQuery.refetch()] : []),
      statsQuery.refetch(),
      queueQuery.refetch(),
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
                        <span>Sem destino oficial</span>
                      )}
    </>);
  };
  const renderChargeActions = (charge: Charge) => (
<div className="flex flex-wrap gap-2">
                      {["PENDING", "OVERDUE"].includes(
                        String(charge.status)
                      ) ? (
                        <>
                          <Button size="sm" onClick={() => openPayment(charge)}>
                            Registrar pagamento
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => settlement.openCancellation(charge)}
                          >
                            Cancelar
                          </Button>
                        </>
                      ) : (
                        <span>Sem ação disponível</span>
                      )}
                    </div>
  );

  if (chargesAvailable && (chargesQuery.isLoading || (chargesQuery.isFetching && charges.length === 0)) && !focusedChargeId)
    return (
      <AppPageShell>
        <AppPageLoadingState title="Carregando carteira oficial" />
      </AppPageShell>
    );
  if (chargesAvailable && chargesQuery.isError && !chargesQuery.isFetching && charges.length === 0 && !focusedChargeId) {
    return (
      <AppPageShell>
        <AppPageErrorState error={chargesQuery.error}
          description="A carteira financeira está indisponível. Sua sessão continua válida."
          actionLabel="Tentar novamente"
          onAction={() => void refresh()}
        />
      </AppPageShell>
    );
  }

  return (
    <AppPageShell className="operational-mobile-page mobile-module-page min-w-0 gap-4" data-testid="finances-authoritative-page">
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
                label={`${charges.length} cobrança(s) no recorte`}
              />
            ) : null}
            <AppStatusBadge label={`Avaliação: ${date(stats?.evaluatedAt)}`} />
          </>
        }
      />
      </div>

      {focusedChargeIdAvailable ? (
        <AppSectionBlock
          title="Cobrança selecionada"
          subtitle="Registro oficial indicado pelo link de origem."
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
                · {statusLabel(focusedCharge.status)}
              </p>
              <p>Saldo oficial: {money(focusedCharge.balanceCents, focusedCharge.currency)}</p>
              {["PENDING", "OVERDUE"].includes(String(focusedCharge.status)) ? (
                <Button onClick={() => openPayment(focusedCharge)}>
                  Registrar pagamento
                </Button>
              ) : null}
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
              <ReceivedByOriginSection money={cents => new Intl.NumberFormat("pt-BR", { style: "currency", currency: currency || "BRL" }).format(cents / 100)} />
      </AppSectionBlock>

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
        <AppFiltersBar className="module-filters mb-3 grid gap-2 sm:grid-cols-2">
          <AppField label="Buscar cliente ou O.S." htmlFor="finance-search">
            <AppInput
              id="finance-search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Nome, título ou ID da O.S."
            />
          </AppField>
          <AppField label="Status da cobrança" htmlFor="finance-status">
            <AppSelect
              id="finance-status"
              ariaLabel="Filtrar por status oficial"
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
          <div className="mb-3 hidden min-w-0 flex-wrap items-center justify-between gap-2 md:flex">
            <p className="text-sm text-[var(--text-secondary)]">{visibleCharges.length} de {charges.length} cobranças carregadas</p>
            {search || status !== "all" ? <Button size="sm" variant="ghost" onClick={() => { setSearch(""); setStatus("all"); }}>Limpar filtros</Button> : null}
          </div>
        ) : null}
        {chargesQuery.isError ? (
          <AppPageErrorState error={chargesQuery.error}
            title="Carteira indisponível"
            description="A cobrança selecionada permanece disponível independentemente da carteira."
            actionLabel="Tentar novamente"
            onAction={() => void chargesQuery.refetch()}
          />
        ) : chargesQuery.isLoading ? (
          <AppPageLoadingState title="Carregando carteira oficial" />
        ) : visibleCharges.length === 0 ? (
          <AppEmptyState
            title="Nenhuma cobrança encontrada"
            description="A carteira oficial não contém itens para os filtros selecionados."
          />
        ) : (
          <>
          <div className={cardListClass} aria-label={premiumSkin ? "Cobranças em cartões" : "Cobranças no celular"}>
            {visibleCharges.map(charge => <article key={String(charge.id)} aria-label={`Cobrança de ${factualLabel(charge.customer?.name, "cliente não informado")}`} className="module-list-item min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-3">
              <h3 className="break-words font-semibold">{factualLabel(charge.customer?.name, "Cliente não informado")}</h3>
              <AppStatusBadge label={statusLabel(charge.status)} tone={statusTone(charge.status)} />
              <p className="break-words text-xs text-[var(--text-muted)]">O.S.: {serviceOrderLabel(charge)} · Vence {date(charge.dueDate)}</p>
              <dl className="space-y-2 text-sm"><div className="min-w-0"><dt className="text-xs text-[var(--text-muted)]">Saldo da cobrança</dt><dd className="mt-1 break-words text-2xl font-semibold tabular-nums">{money(charge.balanceCents, charge.currency)}</dd></div><div className="flex min-w-0 flex-wrap gap-x-2 text-xs text-[var(--text-muted)]"><dt>Valor original</dt><dd className="break-words">{money(charge.amountCents, charge.currency)}</dd></div></dl>
              <details className="rounded-lg border border-[var(--border-subtle)] p-2"><summary className="min-h-11 cursor-pointer py-2 text-sm">Pagamentos e detalhes</summary>
                <div className="space-y-2 text-sm"><p>Pago: {money(charge.paidAmountCents, charge.currency)}</p>
                {Number(charge.refundedAmountCents ?? 0) > 0 ? <p>Estornado: {money(charge.refundedAmountCents, charge.currency)} · Recebido líquido: {money(charge.netReceivedAmountCents, charge.currency)}</p> : null}
                <p>{typeof charge.daysOverdue === "number" ? `${charge.daysOverdue} dia(s) de atraso` : "Atraso não calculado"}</p>
                {Array.isArray(charge.payments) && charge.payments.length ? charge.payments.map((payment: any, index: number) => <p key={index}>{money(payment.amountCents, charge.currency)} · {date(payment.paidAt)} · {methodOptions.find(option => option.value === payment.method)?.label ?? factualLabel(payment.method, "Método não informado")}</p>) : <p>Pagamentos não informados neste recorte.</p>}
                </div>
              </details>
              {renderChargeActions(charge)}
            </article>)}
          </div>
          <div className={tableListClass}>
          <AppDataTable label="Carteira de cobranças" className="min-w-[980px]">
            <thead>
              <tr>
                <th scope="col">Cliente / origem</th>
                <th scope="col">Status</th>
                <th scope="col">Vencimento / atraso oficial</th>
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
                      O.S.:{" "}
                      {serviceOrderLabel(charge)}
                    </span>
                  </td>
                  <td>
                    <AppStatusBadge
                      label={statusLabel(charge.status)}
                      tone={statusTone(charge.status)}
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
                      <span>Não informado pelo contrato</span>
                    )}
                  </td>
                  <td>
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
        title="Fila operacional oficial"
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
          <AppPageLoadingState title="Carregando fila oficial" />
        ) : queue.length === 0 ? (
          <AppEmptyState
            title="Fila sem itens"
            description="O serviço financeiro não retornou recomendações operacionais para este recorte."
          />
        ) : (
          <>
          <div className={cardListClass} aria-label={premiumSkin ? "Fila financeira em cartões" : "Fila financeira no celular"}>
            {queue.map(item => {
              const summary = item.financialOperationalSummary ?? {};
              return <article key={String(item.id)} className="module-list-item min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-3" aria-label={`Pendência de ${factualLabel(item.customer?.name, "cliente não informado")}`}>
                <h3 className="break-words font-semibold">{factualLabel(item.customer?.name, "Cliente não informado")}</h3>
                <div className="flex flex-wrap gap-2"><AppStatusBadge label={priorityLabel(summary.priority)} /><AppStatusBadge label={riskLabel(summary.riskLevel)} /></div>
                <p className="break-words text-sm text-[var(--text-secondary)]">{factualLabel(summary.priorityReason, "Motivo não informado")}</p>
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
                <th scope="col">Recomendação oficial</th>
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
                        {factualLabel(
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
