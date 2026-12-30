import { useState } from "react";
import { AppEmptyState } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, money as recorded } from "@/pages/CommercePages";
import type { PosSaleDetail } from "@shared/pos";
import { PosReceiptButton } from "./PosReceipt";
import { RefundReturned, ReturnForm } from "./ReturnForm";
import { NO_CUSTOMER, canReturn, minus, paymentMethodLabel, refundStatusLabel, refundTone, when } from "./pos-rules";
import { Facts, Problem, fieldLabel, go, quiet, useSafeSubmit } from "./pos-ui";

type Refund = PosSaleDetail["refunds"][number];

/** Uma venda e tudo que aconteceu com ela. Devolver e reembolsar começam aqui. */
export function SaleDetail({ id, supervisor, timezone, onChanged }: { id: string; supervisor: boolean; timezone: string | undefined; onChanged: () => void }) {
  const [returning, setReturning] = useState(false);
  const [notice, setNotice] = useState("");
  const query = trpc.pos.sale.useQuery({ id }, transientReadOptions);
  const sale = query.data;
  if (query.error?.data?.code === "NOT_FOUND") return <AppEmptyState title="Venda não encontrada" description="Ela não existe, não é desta empresa ou é do caixa de outra pessoa." />;
  if (!sale) return <ReadState query={query}>{null}</ReadState>;
  const money = (cents: number) => recorded(cents, sale.currency);
  const done = (text: string) => { setReturning(false); setNotice(text); void query.refetch(); onChanged(); };
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="break-words text-[17px] font-bold leading-tight">{sale.customerName ?? NO_CUSTOMER}</h2><p className={cn("mt-1 break-words tabular-nums", quiet)}>{[sale.receiptNumber, when(sale.createdAt, timezone), sale.operatorName].filter(Boolean).join(", ")}</p></div>
        <strong className="shrink-0 text-lg tabular-nums">{money(sale.totalCents)}</strong>
      </div>
      {notice ? <p role="status" className="rounded-xl border border-[var(--success)] px-3 py-2.5 font-medium text-[var(--success)]">{notice}</p> : null}
      {returning ? (
        <ReturnForm sale={sale} money={money} onCancel={() => setReturning(false)} onDone={next => done(next.refunds.some(refund => refund.status === "PENDING_CONFIRMATION") ? "Devolução registrada. Falta confirmar o estorno." : "Devolução e reembolso registrados.")} />
      ) : (
        <>
          <section aria-label="Itens"><h3 className="font-semibold">Itens</h3>
            <ul>{sale.lines.map(line => <li key={line.id} className="flex justify-between gap-3 border-b border-[var(--border-subtle)] py-2"><span className="min-w-0 break-words">{line.name}{line.returnedQuantity ? <span className={cn("block", quiet)}>{line.returnedQuantity.toLocaleString("pt-BR")} de {line.quantity.toLocaleString("pt-BR")} devolvido</span> : null}</span><span className="shrink-0 tabular-nums">{line.quantity.toLocaleString("pt-BR")} × {money(line.unitPriceCents)}</span></li>)}</ul>
          </section>
          <section aria-label="Pagamento"><h3 className="font-semibold">Pagamento</h3>
            <Facts facts={[...(sale.discountCents ? [{ label: "Desconto", value: minus(money(sale.discountCents)) }] : []), ...sale.payments.map(payment => ({ label: paymentMethodLabel[payment.method], value: money(payment.amountCents) }))]} />
          </section>
          {sale.returns.length ? (
            <section aria-label="Devoluções e reembolsos" className="grid gap-2.5">
              <h3 className="font-semibold">Devoluções e reembolsos</h3>
              {sale.returns.map(item => (
                <div key={item.id} className="rounded-xl bg-[var(--surface-elevated)] px-3 py-2.5"><div className="flex justify-between gap-3 font-semibold"><span>Devolvido {when(item.createdAt, timezone)}</span><span className="shrink-0 tabular-nums">{money(item.creditCents)}</span></div><p className={cn("break-words", quiet)}>{item.lines.map(line => `${line.quantity.toLocaleString("pt-BR")} × ${line.name}${line.damaged ? ", com defeito" : ""}`).join("; ")}. {item.reason}</p></div>
              ))}
              {sale.refunds.map(refund => <RefundCard key={refund.id} refund={refund} supervisor={supervisor} money={money} onDone={done} />)}
              {supervisor && sale.unrefundedCents ? <RefundReturned sale={sale} money={money} onDone={() => done("Reembolso registrado.")} /> : null}
            </section>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <PosReceiptButton orderId={sale.id} className="min-h-11 flex-[1_1_8rem]" />
            {supervisor && canReturn(sale) ? <Button type="button" variant="outline" className="min-h-11 flex-[1_1_8rem]" onClick={() => { setNotice(""); setReturning(true); }}>Devolver</Button> : null}
          </div>
          {!supervisor && canReturn(sale) ? <p className={quiet}>Para devolver, chame um supervisor.</p> : null}
        </>
      )}
    </div>
  );
}

/** Pix, cartão e transferência só viram dinheiro devolvido quando alguém confirma que fez o estorno. */
function RefundCard({ refund, supervisor, money, onDone }: { refund: Refund; supervisor: boolean; money: (cents: number) => string; onDone: (notice: string) => void }) {
  const [denying, setDenying] = useState(false);
  const [text, setText] = useState("");
  const confirm = trpc.pos.confirmRefund.useMutation({ networkMode: "always" });
  const cancel = trpc.pos.cancelRefund.useMutation({ networkMode: "always" });
  const submit = useSafeSubmit("settle");
  const waiting = refund.status === "PENDING_CONFIRMATION", detail = refund.status === "CANCELED" ? refund.cancelReason : refund.confirmationRef;
  return (
    <div data-refund={refund.status} className="grid gap-2 rounded-xl border border-[var(--border-subtle)] px-3 py-2.5">
      <div className="flex justify-between gap-3"><span className="min-w-0">Reembolso em {refund.method === "PIX" ? "Pix" : paymentMethodLabel[refund.method].toLowerCase()}<strong className="block text-[13px]" style={{ color: refundTone[refund.status] }}>{refundStatusLabel[refund.status]}</strong>{detail ? <span className={cn("block break-words", quiet)}>{detail}</span> : null}</span><strong className="shrink-0 tabular-nums">{money(refund.amountCents)}</strong></div>
      {!waiting || !supervisor ? null : denying ? (
        <form className="grid gap-2.5" onSubmit={event => { event.preventDefault(); void submit.run(() => cancel.mutateAsync({ refundId: refund.id, reason: text.trim() }), () => onDone("Estorno cancelado. O valor ainda precisa ser reembolsado."), "O estorno não foi cancelado."); }}>
          <label className={fieldLabel}>Por que o estorno não vai acontecer?<Input autoFocus value={text} maxLength={200} disabled={submit.locked} onChange={event => setText(event.target.value)} /></label>
          <Problem>{submit.error}</Problem>
          <div className="flex gap-2"><Button type="button" variant="outline" className="min-h-11 flex-1" disabled={submit.locked} onClick={() => { setDenying(false); setText(""); }}>Voltar</Button><Button type="submit" className={`${go} flex-1`} disabled={submit.pending || text.trim().length < 3}>Cancelar estorno</Button></div>
        </form>
      ) : (
        <form className="grid gap-2.5" onSubmit={event => { event.preventDefault(); void submit.run(() => confirm.mutateAsync({ refundId: refund.id, ...(text.trim() ? { confirmationRef: text.trim() } : {}) }), () => onDone(`Estorno de ${money(refund.amountCents)} confirmado. Agora ele sai dos recebidos.`), "O estorno não foi confirmado."); }}>
          <label className={fieldLabel}>Código do estorno (opcional)<Input value={text} maxLength={120} disabled={submit.locked} onChange={event => setText(event.target.value)} /></label>
          <Problem>{submit.error}</Problem>
          <div className="flex flex-wrap gap-2"><Button type="submit" className={`${go} flex-[1_1_8rem]`} disabled={submit.pending}>{submit.pending ? "Confirmando…" : "Já fiz o estorno"}</Button><Button type="button" variant="outline" className="min-h-11 flex-[1_1_8rem]" disabled={submit.locked} onClick={() => { setDenying(true); setText(""); }}>Não foi possível</Button></div>
        </form>
      )}
    </div>
  );
}
