import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { transientReadOptions } from "@/lib/read-query-retry";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, formatRecordedMoney, formatRecordedTotal, type Instant } from "@/lib/organization-locale";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import {
  createManualPaymentFlow,
  parseManualPaymentCents,
} from "@/lib/manual-payment-flow";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CreateChargeModal } from "@/components/CreateChargeModal";
import { FormModal } from "@/components/app-modal-system";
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
  AppFieldGroup,
  AppForm,
  AppFormActions,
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

type Charge = Record<string, any>;
type PaymentMethod = "PIX" | "CASH" | "CARD" | "TRANSFER" | "OTHER";

const methodOptions = [
  { value: "PIX", label: "PIX" },
  { value: "CARD", label: "Cartão" },
  { value: "TRANSFER", label: "Transferência" },
  { value: "CASH", label: "Dinheiro" },
  { value: "OTHER", label: "Outro" },
];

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
  const date = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback, { dateStyle: "short" });

  const [, navigate] = useLocation();
  const routeSearch = useSearch();
  const routeParams = new URLSearchParams(routeSearch);
  const focusedChargeId = routeParams.get("chargeId");
  const customerId = routeParams.get("customerId");
  const paymentRequested = routeParams.get("action") === "pay";
  const openedPaymentLink = useRef<string | null>(null);
  const focusedQuery = trpc.finance.charges.getById.useQuery(
    { id: focusedChargeId ?? "" },
    { enabled: Boolean(focusedChargeId), ...transientReadOptions }
  );
  const focusedCharge = normalizeObjectPayload<Charge>(focusedQuery.data);
  const paymentInputRef = useRef<HTMLInputElement>(null);
  const cancellationInputRef = useRef<HTMLInputElement>(null);
  const [openCreate, setOpenCreate] = useState(false);
  useCreateFromRoute("finance:update", setOpenCreate);
  const createTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [paying, setPaying] = useState<Charge | null>(null);
  const [canceling, setCanceling] = useState<Charge | null>(null);
  const [amountCents, setAmountCents] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("PIX");
  const [paymentFlow] = useState(() => createManualPaymentFlow());
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const cancellationSubmitting = useRef(false);
  const [cancellationReason, setCancellationReason] = useState("");
  const [cancellationError, setCancellationError] = useState<string | null>(
    null
  );

  const chargesQuery = trpc.finance.charges.list.useQuery(
    { page: 1, limit: 500 },
    { ...transientReadOptions }
  );
  const statsQuery = trpc.finance.charges.stats.useQuery({}, { ...transientReadOptions });
  const queueQuery = trpc.finance.operationalQueue.useQuery(
    { limit: 50 },
    { ...transientReadOptions }
  );
  const pay = trpc.finance.charges.pay.useMutation();
  const cancel = trpc.finance.charges.cancel.useMutation();
  const paymentDiscard = useFormDiscardGuard({
    open: Boolean(paying),
    dirty: Boolean(paying) && (
      amountCents !== (typeof paying?.balanceCents === "number" ? String(paying.balanceCents) : "") ||
      method !== "PIX"
    ),
    blocked: paymentSubmitting || paymentFlow.pending,
    guardNavigation: true,
    onDiscard: () => setPaying(null),
  });
  const cancellationDiscard = useFormDiscardGuard({
    open: Boolean(canceling),
    dirty: cancellationReason.length > 0,
    blocked: cancel.isPending || cancellationSubmitting.current,
    guardNavigation: true,
    onDiscard: () => setCanceling(null),
  });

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
      chargesQuery.refetch(),
      ...(focusedChargeId ? [focusedQuery.refetch()] : []),
      statsQuery.refetch(),
      queueQuery.refetch(),
    ]);
    return results.every(
      result => result.status === "fulfilled" && !result.value.isError
    );
  };

  const openPayment = (charge: Charge) => {
    if (paymentFlow.pending) return;
    setPaymentError(null);
    setAmountCents(
      typeof charge.balanceCents === "number" ? String(charge.balanceCents) : ""
    );
    setMethod("PIX");
    setPaying(charge);
  };

  useEffect(() => {
    if (!focusedChargeId || !paymentRequested) {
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
    if (["PENDING", "OVERDUE"].includes(String(focusedCharge.status))) {
      openPayment(focusedCharge);
    } else {
      toast.message(
        "Esta cobrança não está disponível para registrar pagamento."
      );
    }
  }, [
    focusedChargeId,
    paymentRequested,
    focusedCharge,
    focusedQuery.isFetching,
    focusedQuery.isError,
  ]);

  const submitPayment = async () => {
    if (!paying || paymentFlow.pending) return;
    const exactAmount = parseManualPaymentCents(amountCents);
    if (exactAmount === null) {
      setPaymentError("Informe um valor inteiro maior que zero, em centavos.");
      return;
    }
    setPaymentError(null);
    setPaymentSubmitting(true);
    try {
      const outcome = await paymentFlow.run(
        { chargeId: String(paying.id), amountCents: exactAmount, method },
        {
          send: payload => pay.mutateAsync(payload),
          onConfirmed: result => {
            setPaying(null);
            toast.success(
              result.idempotent
                ? "Este pagamento já estava registrado."
                : "Pagamento confirmado pelo serviço financeiro."
            );
          },
          refresh,
        }
      );
      if (outcome.status === "failed") {
        const error = outcome.error as {
          message?: string;
          data?: { code?: string };
        } | null;
        const rejected = [
          "BAD_REQUEST",
          "CONFLICT",
          "FORBIDDEN",
          "UNAUTHORIZED",
          "NOT_FOUND",
          "TOO_MANY_REQUESTS",
        ].includes(error?.data?.code ?? "");
        setPaymentError(
          rejected && error?.message
            ? error.message
            : "Não foi possível confirmar o resultado do pagamento. Mantenha os dados e tente novamente."
        );
      } else if (outcome.status === "confirmed" && !outcome.refreshed) {
        toast.warning(
          "Pagamento confirmado. Não foi possível atualizar todos os dados da tela; use Atualizar para consultar novamente."
        );
      }
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const submitCancellation = async () => {
    if (!canceling || cancellationSubmitting.current) return;
    const reason = cancellationReason.trim();
    if (reason.length < 3) {
      setCancellationError("Informe um motivo com pelo menos 3 caracteres.");
      return;
    }
    setCancellationError(null);
    cancellationSubmitting.current = true;
    try {
      await cancel.mutateAsync({
        chargeId: String(canceling.id),
        cancellationReason: reason,
        expectedUpdatedAt: canceling.updatedAt,
      });
      setCanceling(null);
      toast.success("Cobrança cancelada pelo serviço financeiro.");
      if (!(await refresh()))
        toast.warning(
          "Cobrança cancelada. Use Atualizar para consultar os dados mais recentes."
        );
    } catch (error: any) {
      setCancellationError(
        error?.message ?? "Não foi possível cancelar a cobrança."
      );
    } finally {
      cancellationSubmitting.current = false;
    }
  };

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
                      ) : summary.recommendedActionTarget === "CHARGE" ? (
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
                            onClick={() => {
                              setCancellationError(null);
                              setCancellationReason("");
                              setCanceling(charge);
                            }}
                          >
                            Cancelar
                          </Button>
                        </>
                      ) : (
                        <span>Sem ação disponível</span>
                      )}
                    </div>
  );

  if ((chargesQuery.isLoading || (chargesQuery.isFetching && charges.length === 0)) && !focusedChargeId)
    return (
      <AppPageShell>
        <AppPageLoadingState title="Carregando carteira oficial" />
      </AppPageShell>
    );
  if (chargesQuery.isError && !chargesQuery.isFetching && charges.length === 0 && !focusedChargeId) {
    return (
      <AppPageShell>
        <AppPageErrorState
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
        context={chargesQuery.isSuccess ? `${charges.length} ${charges.length === 1 ? "cobrança carregada" : "cobranças carregadas"}` : undefined}
        primaryAction={<Button className="min-h-11" data-create-focus="charge" onClick={event => { createTriggerRef.current = event.currentTarget; setOpenCreate(true); }}>Nova cobrança</Button>}
        onRefresh={() => void refresh()}
      />
      <div className="hidden md:block">
      <AppOperationalHeader
        title="Financeiro operacional"
        description="Acompanhe cobranças, recebimentos e pendências."
        primaryAction={
          <Button data-create-focus="charge" onClick={event => { createTriggerRef.current = event.currentTarget; setOpenCreate(true); }}>Nova cobrança</Button>
        }
        secondaryActions={
          <Button variant="outline" onClick={() => void refresh()}>
            Atualizar
          </Button>
        }
        contextChips={
          <>
            <AppStatusBadge
              label={`${charges.length} cobrança(s) no recorte`}
            />
            <AppStatusBadge label={`Avaliação: ${date(stats?.evaluatedAt)}`} />
          </>
        }
      />
      </div>

      {focusedChargeId ? (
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
          <div className="finance-summary-grid grid grid-cols-1 gap-2 min-[480px]:grid-cols-3">
            {[
              ["Recebido", stats?.paid],
              ["A receber", stats?.pending],
              ["Vencido", stats?.overdue],
            ].map(([title, metric]) => (
              <AppInfoCard key={String(title)} className="min-w-0">
                <p className="text-sm text-muted-foreground">{String(title)}</p>
                <strong className="block break-words text-base font-semibold tabular-nums sm:text-lg">{formatRecordedTotal((metric as any)?.amountCents, stats?.currencies, currency)}</strong>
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
        {chargesQuery.isError ? (
          <AppPageErrorState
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
          <div className="space-y-3 md:hidden" aria-label="Cobranças no celular">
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
          <div className="hidden md:block">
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
          <div className="space-y-3 md:hidden" aria-label="Fila financeira no celular">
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
          <div className="hidden md:block">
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

      {paymentDiscard.confirmation}
      {cancellationDiscard.confirmation}
      <FormModal
        open={Boolean(paying)}
        onOpenChange={open => {
          if (!open && !paymentFlow.pending) paymentDiscard.requestClose();
        }}
        title="Registrar pagamento manual"
        description={`Cobrança de ${factualLabel(paying?.customer?.name, "cliente não informado")}. Saldo oficial: ${money(paying?.balanceCents, paying?.currency)}`}
        closeBlocked={paymentSubmitting}
        initialFocusRef={paymentInputRef}
        footer={
          <AppFormActions>
            <Button
              type="button"
              variant="outline"
              disabled={paymentSubmitting}
              onClick={paymentDiscard.requestClose}
            >
              Voltar
            </Button>
            <Button
              type="submit"
              form="manual-payment-form"
              disabled={paymentSubmitting}
            >
              {paymentSubmitting ? "Confirmando…" : "Confirmar pagamento"}
            </Button>
          </AppFormActions>
        }
      >
        <AppForm
          id="manual-payment-form"
          onSubmit={event => {
            event.preventDefault();
            void submitPayment();
          }}
        >
          {paymentError ? (
            <AppAlert>
              <AppAlertDescription id="payment-error">
                {paymentError}
              </AppAlertDescription>
            </AppAlert>
          ) : null}
          <AppFieldGroup>
            <AppField
              label="Valor exato em centavos"
              htmlFor="payment-amount"
              hint="O valor é validado novamente pelo serviço financeiro."
            >
              <AppInput
                ref={paymentInputRef}
                id="payment-amount"
                inputMode="numeric"
                value={amountCents}
                disabled={paymentSubmitting}
                onChange={event => setAmountCents(event.target.value)}
                aria-invalid={Boolean(paymentError)}
                aria-describedby={paymentError ? "payment-error" : undefined}
              />
            </AppField>
            <AppField label="Método" htmlFor="payment-method">
              <AppSelect
                id="payment-method"
                ariaLabel="Método do pagamento"
                value={method}
                onValueChange={value => {
                  if (!paymentFlow.pending) setMethod(value as PaymentMethod);
                }}
                options={methodOptions}
              />
            </AppField>
          </AppFieldGroup>
        </AppForm>
      </FormModal>

      <FormModal
        open={Boolean(canceling)}
        onOpenChange={open => {
          if (!open && !cancellationSubmitting.current) cancellationDiscard.requestClose();
        }}
        title="Cancelar cobrança"
        description="Confirme a alteração de estado informando o motivo auditável."
        closeBlocked={cancel.isPending}
        initialFocusRef={cancellationInputRef}
        footer={
          <AppFormActions>
            <Button
              type="button"
              variant="outline"
              disabled={cancel.isPending}
              onClick={cancellationDiscard.requestClose}
            >
              Voltar
            </Button>
            <Button
              type="submit"
              form="cancel-charge-form"
              disabled={cancel.isPending}
            >
              {cancel.isPending ? "Cancelando…" : "Cancelar cobrança"}
            </Button>
          </AppFormActions>
        }
      >
        <AppForm
          id="cancel-charge-form"
          onSubmit={event => {
            event.preventDefault();
            void submitCancellation();
          }}
        >
          {cancellationError ? (
            <AppAlert>
              <AppAlertDescription id="cancellation-error">
                {cancellationError}
              </AppAlertDescription>
            </AppAlert>
          ) : null}
          <AppField
            label="Motivo do cancelamento"
            htmlFor="cancellation-reason"
            hint="O motivo será registrado na operação."
          >
            <AppInput
              ref={cancellationInputRef}
              id="cancellation-reason"
              value={cancellationReason}
              disabled={cancel.isPending}
              maxLength={1000}
              onChange={event => setCancellationReason(event.target.value)}
              aria-invalid={Boolean(cancellationError)}
              aria-describedby={
                cancellationError ? "cancellation-error" : undefined
              }
            />
          </AppField>
        </AppForm>
      </FormModal>

      <CreateChargeModal
          returnFocusRef={createTriggerRef}
          returnFocusFallback='[data-create-focus="charge"]'
        initialCustomerId={customerId}
        isOpen={openCreate}
        onClose={() => setOpenCreate(false)}
        onSuccess={() => {
          setOpenCreate(false);
          void refresh();
        }}
      />
    </AppPageShell>
  );
}
