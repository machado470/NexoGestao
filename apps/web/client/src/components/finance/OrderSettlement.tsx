import { toast } from "sonner";
import { AppPageErrorState, AppPageLoadingState } from "@/components/internal-page-system";
import { centsToMoneyInput } from "@/components/ChargeSettlementDialogs";
import { paymentMethodLabel } from "@/components/pos/pos-rules";
import { OrderFacts } from "@/components/sales/OrderFacts";
import { Button } from "@/components/ui/button";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { organizationToday } from "@/lib/local-date-time";
import { parseMoneyInputToCents } from "@/lib/money-input";
import { adjustedCharge, moneyFacts } from "@/lib/order-closing";
import { formatOrganizationDate, formatRecordedMoney } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { Editor, Field, muted, text, useCommerceForm } from "@/pages/CommercePages";
import type { OrderMoney } from "@shared/commerce";
import type { OrderSettlement } from "@shared/order-settlement";

type ChargeToAdjust = Pick<NonNullable<OrderMoney["charge"]>, "id" | "amountCents" | "paidCents" | "correctCents">;
type Payment = OrderSettlement["payments"][number];

/** Leva a cobrança suspensa ao valor que está escrito no botão. Se o valor mudou, a API recusa e a tela se atualiza. */
export function AdjustChargeButton({ charge, currency, onSaved }: { charge: ChargeToAdjust; currency: string; onSaved: () => void }) {
  const adjust = trpc.finance.reconcileCharge.useMutation();
  const { action, result } = adjustedCharge(charge, cents => formatRecordedMoney(cents, currency));
  return (
    <Button className="nexo-brand-action min-h-11" disabled={adjust.isPending} onClick={() => adjust.mutate({ chargeId: charge.id, expectedChargeCents: charge.correctCents }, {
      onSuccess: () => toast.success(charge.correctCents ? `Cobrança ajustada: ${result}.` : "Cobrança cancelada."),
      onError: error => toast.error(error.message),
      onSettled: onSaved,
    })}>{adjust.isPending ? "Ajustando…" : action}</Button>
  );
}

function RefundButton({ payments, limitCents, currency, onSaved }: { payments: Payment[]; limitCents: number; currency: string; onSaved: () => void }) {
  const { timezone } = useOrganizationLocale();
  const register = trpc.finance.registerRefund.useMutation();
  const value = (cents: number) => formatRecordedMoney(cents, currency);
  const day = (at: string) => organizationToday(timezone, new Date(at)), today = organizationToday(timezone);
  const usable = payments.filter(payment => payment.refundableCents > 0), first = usable[usable.length - 1];
  const chosen = (values: { paymentId: string }) => usable.find(payment => payment.id === values.paymentId);
  const form = useCommerceForm(
    { paymentId: first?.id ?? "", amount: first ? centsToMoneyInput(first.refundableCents) : "", date: today, reason: "" },
    values => {
      const payment = chosen(values), amountCents = parseMoneyInputToCents(values.amount);
      if (!payment) throw new Error("Escolha o pagamento que foi devolvido.");
      if (!amountCents) throw new Error("Informe o valor devolvido, como 54,00.");
      if (amountCents > payment.refundableCents) throw new Error(`Neste pagamento, o reembolso vai até ${value(payment.refundableCents)}.`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date) || values.date < day(payment.paidAt) || values.date > today) throw new Error("A data vai do dia do pagamento até hoje.");
      return { paymentId: payment.id, amountCents, refundedOn: values.date, reason: text(values.reason, 3, "Motivo") };
    },
    (payload, entryKey) => register.mutateAsync({ ...payload, entryKey }),
    () => { toast.success("Reembolso registrado."); onSaved(); }
  );
  const typed = parseMoneyInputToCents(form.values.amount);
  return (
    <>
      <Button className="nexo-brand-action min-h-11" onClick={() => form.start({ paymentId: first?.id ?? "", amount: first ? centsToMoneyInput(first.refundableCents) : "", date: today, reason: "" })}>Registrar reembolso</Button>
      <Editor form={form} title="Registrar reembolso" submitLabel={typed ? `Já devolvi ${value(typed)}` : "Já devolvi"}>
        <p className={muted}>Falta devolver {value(limitCents)}. Registre só depois de devolver o dinheiro: o sistema não faz a transferência.</p>
        <fieldset className="grid min-w-0 gap-2">
          <legend className="mb-2 text-sm font-medium">Pagamento devolvido</legend>
          {payments.map(item => (
            <label key={item.id} className={cn("flex min-h-11 min-w-0 items-center gap-3 rounded-xl border p-3 text-sm", form.values.paymentId === item.id ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "border-[var(--border-subtle)]", !item.refundableCents && "text-[var(--text-muted)]")}>
              <input type="radio" name="refund-payment" className="size-4 shrink-0 accent-[var(--accent-primary)]" checked={form.values.paymentId === item.id} disabled={!item.refundableCents} onChange={() => { form.edit("paymentId", item.id); form.edit("amount", centsToMoneyInput(item.refundableCents)); }} />
              <span className="min-w-0"><span className="block font-semibold">{item.provider ? "Cartão pelo Stripe" : paymentMethodLabel[item.method]}, {value(item.amountCents)}</span><span className="block text-[var(--text-secondary)]">{item.provider ? "Reembolse pelo Stripe" : item.refundableCents ? `Pode devolver até ${value(item.refundableCents)}` : "Já devolvido"}</span></span>
            </label>
          ))}
        </fieldset>
        <Field label="Valor devolvido" required inputMode="decimal" value={form.values.amount} onChange={event => form.edit("amount", event.target.value)} />
        <Field label="Dia em que o dinheiro foi devolvido" required type="date" max={today} value={form.values.date} onChange={event => form.edit("date", event.target.value)} />
        <Field label="Motivo" required minLength={3} maxLength={500} value={form.values.reason} onChange={event => form.edit("reason", event.target.value)} />
      </Editor>
    </>
  );
}

function UndoRefundButton({ refund, currency, onSaved }: { refund: Payment["refunds"][number]; currency: string; onSaved: () => void }) {
  const undo = trpc.finance.undoRefund.useMutation();
  const form = useCommerceForm({ reason: "" }, values => ({ reason: text(values.reason, 3, "Motivo") }), payload => undo.mutateAsync({ refundId: refund.id, ...payload }), () => { toast.success("Reembolso desfeito."); onSaved(); });
  return (
    <>
      <Button size="sm" variant="outline" className="min-h-11" onClick={() => form.start()}>Desfazer<span className="sr-only"> o reembolso de {formatRecordedMoney(refund.amountCents, currency)}</span></Button>
      <Editor form={form} title="Desfazer reembolso" submitLabel="Desfazer reembolso">
        <p className={muted}>{formatRecordedMoney(refund.amountCents, currency)}. O registro continua no histórico, marcado como desfeito.</p>
        <Field label="Motivo" required minLength={3} maxLength={500} value={form.values.reason} onChange={event => form.edit("reason", event.target.value)} />
      </Editor>
    </>
  );
}

const linkLabel = { OPEN: "Link de pagamento aberto", CLOSING: "Link de pagamento sendo encerrado", CLOSED: "Link de pagamento encerrado", PAID: "Pago pelo link" } as const;

/**
 * Comercial · Lote A — o dinheiro do pedido no Financeiro: o que falta fazer, os valores, cada pagamento e cada reembolso.
 * Tudo vem calculado da API. `onChanged` atualiza a carteira depois de uma gravação.
 */
export function OrderSettlementPanel({ orderId, currency, onChanged }: { orderId: string; currency: string; onChanged: () => void }) {
  const { timezone } = useOrganizationLocale();
  const utils = trpc.useUtils();
  const query = trpc.finance.orderSettlement.useQuery({ orderId }, transientReadOptions);
  const saved = () => { void query.refetch(); void utils.finance.suspendedCharges.invalidate(); void utils.commerce.salesOrder.invalidate(); void utils.commerce.salesOrders.invalidate(); onChanged(); };
  if (query.isLoading || (query.isFetching && query.isError)) return <AppPageLoadingState title="Consultando os valores do pedido" />;
  if (!query.data) return <AppPageErrorState title="Valores do pedido indisponíveis" description="A cobrança continua registrada. Tente novamente." actionLabel="Tentar novamente" onAction={() => void query.refetch()} />;
  const { money, payments, link, manualRefundsEnabled } = query.data, charge = money.charge;
  const value = (cents: number) => formatRecordedMoney(cents, currency), date = (at: string) => formatOrganizationDate(at, timezone, "data indisponível", { dateStyle: "short" });
  const manual = payments.some(payment => payment.refundableCents > 0);
  const alert = charge?.suspended ? {
    title: "Cobrança suspensa",
    detail: `${money.netCents ? `O pedido agora vale ${value(money.netCents)}` : "O pedido não tem mais valor a cobrar"}, e a cobrança está em ${value(charge.amountCents)}. Lembrete, link e recebimento ficam parados até o ajuste.`,
    action: <AdjustChargeButton charge={charge} currency={currency} onSaved={saved} />,
  } : money.toReturnCents ? {
    title: manual ? `Devolver ${value(money.toReturnCents)} ao cliente` : `Devolver ${value(money.toReturnCents)} pelo Stripe`,
    detail: manual ? "O cliente pagou mais do que o pedido vale agora." : "O pagamento veio pelo Stripe. Faça o reembolso lá, e ele aparece aqui sozinho.",
    action: manual && manualRefundsEnabled ? <RefundButton payments={payments} limitCents={money.toReturnCents} currency={currency} onSaved={saved} /> : null,
  } : null;
  return (
    <section aria-label="Dinheiro do pedido" className="min-w-0 space-y-3 text-sm [&_h4]:text-sm [&_h4]:font-semibold">
      {alert ? (
        <div role="note" data-settlement-alert={charge?.suspended ? "suspended" : "refund"} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning)] p-3">
          <span className="min-w-0 flex-1 basis-56"><strong className="block">{alert.title}</strong><span className="text-[var(--text-secondary)]">{alert.detail}</span></span>
          {alert.action}
        </div>
      ) : null}
      <div className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2">
        <h4>Dinheiro do pedido</h4>
        <OrderFacts facts={[{ label: "Valor original", value: value(money.originalCents) }, { label: "Valor líquido", value: value(money.netCents) }, ...moneyFacts(money, value)]} />
      </div>
      {link ? <p className={muted}>{linkLabel[link.status]}, {value(link.amountCents)}</p> : null}
      <div>
        <h4>Pagamentos</h4>
        {payments.length ? (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {payments.map(payment => (
              <li key={payment.id} className="min-w-0 py-2.5">
                <p className="flex min-w-0 justify-between gap-3"><span className="min-w-0 font-semibold">{payment.provider ? "Cartão pelo Stripe" : paymentMethodLabel[payment.method]}, {date(payment.paidAt)}</span><span className="shrink-0 whitespace-nowrap tabular-nums">{value(payment.amountCents)}</span></p>
                {payment.disputed ? <p role="note" className="mt-2 rounded-xl border border-[var(--warning)] p-3 text-[var(--warning)]">Há uma contestação aberta neste cartão. O cliente pode receber por ela: confira no Stripe antes de devolver.</p> : null}
                {payment.refunds.map(refund => (
                  <div key={refund.id} data-refund={refund.reversedAt ? "undone" : "active"} className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-2 text-[var(--text-secondary)]">
                    <span className="min-w-0 flex-1 basis-44 break-words">
                      {refund.reversedAt ? "Reembolso desfeito" : "Reembolso"}, {date(refund.refundedAt)}
                      <span className="block text-[13px]">{[refund.reason ?? (refund.source === "PROVIDER" ? "Feito no Stripe" : ""), refund.author ? `por ${refund.author}` : ""].filter(Boolean).join(", ")}</span>
                      {refund.reversedAt ? <span className="block text-[13px]">Desfeito em {date(refund.reversedAt)}{refund.reversedBy ? ` por ${refund.reversedBy}` : ""}{refund.reversalReason ? `: ${refund.reversalReason}` : ""}</span> : null}
                    </span>
                    <span className="flex items-center gap-2"><span className={cn("whitespace-nowrap tabular-nums", refund.reversedAt && "line-through")}>{refund.reversedAt ? "" : "−"}{value(refund.amountCents)}</span>
                      {refund.source === "MANUAL" && !refund.reversedAt && manualRefundsEnabled ? <UndoRefundButton refund={refund} currency={currency} onSaved={saved} /> : null}</span>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        ) : <p className={muted}>Nenhum pagamento recebido neste pedido.</p>}
      </div>
    </section>
  );
}
