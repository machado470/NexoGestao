import { useState } from "react";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import type { SalesMonitor } from "@shared/commerce";
import { ReadState, money, muted, panel } from "./CommercePages";

const integer = new Intl.NumberFormat("pt-BR");
const pct = (value: number | null) =>
  value === null
    ? "sem base de comparação"
    : `${value > 0 ? "+" : ""}${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(value)}% vs. ontem no mesmo horário`;

function Tile({ label, value, detail, tv }: { label: string; value: string; detail: string; tv: boolean }) {
  const premiumSkin = isPremiumSkinEnabled();
  return (
    <div className={cn("min-w-0 rounded-xl border border-[var(--border-subtle)] p-3", premiumSkin && "space-y-2 bg-[var(--surface-elevated)] md:p-4")}>
      <p className={muted}>{label}</p>
      <p className={`sales-monitor-value text-2xl font-semibold tabular-nums ${tv || premiumSkin ? "break-words" : "truncate"}`}
        style={tv ? { fontSize: "clamp(1.5rem, 3vw, 3rem)" } : undefined}
        title={value}>
        {value}
      </p>
      <p className="text-xs text-[var(--text-muted)]">{detail}</p>
    </div>
  );
}

function HourlyChart({ data, tv }: { data: SalesMonitor; tv: boolean }) {
  const max = Math.max(1, ...data.hourly.flatMap(h => [h.todayRevenueCents, h.yesterdayRevenueCents]));
  const height = (value: number) => (value > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0);
  return (
    <figure className="sales-monitor-chart min-w-0 space-y-2">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">Faturamento por hora</span>
        <span className="flex flex-wrap gap-3" aria-label="Legenda">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-[var(--series-today)]" /> Hoje
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-[var(--series-yesterday)]" /> Ontem
          </span>
        </span>
      </figcaption>
      <div className="relative">
        <span className="absolute right-0 top-0 text-[10px] text-[var(--text-muted)]">{money(max, data.currency)}</span>
        <div className="sales-monitor-bars flex h-36 items-end gap-px border-b border-[var(--border-subtle)] pt-4" style={tv ? { height: "clamp(9rem, 30vh, 26rem)" } : undefined} role="list" aria-label="Faturamento por hora, hoje e ontem">
          {data.hourly.map(h => {
            const future = h.hour > data.currentHour;
            const label = `${String(h.hour).padStart(2, "0")}h: hoje ${future ? "ainda não ocorreu" : `${money(h.todayRevenueCents, data.currency)} em ${h.todayOrders} pedido(s)`}; ontem ${money(h.yesterdayRevenueCents, data.currency)} em ${h.yesterdayOrders} pedido(s)`;
            return (
              <div
                key={h.hour}
                role="listitem"
                tabIndex={0}
                aria-label={label}
                className="group relative flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-sm outline-none hover:bg-[var(--accent-soft)] focus-visible:bg-[var(--accent-soft)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                <span
                  aria-hidden="true"
                  className="w-1/2 max-w-2 rounded-t bg-[var(--series-today)]"
                  style={{ height: `${height(h.todayRevenueCents)}%` }}
                />
                <span
                  aria-hidden="true"
                  className="w-1/2 max-w-2 rounded-t bg-[var(--series-yesterday)]"
                  style={{ height: `${height(h.yesterdayRevenueCents)}%` }}
                />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-0 z-10 hidden w-44 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 text-xs text-[var(--text-primary,inherit)] shadow-md group-hover:block group-focus-visible:block ${h.hour < 6 ? "left-0" : h.hour > 17 ? "right-0" : "left-1/2 -translate-x-1/2"}`}
                >
                  <strong className="block">{String(h.hour).padStart(2, "0")}h</strong>
                  Hoje: {future ? "—" : `${money(h.todayRevenueCents, data.currency)} · ${h.todayOrders} ped.`}
                  <br />
                  Ontem: {money(h.yesterdayRevenueCents, data.currency)} · {h.yesterdayOrders} ped.
                </span>
              </div>
            );
          })}
        </div>
        <div aria-hidden="true" className="mt-1 flex justify-between text-[10px] text-[var(--text-muted)]">
          <span>0h</span>
          <span>6h</span>
          <span>12h</span>
          <span>18h</span>
          <span>23h</span>
        </div>
      </div>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2">Ver em tabela</summary>
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th scope="col" className="py-1">Hora</th>
                <th scope="col" className="py-1 text-right">Hoje</th>
                <th scope="col" className="py-1 text-right">Ontem</th>
              </tr>
            </thead>
            <tbody>
              {data.hourly.map(h => (
                <tr key={h.hour} className="border-t border-[var(--border-subtle)]">
                  <th scope="row" className="py-1 font-normal">{String(h.hour).padStart(2, "0")}h</th>
                  <td className="py-1 text-right tabular-nums">
                    {h.hour > data.currentHour ? "—" : money(h.todayRevenueCents, data.currency)}
                  </td>
                  <td className="py-1 text-right tabular-nums">{money(h.yesterdayRevenueCents, data.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** ECOM-14 — monitor de vendas do dia; com a aba aberta, atualiza a cada minuto e mostra a hora da última consulta. */
export function SalesMonitorSection({ active }: { active: boolean }) {
  const premiumSkin = isPremiumSkinEnabled();
  const [tvOpen, setTvOpen] = useState(false);
  const { timezone } = useOrganizationLocale();
  const monitor = trpc.commerce.salesMonitor.useQuery(undefined, {
    ...transientReadOptions,
    enabled: active,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const data = monitor.data;
  const updatedAt = data ? (
    <p className={muted} role="status">
      Atualizado às{" "}
      {formatOrganizationDate(data.generatedAt, timezone, "—", { timeStyle: "short" })} · atualiza a cada minuto
    </p>
  ) : null;
  const content = (
    <ReadState query={monitor}>
      {data ? (
        <>
          <div className={cn("grid grid-cols-1 gap-3 min-[420px]:grid-cols-2", premiumSkin ? "xl:grid-cols-4" : "lg:grid-cols-4")}>
            <Tile tv={tvOpen} label="Faturamento" value={money(data.today.revenueCents, data.currency)} detail={pct(data.comparison.revenuePct)} />
            <Tile tv={tvOpen} label="Pedidos" value={integer.format(data.today.orders)} detail={pct(data.comparison.ordersPct)} />
            <Tile
              tv={tvOpen}
              label="Ticket médio"
              value={data.today.averageTicketCents === null ? "—" : money(data.today.averageTicketCents, data.currency)}
              detail={data.today.averageTicketCents === null ? "sem pedidos hoje" : "por pedido"}
            />
            <Tile
              tv={tvOpen}
              label="Unidades vendidas"
              value={integer.format(data.today.units)}
              detail={`${data.today.identifiedBuyers} comprador(es) identificado(s) · ${data.today.anonymousOrders} sem cliente`}
            />
          </div>
          <HourlyChart data={data} tv={tvOpen} />
          <div className="grid gap-4 md:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <h3 className="text-sm font-medium">Mais vendidos hoje</h3>
              {data.topProducts.length ? (
                <ol className="space-y-1 text-sm">
                  {data.topProducts.map(p => (
                    <li key={p.productId} className="flex min-w-0 justify-between gap-2">
                      <span className="min-w-0 truncate" title={p.name}>
                        {p.rank}. {p.name} <span className="text-[var(--text-muted)]">· {p.units} un.</span>
                      </span>
                      <span className="tabular-nums">{money(p.revenueCents, data.currency)}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className={muted}>Nenhuma venda registrada hoje.</p>
              )}
            </div>
            <div className="min-w-0 space-y-1 text-sm">
              <h3 className="font-medium">Observações</h3>
              <p className={muted}>
                Devoluções hoje: {data.returnsToday.count} · crédito sugerido{" "}
                {money(data.returnsToday.creditCents, data.currency)} (não abatido acima).
              </p>
              {data.excludedOtherCurrencyOrders ? (
                <p className={muted}>{data.excludedOtherCurrencyOrders} pedido(s) em outra moeda fora do total.</p>
              ) : null}
              <p className={muted}>
                Origem: pedidos internos não cancelados. Indisponível nesta origem: {data.unavailable.join(", ")}.
              </p>
            </div>
          </div>
        </>
      ) : null}
    </ReadState>
  );

  return (
    <Dialog open={tvOpen} onOpenChange={setTvOpen}>
      <section aria-labelledby="monitor-title" className={`${panel} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="monitor-title" className="text-lg font-semibold">{premiumSkin ? "Monitor de vendas ao vivo" : "Vendas de hoje"}</h2>
            {premiumSkin ? <p className={muted}>Acompanhe os pedidos internos de hoje e compare com ontem.</p> : null}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {!tvOpen && updatedAt}
            {premiumSkin ? <Button type="button" variant="outline" disabled={monitor.isFetching} onClick={() => void monitor.refetch()}>{monitor.isFetching ? "Atualizando…" : "Atualizar"}</Button> : null}
            <DialogTrigger asChild>
              <Button variant="outline">Modo TV</Button>
            </DialogTrigger>
          </div>
        </div>
        {!tvOpen && content}
      </section>
      <DialogContent
        showCloseButton={false}
        aria-describedby="sales-monitor-tv-description"
        style={{ inset: 0, transform: "none", translate: "none", width: "100dvw", height: "100dvh", maxWidth: "none", maxHeight: "none", borderRadius: 0, borderWidth: 0 }}
        className="block space-y-6 overflow-y-auto p-4 sm:max-w-none sm:p-8 lg:p-12"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <DialogTitle className="text-2xl md:text-4xl">Vendas de hoje</DialogTitle>
            <DialogDescription id="sales-monitor-tv-description" className="sr-only">
              Indicadores do Monitor de Vendas em modo de apresentação.
            </DialogDescription>
            {tvOpen && updatedAt}
          </div>
          <DialogClose asChild>
            <Button variant="outline">Sair do modo TV</Button>
          </DialogClose>
        </div>
        {tvOpen && content}
      </DialogContent>
    </Dialog>
  );
}
