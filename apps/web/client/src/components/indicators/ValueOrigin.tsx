import { Link } from "wouter";
import { AppEmptyState } from "@/components/app-system";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, money } from "@/pages/CommercePages";
import { type OriginTarget, recordKey } from "./SalesMonth";
import { NO_CUSTOMER, calculation, orderAlerts, orderHistory, originLink, sourceLabel } from "./indicator-rules";

/** De onde vem um valor: a conta do registro, o caminho até ele e em que mês cada fato do pedido entrou. */
export function ValueOrigin({ target, timezone }: { target: OriginTarget; timezone: string | undefined }) {
  const detail = trpc.commerce.salesIndicatorOrder.useQuery({ id: target.orderId }, transientReadOptions);
  const order = detail.data;
  if (detail.error?.data?.code === "NOT_FOUND") return <AppEmptyState title="Pedido não encontrado" description="Este pedido não existe ou não pertence a esta empresa." />;
  if (!order) return <ReadState query={detail}>{null}</ReadState>;
  const entry = order.history.find(item => recordKey(item.metric, item.id) === target.id);
  const value = (cents: number) => money(cents, order.currency);
  const date = (at: string) => formatOrganizationDate(at, timezone, "data indisponível", { day: "2-digit", month: "2-digit" });
  const origin = entry && originLink(order, entry), alerts = orderAlerts(order);
  const full = <Button asChild variant="outline" className="min-h-11 w-full"><Link href={`/sales-orders?order=${order.id}`}>Abrir pedido completo</Link></Button>;
  return (
    <div className="min-w-0 space-y-4 text-sm [&_h3]:text-sm [&_h3]:font-semibold">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-xl font-bold leading-tight">{order.customer?.name ?? NO_CUSTOMER}</h2>
          <p className="text-[13px] text-[var(--text-secondary)]"><span className="tabular-nums">{orderCode(order.id)}</span>, {order.pos ? "venda do PDV" : "pedido de venda"}</p>
        </div>
        <strong className="shrink-0 text-lg tabular-nums">{value(order.totalCents)}</strong>
      </div>
      {entry && origin ? (
        <section aria-label="Conta deste registro" data-calculation className="rounded-xl bg-[var(--surface-elevated)] p-3.5">
          <h3>{sourceLabel(entry.kind, order.pos)} de {date(entry.at)}</h3>
          {entry.metric === "shipped" && entry.kind === "ORDER" ? <p className="text-[13px] text-[var(--text-secondary)]">Concluído antes do registro de envios.</p> : null}
          {entry.pieces.length ? <p className="break-words text-[13px] text-[var(--text-secondary)]">{entry.pieces.map(piece => `${piece.quantity.toLocaleString("pt-BR")} × ${piece.name}`).join(", ")}</p> : null}
          <dl className="mt-2">
            {calculation(order, entry, value).map(line => (
              <div key={line.label} className={cn("flex justify-between gap-3 py-1.5", line.total ? "border-t border-[var(--border-strong,var(--text-muted))] font-bold" : "text-[var(--text-secondary)]")}><dt>{line.label}</dt><dd className="shrink-0 tabular-nums">{line.value}</dd></div>
            ))}
          </dl>
          <Button asChild variant="outline" className="mt-2 min-h-11 w-full"><Link href={origin.href}>{origin.label}</Link></Button>
        </section>
      ) : (
        <p role="status" className="rounded-xl border border-[var(--warning)] p-3 font-medium text-[var(--warning)]">Este registro mudou e já não conta neste número. Veja a história atualizada do pedido.</p>
      )}
      <section aria-label="História do pedido">
        <h3>História do pedido</h3>
        <ol className="mt-2 space-y-3">
          {orderHistory(order, target.month).map(fact => (
            <li key={fact.key} aria-current={fact.key === target.id || undefined} className="flex min-w-0 gap-3">
              <span aria-hidden="true" className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ backgroundColor: fact.color }} />
              <span className="min-w-0 flex-1"><span className="block font-semibold">{fact.label}</span><span className="block text-[13px] text-[var(--text-secondary)]">{date(fact.at)}{fact.note ? `, ${fact.note}` : ""}</span></span>
              <span className="shrink-0 text-right"><strong className="block font-semibold tabular-nums">{value(fact.cents)}</strong><span className={cn("block text-[13px]", fact.here ? "font-semibold text-[var(--nx-brand-text,var(--accent-primary))]" : "text-[var(--text-secondary)]")}>{fact.counts}</span></span>
            </li>
          ))}
        </ol>
      </section>
      {alerts.length ? <p className="rounded-xl border border-[var(--warning)] p-3 font-medium text-[var(--warning)]">{alerts.join(" ")}</p> : null}
      <section aria-label="Itens">
        <h3>Itens</h3>
        <ul className="divide-y divide-[var(--border-subtle)]">
          {order.lines.map(line => <li key={line.id} className="flex min-w-0 justify-between gap-3 py-2"><span className="min-w-0 break-words">{line.name}</span><strong className="shrink-0 font-semibold tabular-nums">{line.quantity.toLocaleString("pt-BR")} un.</strong></li>)}
        </ul>
      </section>
      {origin?.isOrder ? null : full}
    </div>
  );
}
