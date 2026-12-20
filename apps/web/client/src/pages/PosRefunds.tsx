import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppSelect } from "@/components/app-system";
import { FormModal } from "@/components/app-modal-system";
import type { PosPaymentMethod, PosRefundable } from "@shared/pos";
import { paymentMethodLabel } from "./PosReceipt";
import { moneyInput } from "./posCart";

const muted = "text-sm text-[var(--text-muted)]";
const NONE = "none";
const key = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
export const refundStatusLabel = { PENDING_CONFIRMATION: "Aguardando confirmação", CONFIRMED: "Confirmado", CANCELED: "Cancelado" } as const;

/** Methods that still have paid value to refund on this sale (pure, tested). */
export function refundableMethods(r: PosRefundable) {
  return r.byMethod.map(m => ({ method: m.method, availableCents: Math.max(0, m.paidCents - m.refundedCents) })).filter(m => m.availableCents > 0);
}

/** Highest refund allowed for a return and method: never above the returned value nor what was paid in that method. */
export function refundCeiling(r: PosRefundable, returnId: string, method: PosPaymentMethod) {
  const ret = r.returns.find(x => x.id === returnId);
  const paid = refundableMethods(r).find(m => m.method === method);
  return ret && paid ? Math.min(ret.remainingCents, paid.availableCents) : 0;
}

/**
 * ADR 0005 fase 1 — devolução e reembolso de venda do PDV (somente ADMIN/MANAGER). A devolução usa a rotina existente
 * (estoque); o reembolso é compensatório: dinheiro sai de um caixa aberto na hora, demais formas ficam aguardando
 * confirmação manual.
 */
export function PosRefundButton({ orderId, money }: { orderId: string; money: (c: number | null | undefined) => string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>Devolução e reembolso</Button>
      {open ? <RefundModal orderId={orderId} money={money} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function RefundModal({ orderId, money, onClose }: { orderId: string; money: (c: number | null | undefined) => string; onClose: () => void }) {
  const { timezone } = useOrganizationLocale();
  const info = trpc.pos.refundable.useQuery({ orderId }, { retry: false });
  const openSessions = trpc.pos.sessions.useQuery({ status: "OPEN" }, { retry: false });
  const registerReturn = trpc.pos.registerReturn.useMutation();
  const refund = trpc.pos.refund.useMutation();
  const utils = trpc.useUtils();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [condition, setCondition] = useState<"SELLABLE" | "DAMAGED">("SELLABLE");
  const [returnReason, setReturnReason] = useState("");
  const [returnKey, setReturnKey] = useState(() => key("ret"));
  const [returnId, setReturnId] = useState(NONE);
  const [method, setMethod] = useState<string>(NONE);
  const [amount, setAmount] = useState("");
  const [sessionId, setSessionId] = useState(NONE);
  const [reason, setReason] = useState("");
  const [refundKey, setRefundKey] = useState(() => key("refund"));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const r = info.data;
  const busy = registerReturn.isPending || refund.isPending;
  const pendingReturns = r?.returns.filter(x => x.remainingCents > 0) ?? [];
  const methods = r ? refundableMethods(r) : [];
  const ceiling = r && returnId !== NONE && method !== NONE ? refundCeiling(r, returnId, method as PosPaymentMethod) : 0;

  const doReturn = async () => {
    if (!r) return;
    setError("");
    const lines = r.lines
      .map(l => ({ orderLineId: l.id, quantity: /^\d+$/.test(quantities[l.id] ?? "") ? Number(quantities[l.id]) : 0, max: l.quantity - l.returnedQuantity }))
      .filter(l => l.quantity > 0);
    if (!lines.length) return setError("Informe a quantidade devolvida de ao menos um item.");
    if (lines.some(l => l.quantity > l.max)) return setError("A quantidade devolvida excede o que ainda pode ser devolvido.");
    if (returnReason.trim().length < 3) return setError("Informe o motivo da devolução.");
    try {
      const next = await registerReturn.mutateAsync({ orderId, entryKey: returnKey, reason: returnReason.trim(), lines: lines.map(({ max: _max, ...l }) => ({ ...l, condition })) });
      setQuantities({});
      setReturnReason("");
      setReturnKey(key("ret"));
      const created = next.returns[next.returns.length - 1];
      if (created) setReturnId(created.id);
      setNotice("Devolução registrada: estoque atualizado. Agora registre o reembolso, se houver.");
      void info.refetch();
    } catch (err) {
      setError(errorText(err, "A devolução não foi registrada."));
    }
  };
  const doRefund = async () => {
    setError("");
    const cents = moneyInput(amount);
    if (returnId === NONE || method === NONE) return setError("Escolha a devolução e a forma do reembolso.");
    if (!cents || cents < 1) return setError("Informe o valor do reembolso (use 12,34).");
    if (cents > ceiling) return setError(`O valor máximo para esta devolução e forma é ${money(ceiling)}.`);
    if (method === "CASH" && sessionId === NONE) return setError("Escolha o caixa aberto de onde o dinheiro sai.");
    if (reason.trim().length < 3) return setError("Informe o motivo do reembolso.");
    try {
      await refund.mutateAsync({
        entryKey: refundKey, salesOrderId: orderId, salesReturnId: returnId, method: method as PosPaymentMethod, amountCents: cents, reason: reason.trim(),
        ...(method === "CASH" ? { sessionId } : {}),
      });
      setAmount("");
      setReason("");
      setRefundKey(key("refund"));
      setNotice(method === "CASH" ? "Reembolso em dinheiro registrado e descontado do caixa." : "Reembolso registrado; aguardando confirmação manual da operação no banco/operadora.");
      void info.refetch();
      // Other views depend on it: pending queue, cash summaries and Finance totals.
      void utils.pos.pendingRefunds.invalidate();
      void utils.pos.sessionReport.invalidate();
      void utils.pos.sessions.invalidate();
      void utils.pos.currentSession.invalidate();
      void utils.finance.charges.receivedByOrigin.invalidate();
    } catch (err) {
      setError(errorText(err, "O reembolso não foi registrado."));
    }
  };

  return (
    <FormModal open onOpenChange={o => { if (!o && !busy) onClose(); }} closeBlocked={busy} title="Devolução e reembolso" footer={<Button variant="outline" disabled={busy} onClick={onClose}>Fechar</Button>}>
      <div className="min-w-0 space-y-4 text-sm">
        {info.isLoading ? <p role="status">Carregando…</p> : null}
        {info.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar a venda.</p> : null}
        {notice ? <p role="status" className="rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-3 py-2">{notice}</p> : null}
        {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
        {r ? (
          <>
            <p className={muted}>{r.receiptNumber} · total {money(r.totalCents)}</p>
            <ul aria-label="Pago por forma" className="space-y-1 tabular-nums">
              {r.byMethod.map(m => (
                <li key={m.method} className="flex flex-wrap justify-between gap-2"><span>{paymentMethodLabel[m.method]}</span><span>pago {money(m.paidCents)} · reembolsado {money(m.refundedCents)}</span></li>
              ))}
            </ul>
            <section aria-label="Registrar devolução" className="space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
              <h3 className="font-medium">1. Devolução (estoque)</h3>
              <ul className="space-y-2">
                {r.lines.map(l => (
                  <li key={l.id} className="grid min-w-0 grid-cols-[1fr_6rem] items-end gap-2">
                    <span className="min-w-0 break-words"><span className="font-mono text-xs">{l.sku}</span> · {l.name}<span className={`${muted} block`}>vendido {l.quantity} · devolvido {l.returnedQuantity}</span></span>
                    <label className="grid gap-1 text-xs font-medium">Devolver<Input inputMode="numeric" disabled={l.returnedQuantity >= l.quantity} value={quantities[l.id] ?? ""} onChange={e => setQuantities(q => ({ ...q, [l.id]: e.target.value }))} /></label>
                  </li>
                ))}
              </ul>
              <AppSelect ariaLabel="Condição do item devolvido" value={condition} onValueChange={v => setCondition(v as typeof condition)} options={[{ value: "SELLABLE", label: "Volta ao estoque vendável" }, { value: "DAMAGED", label: "Avariado" }]} />
              <label className="grid gap-1 font-medium">Motivo da devolução<Input value={returnReason} maxLength={500} onChange={e => setReturnReason(e.target.value)} /></label>
              <Button variant="outline" disabled={busy} onClick={() => void doReturn()}>{registerReturn.isPending ? "Registrando…" : "Registrar devolução"}</Button>
            </section>
            <section aria-label="Registrar reembolso" className="space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
              <h3 className="font-medium">2. Reembolso (compensatório)</h3>
              {pendingReturns.length === 0 ? (
                <p className={muted}>Nenhuma devolução com valor a reembolsar. Registre a devolução primeiro.</p>
              ) : (
                <>
                  <AppSelect
                    ariaLabel="Devolução a reembolsar"
                    value={returnId}
                    onValueChange={setReturnId}
                    options={[{ value: NONE, label: "Escolha a devolução" }, ...pendingReturns.map(x => ({ value: x.id, label: `${formatOrganizationDate(x.createdAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })} · resta ${money(x.remainingCents)}` }))]}
                  />
                  <AppSelect
                    ariaLabel="Forma do reembolso"
                    value={method}
                    onValueChange={v => { setMethod(v); setSessionId(NONE); }}
                    options={[{ value: NONE, label: "Forma do reembolso (mesma do pagamento)" }, ...methods.map(m => ({ value: m.method, label: `${paymentMethodLabel[m.method]} · até ${money(m.availableCents)}` }))]}
                  />
                  {method === "CASH" ? (
                    <AppSelect
                      ariaLabel="Caixa aberto de onde o dinheiro sai"
                      value={sessionId}
                      onValueChange={setSessionId}
                      options={[{ value: NONE, label: openSessions.isLoading ? "Carregando caixas…" : "Caixa aberto de onde o dinheiro sai" }, ...(openSessions.data?.items ?? []).map(sx => ({ value: sx.id, label: `${sx.operatorName ?? "Operador"} · aberto ${formatOrganizationDate(sx.openedAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })}` }))]}
                    />
                  ) : method !== NONE ? (
                    <p className={muted}>Pix, cartão e transferência ficam aguardando confirmação manual (conciliação manual) e só reduzem os recebidos depois de confirmados.</p>
                  ) : null}
                  <label className="grid gap-1 font-medium">
                    Valor{ceiling ? <span className={muted}> (máximo {money(ceiling)})</span> : null}
                    <span className="flex gap-1">
                      <Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
                      <Button type="button" variant="outline" disabled={!ceiling} onClick={() => setAmount((ceiling / 100).toFixed(2).replace(".", ","))}>Máximo</Button>
                    </span>
                  </label>
                  <label className="grid gap-1 font-medium">Motivo do reembolso<Input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
                  <Button disabled={busy} onClick={() => void doRefund()}>{refund.isPending ? "Registrando…" : "Registrar reembolso"}</Button>
                </>
              )}
            </section>
            {r.refunds.length ? (
              <ul aria-label="Reembolsos da venda" className="space-y-1">
                {r.refunds.map(x => (
                  <li key={x.id} className="flex min-w-0 flex-wrap justify-between gap-2 tabular-nums">
                    <span>{paymentMethodLabel[x.method]} · {money(x.amountCents)}</span>
                    <span className={x.status === "PENDING_CONFIRMATION" ? "font-medium" : muted}>{refundStatusLabel[x.status]}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className={muted}>Reembolsos e estornos nunca são editados ou apagados; correções são feitas por novos lançamentos.</p>
          </>
        ) : null}
      </div>
    </FormModal>
  );
}

/** Fila de reembolsos aguardando confirmação manual (Pix, cartão, transferência e outros). */
export function PendingRefundsSection({ money }: { money: (c: number | null | undefined) => string }) {
  const { timezone } = useOrganizationLocale();
  const pending = trpc.pos.pendingRefunds.useQuery(undefined, { retry: false });
  const utils = trpc.useUtils();
  const confirm = trpc.pos.confirmRefund.useMutation();
  const cancel = trpc.pos.cancelRefund.useMutation();
  const [detail, setDetail] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const act = async (id: string, kind: "confirm" | "cancel") => {
    setError("");
    try {
      if (kind === "confirm") await confirm.mutateAsync({ refundId: id, ...(detail[id]?.trim() ? { confirmationRef: detail[id].trim() } : {}) });
      else {
        if ((detail[id] ?? "").trim().length < 3) return setError("Para cancelar, informe o motivo no campo do reembolso.");
        await cancel.mutateAsync({ refundId: id, reason: detail[id].trim() });
      }
      void pending.refetch();
      void utils.finance.charges.receivedByOrigin.invalidate();
    } catch (err) {
      setError(errorText(err, "Não foi possível atualizar o reembolso."));
    }
  };
  const items = pending.data?.items ?? [];
  return (
    <section aria-labelledby="pos-pending-refunds" className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 md:p-5">
      <h2 id="pos-pending-refunds" className="text-lg font-semibold">Reembolsos aguardando confirmação</h2>
      <p className={muted}>Confirme depois de verificar o estorno no banco ou na operadora (conciliação manual). Só então o valor sai dos recebidos.</p>
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      {pending.isError ? <p role="alert" className="text-sm text-[var(--danger)]">Não foi possível carregar os reembolsos.</p> : null}
      {pending.data && !items.length ? <p className={muted}>Nenhum reembolso pendente.</p> : null}
      <ul className="grid min-w-0 gap-2 lg:grid-cols-2">
        {items.map(x => (
          <li key={x.id} className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
            <span className="flex flex-wrap justify-between gap-2"><strong>{x.receiptNumber}</strong><span className="tabular-nums">{paymentMethodLabel[x.method]} · {money(x.amountCents)}</span></span>
            <span className={`${muted} break-words`}>{formatOrganizationDate(x.createdAt, timezone, "—", { dateStyle: "short", timeStyle: "short" })} · {x.reason}</span>
            <label className="grid gap-1 font-medium">Referência (confirmar) ou motivo (cancelar)<Input value={detail[x.id] ?? ""} maxLength={200} onChange={e => setDetail(d => ({ ...d, [x.id]: e.target.value }))} /></label>
            <span className="flex flex-wrap gap-2">
              <Button disabled={confirm.isPending || cancel.isPending} onClick={() => void act(x.id, "confirm")}>Confirmar</Button>
              <Button variant="outline" disabled={confirm.isPending || cancel.isPending} onClick={() => void act(x.id, "cancel")}>Cancelar reembolso</Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Estorno compensatório de suprimento/sangria (supervisor, caixa aberto). */
export function ReverseMovementButton({ movementId, label, onDone }: { movementId: string; label: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [entryKey, setEntryKey] = useState(() => key("rev"));
  const [error, setError] = useState("");
  const reverse = trpc.pos.reverseMovement.useMutation();
  const utils = trpc.useUtils();
  const submit = async () => {
    setError("");
    if (reason.trim().length < 3) return setError("Informe o motivo do estorno.");
    try {
      await reverse.mutateAsync({ movementId, entryKey, reason: reason.trim() });
      setOpen(false);
      setReason("");
      setEntryKey(key("rev"));
      void utils.pos.currentSession.invalidate();
      onDone();
    } catch (err) {
      setError(errorText(err, "O estorno não foi registrado."));
    }
  };
  if (!open) return <Button variant="outline" aria-label={`Estornar ${label}`} onClick={() => setOpen(true)}>Estornar</Button>;
  return (
    <span className="grid min-w-0 gap-1">
      <label className="grid gap-1 text-xs font-medium">Motivo do estorno<Input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
      {error ? <span role="alert" className="text-xs text-[var(--danger)]">{error}</span> : null}
      <span className="flex gap-1">
        <Button disabled={reverse.isPending} onClick={() => void submit()}>Confirmar estorno</Button>
        <Button variant="outline" disabled={reverse.isPending} onClick={() => setOpen(false)}>Voltar</Button>
      </span>
    </span>
  );
}
