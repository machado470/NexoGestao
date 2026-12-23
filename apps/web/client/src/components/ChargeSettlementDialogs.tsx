/**
 * Recebimento e cancelamento de cobrança fora da tela Finanças (FI-1, decisão 5.4).
 *
 * Pré-requisito do MOD-06b: com a FI-1, o ciclo da cobrança pertence a Gestão de serviços, mas
 * registrar o recebimento e cancelar só existiam em Finanças (módulo Financeiro). Este componente
 * leva as duas ações à tela de OS reaproveitando EXATAMENTE os mesmos contratos:
 *
 * - BFF existente: `finance.charges.pay` e `finance.charges.cancel` (sem rota nova na API ou no BFF);
 * - pagamento manual pelo fluxo oficial `createManualPaymentFlow`: valor exato em centavos, chave de
 *   idempotência reaproveitada nas tentativas não confirmadas, e o formulário só fecha depois da
 *   confirmação do serviço financeiro (uma falha preserva os dados digitados);
 * - cancelamento com motivo auditável (3–1000 caracteres) e `expectedUpdatedAt` (concorrência otimista);
 * - papéis: quem chama decide exibir (ADMIN/MANAGER = `finance:update`, como as rotas da API).
 */
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormModal } from "@/components/app-modal-system";
import {
  AppAlert,
  AppAlertDescription,
  AppField,
  AppFieldGroup,
  AppForm,
  AppFormActions,
  AppInput,
  AppSelect,
} from "@/components/app-system";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { createManualPaymentFlow, parseManualPaymentCents } from "@/lib/manual-payment-flow";
import { parseMoneyInputToCents } from "@/lib/money-input";
import { formatRecordedMoney } from "@/lib/organization-locale";
import { trpc } from "@/lib/trpc";

export type SettlementCharge = {
  id: string | number;
  status?: unknown;
  balanceCents?: unknown;
  currency?: unknown;
  updatedAt?: unknown;
  customer?: { name?: unknown } | null;
};

/** 12345 → "123,45", o formato que o campo aceita de volta sem perda. */
export function centsToMoneyInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

type PaymentMethod = "PIX" | "CASH" | "CARD" | "TRANSFER" | "OTHER";

export const SETTLEMENT_METHOD_OPTIONS = [
  { value: "PIX", label: "PIX" },
  { value: "CARD", label: "Cartão" },
  { value: "TRANSFER", label: "Transferência" },
  { value: "CASH", label: "Dinheiro" },
  { value: "OTHER", label: "Outro" },
];

/** Só cobrança em aberto (pendente ou vencida) aceita recebimento ou cancelamento. */
export function isChargeSettleable(charge: SettlementCharge | null | undefined): boolean {
  return Boolean(charge?.id) && ["PENDING", "OVERDUE"].includes(String(charge?.status ?? "").toUpperCase());
}

const REJECTED_CODES = ["BAD_REQUEST", "CONFLICT", "FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND", "TOO_MANY_REQUESTS"];

function money(value: unknown, currency?: unknown) {
  return formatRecordedMoney(value, currency, "Moeda ou valor indisponível");
}

/** Mensagem de falha do pagamento: a do serviço quando ele recusou; senão, orientação para tentar de novo com os mesmos dados. */
/**
 * Escolhe a cobrança da OS selecionada para os diálogos.
 *
 * A consulta dedicada (`finance.charges.list` com `serviceOrderId`) tem
 * prioridade: a lista global da página traz só as 500 cobranças mais recentes
 * e pode não conter a de uma OS antiga. Entre as cobranças da OS, vale a mais
 * recente (`updatedAt`, ou `createdAt`), a mesma regra do mapa da página.
 * Sem resposta da consulta dedicada, usa a da lista global.
 */
export function pickServiceOrderCharge<T extends { serviceOrderId?: string | null; updatedAt?: string | Date | null; createdAt?: string | Date | null }>(
  serviceOrderId: string,
  dedicated: readonly T[] | null | undefined,
  fallback: T | null | undefined
): T | null {
  if (!dedicated) return fallback ?? null;
  let best: T | null = null;
  let bestTime = -Infinity;
  for (const item of dedicated) {
    if (String(item?.serviceOrderId ?? "") !== serviceOrderId) continue;
    const raw = item.updatedAt ?? item.createdAt;
    const time = raw ? new Date(raw).getTime() : 0;
    const safe = Number.isFinite(time) ? time : 0;
    if (!best || safe >= bestTime) {
      best = item;
      bestTime = safe;
    }
  }
  return best ?? fallback ?? null;
}

export function paymentFailureMessage(error: unknown): string {
  const typed = error as { message?: string; data?: { code?: string } } | null;
  const rejected = REJECTED_CODES.includes(typed?.data?.code ?? "");
  return rejected && typed?.message
    ? typed.message
    : "Não foi possível confirmar o resultado do pagamento. Mantenha os dados e tente novamente.";
}

type PayFn = (payload: { chargeId: string; amountCents: number; method: PaymentMethod; idempotencyKey: string }) => Promise<{
  ok: true;
  paymentId: string;
  idempotent: boolean;
}>;

/**
 * Envio do pagamento manual pelo fluxo oficial. `invalid`: valor não é um inteiro positivo em centavos
 * (nada é enviado). `failed`: o formulário continua aberto com a mensagem. `confirmed`: `onConfirmed`
 * já foi chamado (fecha o formulário) e `refreshed` diz se a tela foi atualizada.
 */
export async function submitSettlementPayment(input: {
  charge: SettlementCharge;
  amountInput: string;
  method: PaymentMethod;
  flow: ReturnType<typeof createManualPaymentFlow>;
  pay: PayFn;
  refresh: () => Promise<boolean>;
  onConfirmed: (result: { idempotent: boolean }) => void;
}): Promise<{ status: "invalid" | "failed" | "busy"; message?: string } | { status: "confirmed"; refreshed: boolean }> {
  const exactAmount = parseManualPaymentCents(input.amountInput);
  if (exactAmount === null) return { status: "invalid", message: "Informe um valor maior que zero, como 150,00." };
  // F2 · Lote 7.1: o pagamento pode ser parte do saldo, nunca mais que ele (a API confere de novo).
  if (typeof input.charge.balanceCents === "number" && exactAmount > input.charge.balanceCents)
    return { status: "invalid", message: "O valor não pode ser maior que o saldo da cobrança." };
  const outcome = await input.flow.run(
    { chargeId: String(input.charge.id), amountCents: exactAmount, method: input.method },
    { send: payload => input.pay(payload), onConfirmed: input.onConfirmed, refresh: input.refresh }
  );
  if (outcome.status === "failed") return { status: "failed", message: paymentFailureMessage(outcome.error) };
  if (outcome.status === "busy") return { status: "busy" };
  return { status: "confirmed", refreshed: outcome.refreshed };
}

type CancelFn = (payload: { chargeId: string; cancellationReason: string; expectedUpdatedAt?: string }) => Promise<unknown>;

/** Cancelamento com motivo auditável (3+ caracteres, sem espaços nas pontas) e a versão lida da cobrança. */
export async function submitSettlementCancellation(input: {
  charge: SettlementCharge;
  reasonInput: string;
  cancel: CancelFn;
  refresh: () => Promise<boolean>;
}): Promise<{ status: "invalid" | "failed"; message: string } | { status: "done"; refreshed: boolean }> {
  const reason = input.reasonInput.trim();
  if (reason.length < 3) return { status: "invalid", message: "Informe um motivo com pelo menos 3 caracteres." };
  try {
    await input.cancel({
      chargeId: String(input.charge.id),
      cancellationReason: reason,
      expectedUpdatedAt: typeof input.charge.updatedAt === "string" ? input.charge.updatedAt : undefined,
    });
  } catch (error: any) {
    return { status: "failed", message: error?.message ?? "Não foi possível cancelar a cobrança." };
  }
  return { status: "done", refreshed: await input.refresh() };
}

/**
 * Estado e diálogos de recebimento/cancelamento. `refresh` recarrega os dados da tela que chamou
 * e devolve `true` quando tudo foi atualizado.
 */
export function useChargeSettlement({ refresh }: { refresh: () => Promise<boolean> }): {
  openPayment: (charge: SettlementCharge) => void;
  openCancellation: (charge: SettlementCharge) => void;
  busy: boolean;
  dialogs: ReactNode;
} {
  const pay = trpc.finance.charges.pay.useMutation();
  const cancel = trpc.finance.charges.cancel.useMutation();
  const paymentInputRef = useRef<HTMLInputElement>(null);
  const cancellationInputRef = useRef<HTMLInputElement>(null);
  const [paymentFlow] = useState(() => createManualPaymentFlow());
  const [paying, setPaying] = useState<SettlementCharge | null>(null);
  const [canceling, setCanceling] = useState<SettlementCharge | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("PIX");
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const cancellationSubmitting = useRef(false);
  const [cancellationReason, setCancellationReason] = useState("");
  const [cancellationError, setCancellationError] = useState<string | null>(null);

  const initialAmount = (charge: SettlementCharge | null) =>
    typeof charge?.balanceCents === "number" ? centsToMoneyInput(charge.balanceCents) : "";

  const paymentDiscard = useFormDiscardGuard({
    open: Boolean(paying),
    dirty: Boolean(paying) && (amount !== initialAmount(paying) || method !== "PIX"),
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

  const openPayment = (charge: SettlementCharge) => {
    if (paymentFlow.pending) return;
    if (!isChargeSettleable(charge)) {
      toast.message("Esta cobrança não está disponível para registrar pagamento.");
      return;
    }
    setPaymentError(null);
    setAmount(initialAmount(charge));
    setMethod("PIX");
    setPaying(charge);
  };

  const openCancellation = (charge: SettlementCharge) => {
    if (!isChargeSettleable(charge)) {
      toast.message("Esta cobrança não está disponível para cancelamento.");
      return;
    }
    setCancellationError(null);
    setCancellationReason("");
    setCanceling(charge);
  };

  const submitPayment = async () => {
    if (!paying || paymentFlow.pending) return;
    setPaymentError(null);
    setPaymentSubmitting(true);
    try {
      const outcome = await submitSettlementPayment({
        charge: paying,
        // O campo é em reais; o contrato do pagamento continua em centavos exatos.
        amountInput: String(parseMoneyInputToCents(amount) ?? ""),
        method,
        flow: paymentFlow,
        pay: payload => pay.mutateAsync(payload),
        refresh,
        onConfirmed: result => {
          setPaying(null);
          toast.success(result.idempotent ? "Este pagamento já estava registrado." : "Pagamento confirmado pelo serviço financeiro.");
        },
      });
      if (outcome.status === "invalid" || outcome.status === "failed") setPaymentError(outcome.message ?? null);
      else if (outcome.status === "confirmed" && !outcome.refreshed)
        toast.warning("Pagamento confirmado. Não foi possível atualizar todos os dados da tela; use Atualizar para consultar novamente.");
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const submitCancellation = async () => {
    if (!canceling || cancellationSubmitting.current) return;
    setCancellationError(null);
    cancellationSubmitting.current = true;
    try {
      const outcome = await submitSettlementCancellation({
        charge: canceling,
        reasonInput: cancellationReason,
        cancel: payload => cancel.mutateAsync(payload),
        refresh,
      });
      if (outcome.status !== "done") {
        setCancellationError(outcome.message);
        return;
      }
      setCanceling(null);
      toast.success("Cobrança cancelada pelo serviço financeiro.");
      if (!outcome.refreshed) toast.warning("Cobrança cancelada. Use Atualizar para consultar os dados mais recentes.");
    } finally {
      cancellationSubmitting.current = false;
    }
  };

  const customerName = (charge: SettlementCharge | null) => {
    const name = charge?.customer?.name;
    return typeof name === "string" && name.trim() ? name : "cliente não informado";
  };

  const dialogs = (
    <>
      {paymentDiscard.confirmation}
      {cancellationDiscard.confirmation}
      <FormModal
        open={Boolean(paying)}
        onOpenChange={open => {
          if (!open && !paymentFlow.pending) paymentDiscard.requestClose();
        }}
        title="Registrar pagamento manual"
        description={`Cobrança de ${customerName(paying)}. Saldo: ${money(paying?.balanceCents, paying?.currency)}`}
        closeBlocked={paymentSubmitting}
        initialFocusRef={paymentInputRef}
        footer={
          <AppFormActions>
            <Button type="button" variant="outline" disabled={paymentSubmitting} onClick={paymentDiscard.requestClose}>
              Voltar
            </Button>
            <Button type="submit" form="settlement-payment-form" disabled={paymentSubmitting}>
              {paymentSubmitting ? "Confirmando…" : "Confirmar pagamento"}
            </Button>
          </AppFormActions>
        }
      >
        <AppForm
          id="settlement-payment-form"
          onSubmit={event => {
            event.preventDefault();
            void submitPayment();
          }}
        >
          {paymentError ? (
            <AppAlert>
              <AppAlertDescription id="settlement-payment-error">{paymentError}</AppAlertDescription>
            </AppAlert>
          ) : null}
          <AppFieldGroup>
            <AppField
              label="Valor pago"
              htmlFor="settlement-payment-amount"
              hint="Pode ser o saldo inteiro ou uma parte dele, como 150,00. O que faltar continua em aberto."
            >
              <AppInput
                ref={paymentInputRef}
                id="settlement-payment-amount"
                inputMode="decimal"
                value={amount}
                disabled={paymentSubmitting}
                onChange={event => setAmount(event.target.value)}
                aria-invalid={Boolean(paymentError)}
                aria-describedby={paymentError ? "settlement-payment-error" : undefined}
              />
            </AppField>
            <AppField label="Método" htmlFor="settlement-payment-method">
              <AppSelect
                id="settlement-payment-method"
                ariaLabel="Método do pagamento"
                value={method}
                onValueChange={value => {
                  if (!paymentFlow.pending) setMethod(value as PaymentMethod);
                }}
                options={SETTLEMENT_METHOD_OPTIONS}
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
            <Button type="button" variant="outline" disabled={cancel.isPending} onClick={cancellationDiscard.requestClose}>
              Voltar
            </Button>
            <Button type="submit" form="settlement-cancel-form" disabled={cancel.isPending}>
              {cancel.isPending ? "Cancelando…" : "Cancelar cobrança"}
            </Button>
          </AppFormActions>
        }
      >
        <AppForm
          id="settlement-cancel-form"
          onSubmit={event => {
            event.preventDefault();
            void submitCancellation();
          }}
        >
          {cancellationError ? (
            <AppAlert>
              <AppAlertDescription id="settlement-cancellation-error">{cancellationError}</AppAlertDescription>
            </AppAlert>
          ) : null}
          <AppField label="Motivo do cancelamento" htmlFor="settlement-cancellation-reason" hint="O motivo será registrado na operação.">
            <AppInput
              ref={cancellationInputRef}
              id="settlement-cancellation-reason"
              value={cancellationReason}
              disabled={cancel.isPending}
              maxLength={1000}
              onChange={event => setCancellationReason(event.target.value)}
              aria-invalid={Boolean(cancellationError)}
              aria-describedby={cancellationError ? "settlement-cancellation-error" : undefined}
            />
          </AppField>
        </AppForm>
      </FormModal>
    </>
  );

  return { openPayment, openCancellation, busy: paymentSubmitting || paymentFlow.pending || cancel.isPending, dialogs };
}
