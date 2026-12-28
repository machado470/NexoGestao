import { useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { AppFiltersBar } from "@/components/internal-page-system";
import type { CommercialInsights } from "@shared/commerce";
import { ReadState, Workspace, money, muted, panel } from "./CommercePages";
import { StockAgingSection } from "./StockAgingSection";
import { ChartNoAxesColumn } from "lucide-react";
import { MonthNavigator } from "@/components/MonthNavigator";
import { SalesReading } from "@/components/insights/SalesReading";
import { organizationToday } from "@/lib/local-date-time";
import { monthLabel, shiftMonth } from "@/lib/month-nav";

const count = new Intl.NumberFormat("pt-BR");
const linkClass =
  "inline-flex min-h-11 items-center text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

export function FlowTile({
  title,
  value,
  detail,
  definition,
}: {
  title: string;
  value: string;
  detail: string;
  definition: string;
}) {
  return (
    <article className={cn("flex min-w-0 flex-col gap-1 rounded-xl border border-[var(--border-subtle)] p-4", isPremiumSkinEnabled() && "md:gap-2 md:bg-[var(--surface-elevated)] md:p-5")}>
      <h3 className={muted}>{title}</h3>
      <p className={cn("text-2xl font-semibold tabular-nums", isPremiumSkinEnabled() ? "break-words [overflow-wrap:anywhere]" : "truncate")} title={value}>
        {value}
      </p>
      <p className="text-sm">{detail}</p>
      <p className="mt-auto pt-2 text-xs text-[var(--text-muted)]">{definition}</p>
    </article>
  );
}

function DailyChart({ data }: { data: CommercialInsights }) {
  const values = data.daily.flatMap(d => [d.registeredCents ?? 0, d.shippedCents ?? 0]);
  const max = Math.max(...values, 0);
  const height = (value: number | null) => (value && max ? Math.max(2, Math.round((value / max) * 100)) : 0);
  const day = (date: string) => Number(date.slice(8));
  const hasData = max > 0;
  return (
    <figure className="commerce-chart min-w-0 space-y-2">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">Registradas × expedidas por dia</span>
        <span className="flex flex-wrap gap-3" aria-label="Legenda">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-[var(--series-a)]" /> Registradas
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-[var(--series-b)]" /> Expedidas
          </span>
        </span>
      </figcaption>
      {!hasData ? (
        <p className={`${muted} rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center`}>
          Sem pedidos registrados ou expedidos neste mês. Nenhum valor foi estimado.
        </p>
      ) : (
        <div className="relative">
          <span className="absolute right-0 top-0 text-[10px] text-[var(--text-muted)]">{money(max, data.currency)}</span>
          <div
            className={cn("flex h-40 items-end gap-px border-b border-[var(--border-subtle)] pt-4", isPremiumSkinEnabled() && "md:h-64 md:gap-1")}
            role="list"
            aria-label="Valores diários registrados e expedidos"
          >
            {data.daily.map(d => {
              const future = d.registeredCents === null;
              const label = future
                ? `Dia ${day(d.date)}: ainda não ocorreu`
                : `Dia ${day(d.date)}: registradas ${money(d.registeredCents, data.currency)} em ${d.registeredOrders} pedido(s); expedidas ${money(d.shippedCents, data.currency)} em ${d.shippedOrders} pedido(s)`;
              return (
                <div
                  key={d.date}
                  role="listitem"
                  tabIndex={0}
                  aria-label={label}
                  className="group relative flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-sm outline-none hover:bg-[var(--accent-soft)] focus-visible:bg-[var(--accent-soft)] focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                >
                  <span aria-hidden="true" className="w-1/2 max-w-2 rounded-t bg-[var(--series-a)]" style={{ height: `${height(d.registeredCents)}%` }} />
                  <span aria-hidden="true" className="w-1/2 max-w-2 rounded-t bg-[var(--series-b)]" style={{ height: `${height(d.shippedCents)}%` }} />
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute top-0 z-10 hidden w-48 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 text-xs shadow-md group-hover:block group-focus-visible:block ${day(d.date) <= 8 ? "left-0" : day(d.date) >= 23 ? "right-0" : "left-1/2 -translate-x-1/2"}`}
                  >
                    <strong className="block">Dia {day(d.date)}</strong>
                    {future ? (
                      "Ainda não ocorreu"
                    ) : (
                      <>
                        Registradas: {money(d.registeredCents, data.currency)} · {d.registeredOrders} ped.
                        <br />
                        Expedidas: {money(d.shippedCents, data.currency)} · {d.shippedOrders} ped.
                      </>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
          <div aria-hidden="true" className="mt-1 flex justify-between text-[10px] text-[var(--text-muted)]">
            <span>1</span>
            <span>{Math.ceil(data.daily.length / 2)}</span>
            <span>{data.daily.length}</span>
          </div>
        </div>
      )}
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2">Ver em tabela</summary>
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th scope="col" className="py-1">Dia</th>
                <th scope="col" className="py-1 text-right">Registradas</th>
                <th scope="col" className="py-1 text-right">Expedidas</th>
              </tr>
            </thead>
            <tbody>
              {data.daily.map(d => (
                <tr key={d.date} className="border-t border-[var(--border-subtle)]">
                  <th scope="row" className="py-1 font-normal">{day(d.date)}</th>
                  <td className="py-1 text-right tabular-nums">
                    {d.registeredCents === null ? "—" : money(d.registeredCents, data.currency)}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {d.shippedCents === null ? "—" : money(d.shippedCents, data.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/**
 * ECOM-16 — Indicadores comerciais (prévia para aprovação visual do proprietário).
 * Não substitui nem altera o Dashboard executivo; todos os números vêm de GET /commerce/insights.
 */
export function CommercialInsightsPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { timezone } = useOrganizationLocale();
  const [month, setMonth] = useState("");
  const insights = trpc.commerce.insights.useQuery({ month: month || undefined }, transientReadOptions);
  const data = insights.data;
  const shownMonth = month || data?.month || "";
  const previousMonth = shownMonth ? shiftMonth(shownMonth, -1) : "";
  const previous = trpc.commerce.insights.useQuery({ month: previousMonth }, { ...transientReadOptions, enabled: premiumSkin && Boolean(previousMonth) });
  return (
    <Workspace
      title="Indicadores comerciais"
      station={<ChartNoAxesColumn className="size-5" />}
      description="O caminho da venda no mês: registrada, expedida, recebida e devolvida, cada uma pela própria data."
    >
      {premiumSkin ? null : <p
        role="note"
        className="rounded-xl border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-4 py-3 text-sm"
      >
        <strong>Prévia para aprovação visual.</strong> Esta página não altera o Dashboard executivo. Os números
        são reais da sua empresa; métricas sem origem disponível aparecem como indisponíveis.
      </p>}
      <AppFiltersBar>
        {premiumSkin ? <MonthNavigator label="Mês em análise" month={shownMonth} currentMonth={organizationToday(timezone).slice(0, 7)} onChange={setMonth} /> : <label className="grid min-w-0 gap-2 text-sm font-medium">
          <span>Mês (vazio = mês atual)</span>
          <Input type="month" value={month} onChange={e => setMonth(e.target.value)} />
        </label>}
        {premiumSkin ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={insights.isFetching} onClick={() => void insights.refetch()}>{insights.isFetching ? "Atualizando…" : "Atualizar indicadores"}</Button>
            {month ? <Button type="button" variant="ghost" onClick={() => setMonth("")}>Voltar ao mês atual</Button> : null}
          </div>
        ) : null}
      </AppFiltersBar>
      <ReadState query={insights}>
        {data ? (
          <>
            {premiumSkin ? <SalesReading data={data} previous={previous.data} previousFailed={previous.isError} /> : null}
            <section aria-labelledby="flow-title" className={`${panel} space-y-4`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="flow-title" className="text-lg font-semibold">
                  Ciclo de vendas · {monthLabel(data.month)}
                </h2>
                <p className={muted}>
                  Consultado às {formatOrganizationDate(data.generatedAt, timezone, "—", { timeStyle: "short" })} ·{" "}
                  {data.timezone}
                </p>
              </div>
              <div className={cn("grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4", premiumSkin && "md:gap-4")}>
                <FlowTile
                  title="Registradas"
                  value={money(data.registered.totalCents, data.currency)}
                  detail={`${count.format(data.registered.orders)} pedido(s) · ${count.format(data.canceled.orders)} cancelado(s) (${money(data.canceled.totalCents, data.currency)})`}
                  definition={data.definitions.registered}
                />
                <FlowTile
                  title="Expedidas"
                  value={money(data.shipped.totalCents, data.currency)}
                  detail={`${count.format(data.shipped.orders)} pedido(s) concluído(s) · ${count.format(data.shipped.units)} unidade(s) · ${count.format(data.shipments.shipments)} envio(s) no mês com ${count.format(data.shipments.units)} un.`}
                  definition={data.definitions.shipped}
                />
                <FlowTile
                  title="Recebidas"
                  value={money(data.received.totalCents, data.currency)}
                  detail={`${count.format(data.received.payments)} pagamento(s) · estornos ${money(data.received.refundedCents, data.currency)}`}
                  definition={data.definitions.received}
                />
                <FlowTile
                  title="Devolvidas"
                  value={money(data.returned.creditCents, data.currency)}
                  detail={`${count.format(data.returned.returns)} devolução(ões) · ${data.returned.sellableUnits} vendável(is), ${data.returned.damagedUnits} avariada(s)`}
                  definition={data.definitions.returned}
                />
              </div>
              <div className={cn("min-w-0", premiumSkin && "md:rounded-xl md:border md:border-[var(--border-subtle)] md:bg-[var(--surface-elevated)] md:p-4")}>
                <DailyChart data={data} />
              </div>
            </section>
            <div className={cn("grid gap-4", premiumSkin ? "xl:grid-cols-2 xl:items-start" : "lg:grid-cols-2")}>
              <section aria-labelledby="stock-title" className={`${panel} space-y-3`}>
                <h2 id="stock-title" className="text-lg font-semibold">
                  Estoque agora
                </h2>
                <dl className="grid grid-cols-1 gap-3 text-sm min-[420px]:grid-cols-2">
                  <div>
                    <dt className={muted}>Vendável ao custo</dt>
                    <dd className="text-xl font-semibold tabular-nums">{money(data.stock.sellableValueCents, data.currency)}</dd>
                  </div>
                  <div>
                    <dt className={muted}>Avariado ao custo</dt>
                    <dd className="text-xl font-semibold tabular-nums">{money(data.stock.damagedValueCents, data.currency)}</dd>
                  </div>
                  <div>
                    <dt className={muted}>Unidades reservadas</dt>
                    <dd className="tabular-nums">{count.format(data.stock.reservedUnits)}</dd>
                  </div>
                  <div>
                    <dt className={muted}>Unidades avariadas</dt>
                    <dd className="tabular-nums">{count.format(data.stock.damagedUnits)}</dd>
                  </div>
                </dl>
                <p className="text-sm">
                  {data.stock.belowMinimum
                    ? `${data.stock.belowMinimum} de ${data.stock.products} produto(s) com disponível abaixo do mínimo.`
                    : `Nenhum dos ${data.stock.products} produto(s) está abaixo do mínimo.`}{" "}
                  <Link href="/inventory?view=radar" className={linkClass}>
                    Ver reposição no Estoque
                  </Link>
                </p>
                <p className="text-xs text-[var(--text-muted)]">{data.definitions.stock}</p>
                <p className="text-sm">
                  Compras recebidas no mês: {money(data.purchasesReceived.valueCents, data.currency)} em{" "}
                  {data.purchasesReceived.receipts} recebimento(s).{" "}
                  <Link href="/purchases" className={linkClass}>
                    Abrir Compras
                  </Link>
                </p>
              </section>
              <section aria-labelledby="abc-summary-title" className={`${panel} space-y-3`}>
                <h2 id="abc-summary-title" className="text-lg font-semibold">
                  Curva ABC do mês
                </h2>
                <p className={muted}>
                  Faturamento de itens expedidos, líquido de devoluções: {money(data.abc.totalCents, data.currency)}.
                  Classes: A {data.abc.classes.A} · B {data.abc.classes.B} · C {data.abc.classes.C}.
                </p>
                {data.abc.top.length ? (
                  <ol className={cn("space-y-1 text-sm", premiumSkin && "md:space-y-2")}>
                    {data.abc.top.map(row => (
                      <li key={row.productId} className={cn("flex min-w-0 justify-between gap-2", premiumSkin && "md:rounded-lg md:border md:border-[var(--border-subtle)] md:p-3")}>
                        <span className={cn("min-w-0", premiumSkin ? "break-words" : "truncate")} title={row.name}>
                          <strong className="mr-1">{row.abcClass}</strong>
                          {row.name}
                        </span>
                        <span className="shrink-0 tabular-nums">{row.sharePct}%</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className={muted}>Sem vendas expedidas no mês.</p>
                )}
                <Link href={`/sales-orders?view=abc&month=${encodeURIComponent(data.month)}`} className={linkClass}>
                  Ver curva completa e pedidos
                </Link>
              </section>
            </div>
            <p className={muted}>
              {data.excludedOtherCurrencyOrders
                ? `${data.excludedOtherCurrencyOrders} pedido(s) em outra moeda fora dos totais. `
                : ""}
              Indisponível nesta versão: {data.unavailable.join(", ")}.
            </p>
          </>
        ) : null}
      </ReadState>
      <StockAgingSection />
    </Workspace>
  );
}
