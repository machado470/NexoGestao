import { useEffect, useRef, type ReactNode } from "react";
import { CircleCheck, PackageCheck } from "lucide-react";
import { Link } from "wouter";
import { AppEmptyState } from "@/components/app-system";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { organizationToday } from "@/lib/local-date-time";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { Editor, Field, ReadState, money, muted, text, useCommerceForm } from "@/pages/CommercePages";
import { deliveryText, digits, purchaseStatus, receiptLines, receiptValue, registeredTerms, shortDate, toReceive } from "./purchase-rules";

/** Compra lida pelo identificador: continua aberta mesmo quando muda de situação, de página ou sai do filtro. */
export function PurchaseDetail({ id, timezone, receive: receiveNow, onChanged, onOpenSupplier }: {
  id: string;
  timezone: string | undefined;
  /** Pedido de "Receber" vindo da lista (um número novo a cada toque): abre o formulário assim que a compra é lida. */
  receive: number;
  onChanged: () => void;
  onOpenSupplier: (id: string) => void;
}) {
  const detail = trpc.commerce.purchaseOrder.useQuery({ id }, transientReadOptions);
  const receive = trpc.commerce.receivePurchase.useMutation();
  const cancel = trpc.commerce.cancelPurchase.useMutation();
  const order = detail.data;
  const pending = (order?.lines ?? []).filter(line => line.quantityReceived < line.quantityOrdered);
  const receiptForm = useCommerceForm(
    { invoice: "", notes: "", quantities: "{}" },
    v => {
      const lines = receiptLines(pending, JSON.parse(v.quantities));
      if (!lines.length) throw new Error("Informe a quantidade recebida de pelo menos um item.");
      const invoice = digits(v.invoice);
      if (invoice && invoice.length !== 44) throw new Error("A chave da NF-e tem 44 dígitos.");
      return { lines, invoiceKey: invoice || undefined, notes: v.notes.trim() || undefined };
    },
    (payload, entryKey) => receive.mutateAsync({ id, entryKey, ...payload }),
    onChanged
  );
  const cancelForm = useCommerceForm(
    { reason: "" },
    v => ({ reason: text(v.reason, 3, "Motivo") }),
    payload => cancel.mutateAsync({ id, ...payload }),
    onChanged
  );
  const receivable = Boolean(order && pending.length && toReceive(order.status));
  const started = useRef(0);
  const startReceipt = receiptForm.start;
  useEffect(() => {
    if (started.current === receiveNow || !order) return;
    started.current = receiveNow;
    if (receivable) startReceipt();
  }, [receiveNow, order, receivable, startReceipt]);

  if (detail.error?.data?.code === "NOT_FOUND")
    return <AppEmptyState title="Compra não encontrada" description="Esta compra não existe ou não pertence a esta empresa." />;
  if (!order) return <ReadState query={detail}>{null}</ReadState>;

  const quantities: Record<string, string> = JSON.parse(receiptForm.values.quantities);
  const entering = receiptValue(pending, quantities);
  // Começa em branco: cada quantidade é conferida por quem recebe. "Chegou tudo" preenche de uma vez.
  const fillReceipt = () =>
    receiptForm.edit("quantities", JSON.stringify(Object.fromEntries(pending.map(line => [line.id, String(line.quantityOrdered - line.quantityReceived)]))));
  const status = purchaseStatus(order.status);
  const delivery = deliveryText(order, organizationToday(timezone));
  const ordered = order.lines.reduce((sum, line) => sum + line.quantityOrdered, 0);
  const received = order.lines.reduce((sum, line) => sum + line.quantityReceived, 0);
  const receivedCents = order.lines.reduce((sum, line) => sum + line.quantityReceived * line.unitCostCents, 0);
  const lineName = new Map(order.lines.map(line => [line.id, line.name]));
  const facts: [string, ReactNode][] = [
    ["Recebido", money(receivedCents, order.currency)],
    [toReceive(order.status) ? "Falta receber" : "Não entregue", money(order.totalCents - receivedCents, order.currency)],
    ["Unidades", `${received.toLocaleString("pt-BR")} de ${ordered.toLocaleString("pt-BR")}`],
  ];
  return (
    <div className="min-w-0 space-y-5 text-sm [&_h3]:text-sm [&_h3]:font-semibold">
      <div className="min-w-0">
        <h2 className="break-words text-xl font-bold leading-tight">{order.supplier.name}</h2>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)]">Compra <span className="font-medium tabular-nums text-[var(--text-primary)]">{orderCode(order.id)}</span>, feita em {shortDate(order.createdAt, timezone)}</p>
        {delivery ? <p className={delivery.late ? "text-[13px] font-semibold text-[var(--danger)]" : "text-[13px] text-[var(--text-secondary)]"}>{delivery.text}</p> : null}
      </div>
      <div className="min-w-0">
        <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <strong className="text-base" style={{ color: status.text }}>{status.one}</strong>
          <strong className="text-2xl leading-tight tabular-nums">{money(order.totalCents, order.currency)}</strong>
        </p>
        {/* Cada trecho é um recebimento, do mais antigo ao mais novo. */}
        <div aria-hidden="true" className="my-2.5 flex h-3 gap-0.5 overflow-hidden rounded-full bg-[var(--border-subtle)]">
          {[...order.receipts].reverse().map((receipt, index) => (
            <span key={receipt.id} style={{ width: `${(receipt.lines.reduce((sum, line) => sum + line.quantity, 0) / ordered) * 100}%`, backgroundColor: order.status === "RECEIVED" ? "var(--success)" : "var(--accent-primary)", opacity: index % 2 ? 0.62 : 1 }} />
          ))}
        </div>
        <dl className="grid grid-cols-3 gap-2 text-[13px]">
          {facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-[var(--text-secondary)]">{label}</dt><dd className="break-words text-[15px] font-semibold tabular-nums">{value}</dd></div>)}
        </dl>
      </div>
      {order.status === "CANCELED" ? <p className="break-words rounded-xl border border-[var(--border-subtle)] p-3">Cancelada{order.canceledAt ? ` em ${shortDate(order.canceledAt, timezone)}` : ""}{order.cancelReason ? `: ${order.cancelReason}` : ""}</p> : null}
      <div className="flex min-w-0 flex-wrap gap-2">
        {receivable ? <Button type="button" className="min-h-11 flex-1 basis-48" onClick={() => receiptForm.start()}><PackageCheck aria-hidden="true" className="mr-2 h-4 w-4" />Registrar recebimento</Button> : null}
        {order.status === "OPEN" ? <Button type="button" variant="outline" className="min-h-11" onClick={() => cancelForm.start()}>Cancelar compra</Button> : null}
        <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenSupplier(order.supplier.id)}>Ver fornecedor</Button>
      </div>
      <section aria-label="Itens da compra" className="min-w-0">
        <h3>Itens</h3>
        <ul className="divide-y divide-[var(--border-subtle)]">
          {order.lines.map(line => (
            <li key={line.id} className="py-2.5">
              <span className="flex min-w-0 items-baseline justify-between gap-3">
                <Link href={`/inventory?product=${line.productId}`} className="min-w-0 break-words font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">{line.name}<span className="sr-only">, ver no Estoque</span></Link>
                <strong className="shrink-0 tabular-nums">{money(line.totalCents, order.currency)}</strong>
              </span>
              <span className="block break-words text-[13px] text-[var(--text-secondary)]">{line.sku}, recebido {line.quantityReceived.toLocaleString("pt-BR")} de {line.quantityOrdered.toLocaleString("pt-BR")}, {money(line.unitCostCents, order.currency)} cada</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Recebimentos" className="min-w-0">
        <h3>Recebimentos</h3>
        {order.receipts.length ? (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {order.receipts.map(receipt => (
              <li key={receipt.id} className="py-2.5 text-[13px] text-[var(--text-secondary)]">
                <p className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-sm text-[var(--text-primary)]">
                  <strong className="font-semibold">{formatOrganizationDate(receipt.createdAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })}</strong>
                  <strong className="tabular-nums">{money(receipt.valueCents, order.currency)}</strong>
                </p>
                <span className="block break-words">{receipt.lines.map(line => `${line.quantity.toLocaleString("pt-BR")} × ${lineName.get(line.lineId) ?? "item"}`).join("; ")}</span>
                <span className="block break-words">{receipt.author ?? "Autor não identificado"}, {receipt.invoiceKey ? `NF-e …${receipt.invoiceKey.slice(-8)}` : "sem NF-e informada"}</span>
                {receipt.notes ? <span className="block whitespace-pre-wrap break-words">{receipt.notes}</span> : null}
                {receipt.payables?.length ? (
                  <span className="block break-words" data-receipt-payables>
                    A pagar: {receipt.payables.map(p => `${p.installmentNumber}/${p.installmentCount}, ${money(p.amountCents, order.currency)} em ${formatOrganizationDate(p.dueDate, "UTC", "data indisponível", { dateStyle: "short" })}`).join("; ")}
                  </span>
                ) : order.paymentCondition === "ON_RECEIPT" && receipt.valueCents > 0 ? (
                  <span className="block break-words" data-receipt-payables-pending>Conta a pagar ainda não lançada: a tesouraria está em conferência.</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <p className={muted}>Nenhuma entrada registrada. O estoque só muda no recebimento.</p>}
      </section>
      <section aria-label="Pagamento ao fornecedor" className="min-w-0" data-purchase-terms>
        <h3>Pagamento</h3>
        <p className="mt-1">{registeredTerms(order)}</p>
      </section>
      {order.notes ? <section aria-label="Observações" className="min-w-0"><h3>Observações</h3><p className="mt-1 whitespace-pre-wrap break-words">{order.notes}</p></section> : null}
      <Editor form={receiptForm} title="Registrar recebimento" submitLabel="Confirmar entrada no estoque">
        <p className={muted}>Somente as quantidades informadas entram no estoque. O custo médio do produto é atualizado; vendas já registradas mantêm o custo da época.</p>
        <Button type="button" variant="outline" className="min-h-11 justify-self-start" onClick={fillReceipt}><CircleCheck aria-hidden="true" className="mr-2 h-4 w-4" />Chegou tudo</Button>
        {pending.map(line => (
          <Field
            key={line.id}
            label={`${line.name} (${line.sku}), faltam ${line.quantityOrdered - line.quantityReceived}`}
            placeholder="0"
            inputMode="numeric"
            value={quantities[line.id] ?? ""}
            onChange={event => receiptForm.edit("quantities", JSON.stringify({ ...quantities, [line.id]: event.target.value }))}
          />
        ))}
        <p role="status" className="flex min-w-0 flex-wrap items-baseline justify-between gap-2 rounded-xl bg-[var(--surface-elevated)] p-3 text-sm">
          <span>Valor que entra no estoque</span>
          <strong className="text-lg tabular-nums">{entering === null ? "—" : money(entering, order.currency)}</strong>
        </p>
        <Field label="Chave da NF-e (opcional, 44 dígitos)" inputMode="numeric" maxLength={60} value={receiptForm.values.invoice} onChange={event => receiptForm.edit("invoice", event.target.value)} />
        <p className={muted}>A mesma NF-e não pode ser registrada em dois recebimentos.</p>
        <Field label="Observações do recebimento (opcional)" maxLength={1000} value={receiptForm.values.notes} onChange={event => receiptForm.edit("notes", event.target.value)} />
      </Editor>
      <Editor form={cancelForm} title="Cancelar compra" submitLabel="Cancelar compra">
        <Field label="Motivo do cancelamento" required minLength={3} maxLength={500} value={cancelForm.values.reason} onChange={event => cancelForm.edit("reason", event.target.value)} />
      </Editor>
    </div>
  );
}
