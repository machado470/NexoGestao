import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { cn } from "@/lib/utils";
import type { SalesOrderListItem } from "@shared/commerce";

export type SalesStatus = SalesOrderListItem["status"];
type Totals = Record<SalesStatus, number>;

const statuses: readonly { key: SalesStatus; label: string; one: string; color: string }[] = [
  { key: "OPEN", label: "A enviar", one: "A enviar", color: "var(--accent-primary)" },
  { key: "FULFILLED", label: "Enviados", one: "Enviado", color: "var(--success)" },
  { key: "CANCELED", label: "Cancelados", one: "Cancelado", color: "var(--text-muted)" },
];

/**
 * Situações da carteira: as contagens são o próprio filtro. A régua mostra a proporção entre elas e não acrescenta
 * nenhum número além dos que a lista devolve.
 */
export function SalesStatusFilter({ totals, failed, value, onChange }: { totals: Totals | undefined; failed: boolean; value: "" | SalesStatus; onChange: (value: "" | SalesStatus) => void }) {
  const all = totals ? totals.OPEN + totals.FULFILLED + totals.CANCELED : undefined;
  const shown = (count: number | undefined) => (failed ? "Indisponível" : count === undefined ? "—" : count.toLocaleString("pt-BR"));
  const options = [{ key: "" as const, label: "Todos", color: "var(--text-primary)", count: all }, ...statuses.map(item => ({ ...item, count: totals?.[item.key] }))];
  return (
    <div className="min-w-0">
      <div role="group" aria-label="Indicadores de pedidos" className="grid min-w-0 grid-cols-2 gap-1 p-2 min-[420px]:grid-cols-4">
        {options.map(option => {
          const active = value === option.key;
          return (
            <button
              key={option.key || "ALL"}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active ? "" : option.key)}
              className={cn(
                "flex min-h-14 min-w-0 flex-col justify-center rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)] sm:px-4",
                active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] sm:text-[13px]">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />
                <span className="min-w-0 truncate">{option.label}</span>
              </span>
              <strong className={cn("tabular-nums leading-tight tracking-tight", failed ? "text-sm" : "text-2xl sm:text-[28px]", active && "text-[var(--nx-brand-text,var(--accent-primary))]")}>{shown(option.count)}</strong>
            </button>
          );
        })}
      </div>
      <div aria-hidden="true" data-sales-share className="flex h-1 min-w-0 gap-px bg-[var(--border-subtle)]">
        {totals && all && !failed
          ? statuses.map(item => totals[item.key] > 0 ? <span key={item.key} style={{ flexGrow: totals[item.key], backgroundColor: item.color, opacity: value && value !== item.key ? 0.3 : 1 }} /> : null)
          : null}
      </div>
    </div>
  );
}

export function SalesStatusBadge({ status }: { status: SalesStatus }) {
  const item = statuses.find(entry => entry.key === status)!;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium">
      <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: item.color }} />
      {item.one}
    </span>
  );
}

/** O que falta fazer no pedido, só com o que a lista informa: envio pendente ou situação da cobrança. */
function situation(order: SalesOrderListItem, timezone: string | undefined, money: (cents: number, currency: string) => string): { text: ReactNode; tone?: "danger" | "accent" } | null {
  const date = (value: string) => formatOrganizationDate(value, timezone, "data indisponível", { dateStyle: "short" });
  if (order.status === "OPEN") {
    if (!order.pendingUnits) return null;
    const units = `${order.pendingUnits} un. reservada(s)`;
    return { tone: "accent", text: <><strong className="font-semibold">{order.partiallyShipped ? "Enviar o restante" : "Separar e enviar"}</strong>, {units}</> };
  }
  if (order.status === "CANCELED") return null;
  if (order.channel === "POS") return { text: "Recebido no caixa do PDV" };
  if (order.charge === undefined) return null;
  if (!order.charge) return { tone: "accent", text: <><strong className="font-semibold">Sem cobrança</strong>{order.customer ? ", gere a cobrança no detalhe" : ", sem cliente identificado"}</> };
  if (order.charge.status === "PAID") return { text: <>Cobrança paga, {money(order.charge.amountCents, order.currency)}</> };
  if (order.charge.status === "OVERDUE") return { tone: "danger", text: <><strong className="font-semibold">Cobrança vencida</strong> em {date(order.charge.dueDate)}</> };
  return { text: <>A receber, vence em {date(order.charge.dueDate)}</> };
}

/** Uma linha da carteira. A linha inteira abre o pedido; a ação da etapa fica à parte. */
export function SalesOrderRow({ order, selected, timezone, money, onOpen }: {
  order: SalesOrderListItem;
  selected: boolean;
  timezone: string | undefined;
  money: (cents: number, currency: string) => string;
  onOpen: (origin: HTMLElement) => void;
}) {
  const next = situation(order, timezone, money);
  const customer = order.customer?.name ?? "Venda sem cliente identificado";
  const collect = order.channel !== "POS" && (order.charge?.status === "OVERDUE" || order.charge?.status === "PENDING");
  return (
    <li
      data-order-row={order.id}
      data-order-next={order.status === "OPEN" && order.pendingUnits ? "ship" : undefined}
      data-order-charge={order.status === "FULFILLED" && order.charge !== undefined ? (order.channel === "POS" ? "pos" : order.charge?.status ?? "none") : undefined}
      className={cn(
        "relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3.5 transition-colors @3xl:grid-cols-[minmax(0,1.25fr)_6.5rem_minmax(0,1.35fr)_8rem_7.5rem] @3xl:gap-x-4 @3xl:py-3",
        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
      )}
    >
      <div className="min-w-0">
        <h2 className="min-w-0 text-[15px] font-semibold leading-snug">
          <button
            type="button"
            data-order-open={order.id}
            aria-haspopup="dialog"
            aria-current={selected || undefined}
            onClick={event => onOpen(event.currentTarget)}
            style={{ minHeight: 0 }} className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
          >
            {customer}<span className="sr-only">, ver detalhes do pedido</span>
          </button>
        </h2>
        <p className="text-[13px] text-[var(--text-secondary)]">
          {formatOrganizationDate(order.createdAt, timezone, "Data indisponível", { dateStyle: "short", timeStyle: "short" })}, {order.lineCount} {order.lineCount === 1 ? "item" : "itens"}
        </p>
      </div>
      <div className="self-start justify-self-end @3xl:order-2 @3xl:self-center">
        <strong className="block text-right text-base font-semibold tabular-nums">{money(order.totalCents, order.currency)}</strong>
        <span className="mt-0.5 flex justify-end @3xl:hidden"><SalesStatusBadge status={order.status} /></span>
      </div>
      <span className="hidden @3xl:block"><SalesStatusBadge status={order.status} /></span>
      <p className={cn("min-w-0 break-words text-[13px] empty:hidden @3xl:order-1 @3xl:empty:block", next?.tone === "danger" ? "text-[var(--danger)]" : next?.tone === "accent" ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]", !next && "col-span-full @3xl:col-span-1")}>{next?.text}</p>
      <div className="relative z-[1] flex items-center justify-end gap-1 @3xl:order-3">
        {order.status === "OPEN" && order.pendingUnits ? (
          <Button asChild size="sm" variant="outline" className="min-h-11 @3xl:min-h-10"><Link href={`/picking?order=${order.id}`}>Separar</Link></Button>
        ) : collect ? (
          <Button asChild size="sm" variant="outline" className="min-h-11 @3xl:min-h-10"><Link href={`/finances?chargeId=${encodeURIComponent(order.charge!.id)}`}>Financeiro</Link></Button>
        ) : null}
        <ChevronRight aria-hidden="true" className="pointer-events-none hidden size-4 text-[var(--text-muted)] @3xl:block" />
      </div>
    </li>
  );
}
