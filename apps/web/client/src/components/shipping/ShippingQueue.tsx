import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { Pager } from "@/components/commerce/Pager";
import { SituationFilter } from "@/components/commerce/SituationFilter";
import { plural, shortDate } from "@/components/purchases/purchase-rules";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useExistingPage } from "@/hooks/useExistingPage";
import { useLastKnown } from "@/hooks/useLastKnown";
import { organizationToday } from "@/lib/local-date-time";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState } from "@/pages/CommercePages";
import type { ShippingQueueItem, ShippingSituation } from "@shared/commerce";
import { chargeFact, waitingDays, waitingText } from "./picking-rules";
import type { SavedPicking } from "./picking-storage";

const ALL = "all";
const situations: readonly { key: ShippingSituation; label: string; color: string }[] = [
  { key: "NEW", label: "Sem envio", color: "var(--accent-primary)" },
  { key: "PARTIAL", label: "Em parte", color: "var(--warning)" },
  { key: "CHECKING", label: "Conferindo", color: "var(--success)" },
];
const LONG_WAIT = 7;

/** Uma linha da fila. A linha inteira abre a bancada. */
function QueueRow({ order, saved, today, timezone, selected, onOpen }: {
  order: ShippingQueueItem;
  saved: SavedPicking | undefined;
  today: string;
  timezone: string | undefined;
  selected: boolean;
  onOpen: (origin: HTMLElement) => void;
}) {
  const days = waitingDays(organizationToday(timezone, new Date(order.createdAt)), today);
  const charge = chargeFact(order.charge);
  const pending = order.quantity - order.shippedQuantity;
  const shipped = order.shippedQuantity / Math.max(1, order.quantity);
  const picked = saved ? (saved.done / Math.max(1, saved.total)) * (1 - shipped) : 0;
  const status = saved
    ? { text: `${saved.done.toLocaleString("pt-BR")} de ${plural(saved.total, "peça conferida", "peças conferidas")}`, color: "var(--success)" }
    : order.shippedQuantity ? { text: "Enviado em parte", color: "var(--warning)" } : { text: "Sem envio", color: "var(--nx-brand-text,var(--accent-primary))" };
  return (
    <li
      data-queue-row={order.id}
      className={cn(
        "relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3.5 transition-colors @3xl:grid-cols-[minmax(0,1.4fr)_minmax(12rem,1.1fr)_9.5rem_7rem] @3xl:gap-x-4 @3xl:py-3",
        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
      )}
    >
      <div className="min-w-0">
        <h2 className="min-w-0 text-[15px] font-semibold leading-snug">
          <button
            type="button"
            data-queue-open={order.id}
            aria-haspopup="dialog"
            aria-current={selected || undefined}
            onClick={event => onOpen(event.currentTarget)}
            style={{ minHeight: 0 }}
            className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
          >
            {order.customer?.name ?? "Venda sem cliente identificado"}<span className="sr-only">, separar o pedido {orderCode(order.id)}</span>
          </button>
        </h2>
        <p className="text-[13px] text-[var(--text-secondary)]">
          <span className="font-medium tabular-nums text-[var(--text-primary)]">{orderCode(order.id)}</span>, {shortDate(order.createdAt, timezone)}, {plural(order.lineCount, "item", "itens")}{order.hasNotes ? ", com observação" : ""}
        </p>
      </div>
      <span aria-hidden="true" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border-subtle)] px-4 text-sm font-semibold @3xl:order-1 @3xl:min-h-10">{saved ? "Continuar" : "Separar"}</span>
      <div className="col-span-full min-w-0 text-[13px] @3xl:col-span-1">
        <p className="flex min-w-0 flex-wrap justify-between gap-x-3">
          <strong className="font-semibold" style={{ color: status.color }}>{status.text}</strong>
          <span className="tabular-nums text-[var(--text-secondary)]">faltam {pending.toLocaleString("pt-BR")} un.</span>
        </p>
        <div aria-hidden="true" className="mt-1 flex h-2 gap-0.5 overflow-hidden rounded-full bg-[var(--border-subtle)]">
          {shipped > 0 ? <span style={{ width: `${shipped * 100}%`, backgroundColor: "var(--warning)" }} /> : null}
          {picked > 0 ? <span style={{ width: `${picked * 100}%`, backgroundColor: "var(--success)" }} /> : null}
        </div>
      </div>
      <p className="col-span-full flex min-w-0 flex-wrap justify-between gap-x-3 text-[13px] @3xl:col-span-1 @3xl:flex-col">
        <span className={days >= LONG_WAIT ? "font-semibold text-[var(--danger)]" : "font-medium"}>{waitingText(days)}</span>
        <span style={{ color: charge.color }}>{charge.text}</span>
      </p>
    </li>
  );
}

/** Pedidos a enviar da empresa inteira: busca, filtros, contagens e páginas são da API. */
export function ShippingQueue({ active, timezone, initialSearch, saved, selectedId, onList, onOpen }: {
  active: boolean;
  timezone: string | undefined;
  /** SKU vindo do Estoque (`?q=`). */
  initialSearch: string;
  saved: readonly SavedPicking[];
  selectedId: string | undefined;
  /** Pedidos mostrados, na ordem: é de onde sai "Separar o próximo". */
  onList: (ids: readonly string[]) => void;
  onOpen: (id: string, origin: HTMLElement) => void;
}) {
  const [search, setSearch] = useState(initialSearch);
  const [situation, setSituation] = useState<"" | ShippingSituation>("");
  const [wait, setWait] = useState(ALL);
  const [charge, setCharge] = useState(ALL);
  const [page, setPage] = useState(1);
  const term = useDebouncedValue(search).trim();
  // A última conferência deste aparelho pode acabar com o filtro ligado: ele volta para a fila inteira.
  const chosen = situation === "CHECKING" && !saved.length ? "" : situation;
  const queue = trpc.commerce.shippingQueue.useQuery(
    {
      page, q: term, situation: chosen || undefined, waitDays: wait === ALL ? undefined : Number(wait),
      charge: charge === ALL ? undefined : (charge as "NONE" | "PENDING" | "OVERDUE" | "PAID"),
      checking: saved.map(item => item.orderId).sort(),
    },
    { ...transientReadOptions, enabled: active, placeholderData: previous => previous }
  );
  useExistingPage(page, setPage, queue);
  const shown = queue.data?.items;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (shown) onList(shown.map(order => order.id)); }, [shown]);
  const totals = useLastKnown(queue.data?.totals);
  const choose = (change: () => void) => { change(); setPage(1); };
  const narrowed = Boolean(search.trim() || chosen || wait !== ALL || charge !== ALL);
  const clear = () => choose(() => { setSearch(""); setSituation(""); setWait(ALL); setCharge(ALL); });
  const today = organizationToday(timezone);
  const drafts = new Map(saved.map(item => [item.orderId, item]));
  return (
    <section aria-label="Pedidos a enviar" className="@container min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
      <SituationFilter label="Situação da fila" all={{ label: "Na fila", count: totals?.ALL }} options={situations} counts={totals} failed={queue.isError} value={chosen} onChange={value => choose(() => setSituation(value))} />
      <div role="search" aria-label="Buscar e filtrar a fila" className="flex min-w-0 flex-wrap items-center gap-2 border-y border-[var(--border-subtle)] p-3">
        <div className="relative min-w-0 flex-1 basis-60 @max-[42rem]:basis-full">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <Input type="search" aria-label="Buscar por cliente, pedido, produto, SKU ou código de barras" placeholder="Cliente, pedido, SKU ou código" maxLength={120} autoComplete="off" className="min-h-11 pl-9" value={search} onChange={event => choose(() => setSearch(event.target.value))} />
        </div>
        <div className="min-w-0 flex-1 basis-36 @3xl:max-w-52">
          <AppSelect ariaLabel="Filtrar pelo tempo de espera" value={wait} onValueChange={value => choose(() => setWait(value))}
            options={[{ value: ALL, label: "Toda espera" }, { value: "2", label: "Há 2 dias ou mais" }, { value: String(LONG_WAIT), label: "Há 7 dias ou mais" }]} />
        </div>
        <div className="min-w-0 flex-1 basis-36 @3xl:max-w-52">
          <AppSelect ariaLabel="Filtrar pela cobrança" value={charge} onValueChange={value => choose(() => setCharge(value))}
            options={[{ value: ALL, label: "Toda cobrança" }, { value: "PAID", label: "Paga" }, { value: "PENDING", label: "A receber" }, { value: "OVERDUE", label: "Vencida" }, { value: "NONE", label: "Sem cobrança" }]} />
        </div>
        {narrowed ? <Button type="button" variant="ghost" className="min-h-11" onClick={clear}>Limpar filtros</Button> : null}
      </div>
      <p role="status" className="px-4 py-3 text-[13px] text-[var(--text-secondary)] empty:hidden">
        {queue.isPlaceholderData ? "Atualizando a fila…" : queue.data?.total ? `${plural(queue.data.total, "pedido", "pedidos")}${narrowed ? " com estes filtros" : ""}, ${plural(queue.data.pendingUnits, "unidade a enviar", "unidades a enviar")}, do mais antigo ao mais novo` : null}
      </p>
      <ReadState query={queue}>
        {queue.data?.total === 0 ? (
          <div className="p-4">
            {narrowed ? (
              <AppEmptyState title="Nenhum pedido encontrado" description="Nenhum pedido da fila corresponde à busca e aos filtros escolhidos."
                action={<Button type="button" variant="outline" className="min-h-11" data-empty-cta="queue-filter" onClick={clear}>Limpar filtros</Button>} />
            ) : <AppEmptyState title="Nada a separar" description="Todos os pedidos abertos já foram enviados ou não há pedidos abertos." />}
          </div>
        ) : (
          <ul aria-busy={queue.isPlaceholderData} className={cn("min-w-0 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] transition-opacity", queue.isPlaceholderData && "opacity-60")}>
            {queue.data?.items.map(order => (
              <QueueRow key={order.id} order={order} saved={drafts.get(order.id)} today={today} timezone={timezone} selected={selectedId === order.id} onOpen={origin => onOpen(order.id, origin)} />
            ))}
          </ul>
        )}
        {(queue.data?.pages ?? 1) > 1 ? (
          <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas da fila" page={page} pages={queue.data?.pages ?? 1} busy={queue.isPlaceholderData} onPage={setPage} /></div>
        ) : null}
      </ReadState>
    </section>
  );
}
