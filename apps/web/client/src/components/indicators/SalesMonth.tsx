import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { AppEmptyState, AppSelect } from "@/components/app-system";
import { MonthNavigator } from "@/components/MonthNavigator";
import { Pager } from "@/components/commerce/Pager";
import { plural } from "@/components/purchases/purchase-rules";
import { orderCode } from "@/components/sales/SalesPortfolio";
import { Button } from "@/components/ui/button";
import { useExistingPage } from "@/hooks/useExistingPage";
import { organizationToday } from "@/lib/local-date-time";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ReadState, money } from "@/pages/CommercePages";
import type { SalesIndicator, SalesIndicatorRecord, SalesIndicators } from "@shared/commerce";
import { DailyBars } from "./DailyBars";
import { FigureFilter } from "./FigureFilter";
import { NO_CUSTOMER, comparison, indicatorOf, indicators, listText, monthName, percent, recordNote, sourceLabel } from "./indicator-rules";

const ALL = "all";
export const card = "min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]";
export type OriginTarget = { id: string; orderId: string; metric: SalesIndicator; month: string };
export const recordKey = (metric: SalesIndicator, id: string) => `${metric}:${id}`;

function RecordRow({ record, metric, currency, timezone, selected, onOpen }: {
  record: SalesIndicatorRecord; metric: SalesIndicator; currency: string; timezone: string | undefined; selected: boolean; onOpen: (origin: HTMLElement) => void;
}) {
  const note = recordNote(metric, record), source = sourceLabel(record.kind, record.pos);
  return (
    <li
      data-record={record.id}
      className={cn(
        "relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 transition-colors @xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_7.5rem]",
        selected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
      )}
    >
      <div className="min-w-0">
        <h3 className="min-w-0 text-[15px] font-semibold leading-snug">
          <button
            type="button" data-record-open={record.id} aria-haspopup="dialog" aria-current={selected || undefined} onClick={event => onOpen(event.currentTarget)} style={{ minHeight: 0 }}
            className="max-w-full break-words text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--ring)]"
          >
            {record.customer ?? NO_CUSTOMER}<span className="sr-only">, ver de onde vem este valor</span>
          </button>
        </h3>
        <p className="break-words text-[13px] text-[var(--text-secondary)]">{source} <span className="tabular-nums">{orderCode(record.orderId)}</span>, {formatOrganizationDate(record.at, timezone, "data indisponível", { day: "2-digit", month: "2-digit" })}</p>
      </div>
      <strong className="whitespace-nowrap text-right font-semibold tabular-nums @xl:order-1" style={{ color: record.cents < 0 ? "var(--danger)" : undefined }}>{money(record.cents, currency)}</strong>
      <p className="col-span-full min-w-0 text-[13px] text-[var(--text-secondary)] @xl:col-span-1" style={{ color: note.tone }}>{note.text}</p>
    </li>
  );
}

function TopProducts({ data }: { data: SalesIndicators }) {
  const stock = useModuleAvailable("estoque_produtos");
  const total = data.indicators.shipped.cents, first = data.topProducts[0]?.cents ?? 1;
  return (
    <section aria-label="Mais vendidos do mês" className={cn(card, "p-4")}>
      <h2 className="text-[15px] font-semibold">Mais vendidos do mês</h2>
      <p className="text-[13px] text-[var(--text-secondary)]">Pelo valor das peças enviadas, já com desconto.</p>
      {data.topProducts.length ? (
        <ol className="mt-3 space-y-3.5">
          {data.topProducts.map(product => (
            <li key={product.productId} className="min-w-0">
              <div className="flex min-w-0 justify-between gap-3 text-sm">
                {stock ? <Link href={`/inventory?product=${product.productId}`} className="min-w-0 break-words font-medium underline-offset-4 hover:underline">{product.name}<span className="sr-only">, ver no Estoque</span></Link> : <span className="min-w-0 break-words font-medium">{product.name}</span>}
                <strong className="shrink-0 font-semibold tabular-nums">{money(product.cents, data.currency)}</strong>
              </div>
              <div aria-hidden="true" className="my-1 h-1.5 overflow-hidden rounded-full bg-[var(--border-subtle)]"><span className="block h-full rounded-full bg-[var(--accent-primary)]" style={{ width: `${(product.cents / first) * 100}%` }} /></div>
              <p className="flex justify-between gap-3 text-[13px] tabular-nums text-[var(--text-secondary)]"><span>{percent((product.cents / Math.max(1, total)) * 100)} do total</span><span>{product.units.toLocaleString("pt-BR")} un.</span></p>
            </li>
          ))}
        </ol>
      ) : <p className="mt-3 text-sm">Nenhuma peça enviada neste mês com este filtro.</p>}
      <Button asChild variant="outline" className="mt-4 min-h-11 w-full"><Link href={`/sales-orders?view=abc&month=${data.month}`}>Abrir Curva ABC</Link></Button>
    </section>
  );
}

function Rules() {
  return (
    <details className={cn(card, "text-sm")}>
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-[15px] font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]">Como cada número é contado</summary>
      <dl className="space-y-3 px-4 pb-4">
        {indicators.map(item => <div key={item.key}><dt className="font-semibold">{item.label}</dt><dd className="text-[var(--text-secondary)]">{item.rule}</dd></div>)}
        <div><dt className="font-semibold">Mais vendidos e Curva ABC</dt><dd className="text-[var(--text-secondary)]">A Curva ABC conta pedidos concluídos, sem o desconto, e por isso pode ter outro total.</dd></div>
      </dl>
    </details>
  );
}

/** Vendas do mês: duas leituras (resumo agregado e uma página da lista). O detalhe só é lido quando alguém o abre. */
export function SalesMonth({ active, timezone, initialMonth, selected, onOpen, onReset, split }: {
  active: boolean;
  timezone: string | undefined;
  initialMonth: string | undefined;
  /** Registro aberto no detalhe. */
  selected: string | undefined;
  onOpen: (target: OriginTarget, origin: HTMLElement) => void;
  /** Outro número, mês, origem ou dia: o detalhe aberto deixa de fazer parte da lista. */
  onReset: () => void;
  /** Distribui a lista e a coluna do lado; com o detalhe aberto ele ocupa o lugar da coluna. */
  split: (main: ReactNode, rail: ReactNode) => ReactNode;
}) {
  const [picked, setPicked] = useState(initialMonth);
  const [metric, setMetric] = useState<SalesIndicator>("registered");
  const [channel, setChannel] = useState(ALL);
  const [day, setDay] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const currentMonth = organizationToday(timezone).slice(0, 7);
  const month = picked ?? currentMonth;
  const filter = { month: month || undefined, channel: channel === ALL ? undefined : (channel as "orders" | "pos") };
  const summary = trpc.commerce.salesIndicators.useQuery(filter, { ...transientReadOptions, enabled: active, placeholderData: previous => previous });
  const list = trpc.commerce.salesIndicatorRecords.useQuery({ ...filter, metric, day: day ?? undefined, page }, { ...transientReadOptions, enabled: active, placeholderData: previous => previous });
  useExistingPage(page, setPage, list);
  const choose = (change: () => void) => { change(); setPage(1); onReset(); };
  const data = summary.data;
  // O resumo anterior continua na tela enquanto o novo chega, mas nunca com o nome de outro mês.
  const stale = summary.isPlaceholderData;
  const { label } = indicatorOf(metric);
  const pickDay = (next: number | null) => choose(() => setDay(next));
  const narrowed = day !== null || channel !== ALL;
  const lastDay = !data ? 0 : data.today ? Number(data.today.slice(8)) : data.indicators[metric].days.length;

  const main = (
    <section aria-label="Vendas do mês" className={cn("@container", card)}>
      <div role="search" aria-label="Mês e origem das vendas" className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] p-3">
        <div className="min-w-0 max-sm:basis-full"><MonthNavigator compact label="Mês em análise" month={month} currentMonth={currentMonth} onChange={value => choose(() => { setPicked(value); setDay(null); })} /></div>
        <div className="min-w-0 basis-60 max-sm:basis-full">
          <AppSelect ariaLabel="Origem das vendas" value={channel} onValueChange={value => choose(() => setChannel(value))}
            options={[{ value: ALL, label: "Pedidos e PDV" }, { value: "orders", label: "Só pedidos" }, { value: "pos", label: "Só PDV" }]} />
        </div>
      </div>
      <FigureFilter
        label="Número em análise" failed={summary.isError} value={metric} onChange={key => choose(() => { setMetric(key); setDay(null); })}
        className={cn("grid-cols-2 @xl:grid-cols-4", stale && "opacity-60")}
        figures={indicators.map(item => {
          const own = data?.indicators[item.key], compared = own && comparison(item.key, own, data.previousMonth);
          return { ...item, value: own && money(own.cents, data.currency), detail: compared?.text, tone: compared?.tone };
        })}
      />
      <div className="border-t border-[var(--border-subtle)]">
        <ReadState query={summary}>
          {data ? <div aria-busy={stale} className={cn(stale && "opacity-60")}><DailyBars data={data} metric={metric} day={day} onDay={pickDay} /></div> : null}
        </ReadState>
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-[15px] font-semibold">{day ? `${label} no dia ${day}` : `${label} em ${month ? monthName(month) : ""}`}</h2>
          <p role="status" className="text-[13px] text-[var(--text-secondary)]">
            {list.isPlaceholderData ? "Atualizando a lista…" : list.data ? `${listText(metric, list.data, money(list.data.cents, list.data.currency))}${narrowed ? "" : `. Pedidos ${money(list.data.byOrigin.orders, list.data.currency)}, PDV ${money(list.data.byOrigin.pos, list.data.currency)}`}` : null}
          </p>
        </div>
        <div className="min-w-0 basis-40">
          <AppSelect ariaLabel="Dia da lista" value={day ? String(day) : ALL} onValueChange={value => pickDay(value === ALL ? null : Number(value))}
            options={[{ value: ALL, label: "Todo o mês" }, ...Array.from({ length: Math.max(lastDay, day ?? 0) }, (_, index) => ({ value: String(index + 1), label: `Dia ${index + 1}` }))]} />
        </div>
      </div>
      <ReadState query={list}>
        {list.data?.total === 0 ? (
          <div className="border-t border-[var(--border-subtle)] p-4">
            <AppEmptyState title="Nada para mostrar" description={`Nenhum registro forma este número ${day ? "neste dia" : "neste mês"}${channel === ALL ? "" : " com esta origem"}.`}
              action={narrowed ? <Button type="button" variant="outline" className="min-h-11" data-empty-cta="indicator-filter" onClick={() => choose(() => { setDay(null); setChannel(ALL); })}>Limpar filtros</Button> : undefined} />
          </div>
        ) : list.data ? (
          <ul aria-label={`Registros de ${label}`} aria-busy={list.isPlaceholderData} className={cn("min-w-0 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]", list.isPlaceholderData && "opacity-60")}>
            {list.data.items.map(record => (
              <RecordRow key={record.id} record={record} metric={metric} currency={list.data!.currency} timezone={timezone} selected={selected === recordKey(metric, record.id)}
                onOpen={origin => onOpen({ id: recordKey(metric, record.id), orderId: record.orderId, metric, month }, origin)} />
            ))}
          </ul>
        ) : null}
        {(list.data?.pages ?? 1) > 1 ? <div className="border-t border-[var(--border-subtle)] px-4 pb-4 pt-1"><Pager label="Páginas da lista" page={page} pages={list.data?.pages ?? 1} busy={list.isPlaceholderData} onPage={setPage} /></div> : null}
      </ReadState>
      {data?.otherCurrencyOrders ? <p className="border-t border-[var(--border-subtle)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">{plural(data.otherCurrencyOrders, "pedido em outra moeda fica", "pedidos em outra moeda ficam")} fora destes números.</p> : null}
    </section>
  );
  return <>{split(main, <div className={cn("grid min-w-0 gap-4", stale && "opacity-60")}>{data ? <TopProducts data={data} /> : null}<Rules /></div>)}</>;
}
