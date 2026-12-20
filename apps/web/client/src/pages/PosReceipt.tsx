import { useState } from "react";
import { createPortal } from "react-dom";
import { trpc } from "@/lib/trpc";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { FormModal } from "@/components/app-modal-system";
import type { PosPaymentMethod, PosReceipt } from "@shared/pos";

export const paymentMethodLabel: Record<PosPaymentMethod, string> = { CASH: "Dinheiro", PIX: "Pix", CARD: "Cartão", TRANSFER: "Transferência", OTHER: "Outro" };

/** Text rows of the receipt (pure, tested): items, totals and payments exactly as recorded. */
export function receiptRows(r: PosReceipt, money: (cents: number) => string) {
  return {
    items: r.lines.map(l => ({
      key: l.sku,
      title: `${l.quantity} × ${l.name}`,
      detail: `${l.sku} · ${money(l.unitPriceCents)} un.${l.returnedQuantity ? ` · ${l.returnedQuantity} devolvido(s)` : ""}`,
      amount: money(l.totalCents),
    })),
    totals: [
      ...(r.discountCents ? [{ label: "Subtotal", amount: money(r.subtotalCents) }, { label: "Desconto", amount: `− ${money(r.discountCents)}` }] : []),
      { label: "Total", amount: money(r.totalCents) },
    ],
    payments: [
      ...r.payments.map((p, i) => ({
        key: `${p.method}-${i}`,
        label: paymentMethodLabel[p.method] + (p.tenderedCents !== null ? ` (recebido ${money(p.tenderedCents)})` : ""),
        amount: money(p.amountCents),
      })),
      ...(r.changeCents ? [{ key: "change", label: "Troco", amount: money(r.changeCents) }] : []),
    ],
  };
}

// The printed copy is a portal directly under <body>: inside the dialog, transforms and overflow would shift and clip it.
const PRINT_CSS = `.pos-receipt-print-root { display: none; }
@media print {
  body > *:not(.pos-receipt-print-root) { display: none !important; }
  body * { visibility: hidden !important; }
  .pos-receipt-print-root { display: block !important; position: absolute; left: 0; top: 0; width: 80mm; }
  .pos-receipt-print-root, .pos-receipt-print-root * { visibility: visible !important; color: #000 !important; background: #fff !important; }
  .pos-receipt-print-root article { border: 0 !important; padding: 2mm !important; font-size: 11px; }
}`;

/** §26 — comprovante não fiscal da venda do PDV (somente leitura; imprimir não altera a venda). */
export function PosReceiptButton({ orderId, label = "Comprovante", variant = "outline" }: { orderId: string; label?: string; variant?: "outline" | "default" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>{label}</Button>
      {open ? <PosReceiptModal orderId={orderId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function PosReceiptModal({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { timezone } = useOrganizationLocale();
  const receipt = trpc.pos.receipt.useQuery({ orderId }, { retry: false });
  const r = receipt.data;
  const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: r?.currency ?? "BRL" }).format(cents / 100);
  const rows = r ? receiptRows(r, money) : null;
  return (
    <FormModal
      open
      onOpenChange={o => { if (!o) onClose(); }}
      title="Comprovante da venda"
      footer={
        <span className="pos-receipt-actions flex flex-wrap gap-2">
          <Button variant="outline" onClick={onClose}>Fechar</Button>
          <Button disabled={!r} onClick={() => window.print()}>Imprimir</Button>
        </span>
      }
    >
      <style>{PRINT_CSS}</style>
      {receipt.isLoading ? <p role="status">Carregando comprovante…</p> : null}
      {receipt.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar o comprovante.</p> : null}
      {r && rows ? (
        <>
          <ReceiptArticle r={r} rows={rows} timezone={timezone} />
          {createPortal(<div className="pos-receipt-print-root" aria-hidden="true"><ReceiptArticle r={r} rows={rows} timezone={timezone} /></div>, document.body)}
        </>
      ) : null}
    </FormModal>
  );
}

function ReceiptArticle({ r, rows, timezone }: { r: PosReceipt; rows: ReturnType<typeof receiptRows>; timezone: string | undefined }) {
  return (
    <article aria-label={`Comprovante ${r.receiptNumber}`} className="mx-auto w-full max-w-sm space-y-3 rounded-xl border border-dashed border-[var(--border-subtle)] p-4 font-mono text-xs">
      <header className="space-y-0.5 text-center">
        <p className="break-words text-sm font-bold">{r.organizationName}</p>
        <p className="font-bold uppercase">Comprovante de venda — não fiscal</p>
        <p>{r.receiptNumber}</p>
        <p>{formatOrganizationDate(r.issuedAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })}</p>
        {r.operatorName ? <p className="break-words">Operador: {r.operatorName}</p> : null}
        {r.customerName ? <p className="break-words">Cliente: {r.customerName}</p> : null}
      </header>
      <ul className="space-y-1 border-y border-dashed border-[var(--border-subtle)] py-2">
        {rows.items.map(i => (
          <li key={i.key} className="grid grid-cols-[1fr_auto] gap-x-2">
            <span className="min-w-0 break-words">{i.title}</span>
            <span className="tabular-nums">{i.amount}</span>
            <span className="col-span-2 break-words text-[var(--text-muted)]">{i.detail}</span>
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-[1fr_auto] gap-x-2 tabular-nums">
        {rows.totals.map(t => (
          <div key={t.label} className="contents"><dt className={t.label === "Total" ? "font-bold" : ""}>{t.label}</dt><dd className={t.label === "Total" ? "font-bold" : ""}>{t.amount}</dd></div>
        ))}
      </dl>
      <dl className="grid grid-cols-[1fr_auto] gap-x-2 border-t border-dashed border-[var(--border-subtle)] pt-2 tabular-nums" aria-label="Pagamentos">
        {rows.payments.map(p => (
          <div key={p.key} className="contents"><dt className="min-w-0 break-words">{p.label}</dt><dd>{p.amount}</dd></div>
        ))}
      </dl>
      {r.hasReturns ? <p>Há devoluções registradas para esta venda.</p> : null}
      <p className="border-t border-dashed border-[var(--border-subtle)] pt-2 text-center font-bold">{r.notice}</p>
    </article>
  );
}
