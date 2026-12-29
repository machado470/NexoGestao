import { useEffect, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { SituationFilter } from "@/components/commerce/SituationFilter";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { useLastKnown } from "@/hooks/useLastKnown";
import { organizationToday } from "@/lib/local-date-time";
import { transientReadOptions } from "@/lib/read-query-retry";
import { reloadOutdatedTab } from "@/lib/stale-build";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, money } from "@/pages/CommercePages";
import type { PurchaseOrderListItem, PurchaseOrdersFilter } from "@shared/commerce";
import { deliveryText, plural, purchaseStatus, purchaseStatuses, shortDate, toReceive, type PurchaseStatus } from "./purchase-rules";

const ALL = "all";
type Delivery = NonNullable<PurchaseOrdersFilter["delivery"]>;

/** Uma linha da lista. A linha inteira abre a compra; "Receber" já abre o recebimento. */
function PurchaseRow({ order, today, timezone, selected, onOpen }: {
  order: PurchaseOrderListItem;
  today: string;
  timezone: string | undefined;
  selected: boolean;
  onOpen: (origin: HTMLElement, receive: boolean) => void;
}) {
  const status = purchaseStatus(order.status);
  const delivery = deliveryText(order, today);
  return (
    <li
      data-purchase-row={order.id}
      className={cn(
        "relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3.5 transition-colors @3xl:grid-cols-[minmax(0,1.4fr)_minmax(13rem,1.1fr)_8rem_6.5rem] @3xl:gap-x-4 @3xl:py-3",
        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
      )}
    >
      <div className="min-w-0">
        <h2 className="min-w-0 text-[15px] font-semibold leading-snug">
          <button
            type="button"
            data-purchase-open={order.id}
            aria-haspopup="dialog"
            aria-current={selected || undefined}
            onClick={event => onOpen(event.currentTarget, false)}
            style={{ minHeight: 0 }}
            className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
          >
            {order.supplier.name}<span className="sr-only">, ver detalhes da compra {orderCode(order.id)}</span>
          </button>
        </h2>
        <p className="text-[13px] text-[var(--text-secondary)]">
          <span className="font-medium tabular-nums text-[var(--text-primary)]">{orderCode(order.id)}</span>, {shortDate(order.createdAt, timezone)}, {plural(order.lineCount, "item", "itens")}
        </p>
      </div>
      <strong className="self-start text-right text-base font-semibold tabular-nums @3xl:order-1 @3xl:self-center">{money(order.totalCents, order.currency)}</strong>
      <div className="min-w-0 text-[13px]">
        <p className="flex min-w-0 flex-wrap justify-between gap-x-3">
          <strong className="font-semibold" style={{ color: status.text }}>{status.one}</strong>
          <span className="tabular-nums text-[var(--text-secondary)]">{order.unitsReceived.toLocaleString("pt-BR")} de {order.unitsOrdered.toLocaleString("pt-BR")} un.</span>
        </p>
        {order.status !== "CANCELED" ? (
          <progress
            aria-label={`Recebimento: ${order.unitsReceived} de ${order.unitsOrdered} unidades`}
            value={order.unitsReceived} max={order.unitsOrdered}
            data-done={order.status === "RECEIVED" || undefined}
            className="nexo-progress my-1"
          />
        ) : null}
        {delivery ? <p className={delivery.late ? "font-semibold text-[var(--danger)]" : "text-[var(--text-secondary)]"}>{delivery.text}</p> : null}
      </div>
      <div className="relative z-[1] flex justify-end empty:hidden @3xl:order-2 @3xl:empty:block">
        {toReceive(order.status) ? <Button type="button" size="sm" variant="outline" className="min-h-11 @3xl:min-h-10" aria-label={`Receber a compra ${orderCode(order.id)} de ${order.supplier.name}`} onClick={event => onOpen(event.currentTarget, true)}>Receber</Button> : null}
      </div>
    </li>
  );
}

/** Compras da empresa inteira: busca, filtros, contagens e páginas são da API. */
export function PurchaseOrders({ active, timezone, selectedId, supplier, onClearSupplier, onOpen, onCreate }: {
  active: boolean;
  timezone: string | undefined;
  selectedId: string | undefined;
  /** Fornecedor escolhido no detalhe ("Ver compras"). */
  supplier: { id: string; name: string } | null;
  onClearSupplier: () => void;
  onOpen: (id: string, origin: HTMLElement, receive: boolean) => void;
  onCreate: () => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"" | PurchaseStatus>("");
  const [delivery, setDelivery] = useState<typeof ALL | Delivery>(ALL);
  const [days, setDays] = useState(ALL);
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  const orders = trpc.commerce.purchaseOrders.useQuery(
    {
      page, q: term, status: status || undefined, supplierId: supplier?.id,
      delivery: delivery === ALL ? undefined : delivery, days: days === ALL ? undefined : Number(days),
    },
    { ...transientReadOptions, enabled: active, placeholderData: previous => previous }
  );
  useExistingPage(page, setPage, orders);
  // Um servidor anterior ignora os filtros em silêncio e não envia `late`: melhor não mostrar a lista do que mostrar a errada.
  const outdated = orders.data !== undefined && typeof orders.data.late !== "number";
  useEffect(() => { if (outdated) reloadOutdatedTab(); }, [outdated]);
  const totals = useLastKnown(orders.data?.totals);
  const choose = (change: () => void) => { change(); setPage(1); };
  const narrowed = Boolean(search.trim() || status || supplier || delivery !== ALL || days !== ALL);
  const clear = () => choose(() => { setSearch(""); setStatus(""); setDelivery(ALL); setDays(ALL); onClearSupplier(); });
  const today = organizationToday(timezone);
  return (
    <section aria-label="Pedidos de compra" className="@container min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
      <SituationFilter
        label="Situação das compras"
        all={{ label: "Todas", count: totals ? purchaseStatuses.reduce((sum, item) => sum + totals[item.key], 0) : undefined }}
        options={purchaseStatuses} counts={totals} failed={orders.isError || outdated} value={status} onChange={value => choose(() => setStatus(value))}
      />
      <div role="search" aria-label="Buscar e filtrar compras" className="flex min-w-0 flex-wrap items-center gap-2 border-y border-[var(--border-subtle)] p-3">
        <div className="relative min-w-0 flex-1 basis-60 @max-[42rem]:basis-full">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input type="search" aria-label="Buscar por fornecedor, produto, SKU, NF-e ou código da compra" placeholder="Fornecedor, SKU, NF-e, código" maxLength={120} autoComplete="off" className="min-h-11 pl-9" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
        </div>
        <div className="min-w-0 flex-1 basis-36 @3xl:max-w-52">
          <AppSelect ariaLabel="Filtrar por entrega" value={delivery} onValueChange={value => choose(() => setDelivery(value as typeof delivery))}
            options={[{ value: ALL, label: "Toda entrega" }, { value: "late", label: "Atrasadas" }, { value: "next", label: "Próximos 7 dias" }, { value: "none", label: "Sem previsão" }]} />
        </div>
        <div className="min-w-0 flex-1 basis-36 @3xl:max-w-52">
          <AppSelect ariaLabel="Filtrar pela data da compra" value={days} onValueChange={value => choose(() => setDays(value))}
            options={[{ value: ALL, label: "Todo período" }, { value: "30", label: "Últimos 30 dias" }, { value: "90", label: "Últimos 90 dias" }, { value: "365", label: "Últimos 12 meses" }]} />
        </div>
        {supplier ? <Button type="button" variant="outline" className="min-h-11 max-w-full" aria-label={`Remover o filtro do fornecedor ${supplier.name}`} onClick={() => choose(onClearSupplier)}><span className="min-w-0 truncate">{supplier.name}</span><X aria-hidden="true" className="size-4" /></Button> : null}
        {narrowed ? <Button type="button" variant="ghost" className="min-h-11" onClick={clear}>Limpar filtros</Button> : null}
      </div>
      <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
        {outdated ? null : orders.isPlaceholderData ? "Atualizando a lista…" : orders.data?.total ? `${plural(orders.data.total, "compra", "compras")}${narrowed ? " com estes filtros" : ""}, da mais nova à mais antiga${orders.data.late && delivery !== "late" ? `. ${orders.data.late.toLocaleString("pt-BR")} com entrega atrasada` : ""}` : null}
      </p>
      <ReadState query={outdated ? { isLoading: false, isFetching: orders.isFetching, isError: true, refetch: orders.refetch } : orders}>
        {orders.data?.total === 0 ? (
          <div className="p-4">
            {narrowed ? (
              <AppEmptyState title="Nenhuma compra encontrada" description="Nenhuma compra corresponde à busca e aos filtros escolhidos."
                action={<Button type="button" variant="outline" className="min-h-11" data-empty-cta="purchase-filter" onClick={clear}>Limpar filtros</Button>} />
            ) : (
              <AppEmptyState title="Registre a primeira compra" description="A compra guarda o que foi pedido ao fornecedor. O estoque só muda quando a mercadoria chega e o recebimento é registrado."
                action={<Button type="button" className="min-h-11" data-empty-cta="purchase" onClick={onCreate}><Plus aria-hidden="true" className="mr-2 h-4 w-4" />Nova compra</Button>} />
            )}
          </div>
        ) : (
          <ul aria-busy={orders.isPlaceholderData} className={cn("min-w-0 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] transition-opacity", orders.isPlaceholderData && "opacity-60")}>
            {orders.data?.items.map(order => (
              <PurchaseRow key={order.id} order={order} today={today} timezone={timezone} selected={selectedId === order.id} onOpen={(origin, receive) => onOpen(order.id, origin, receive)} />
            ))}
          </ul>
        )}
        {(orders.data?.pages ?? 1) > 1 ? (
          <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas de compras" page={page} pages={orders.data?.pages ?? 1} busy={orders.isPlaceholderData} onPage={setPage} /></div>
        ) : null}
      </ReadState>
    </section>
  );
}
