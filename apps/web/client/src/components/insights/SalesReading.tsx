import { TrendCapsule } from "@/components/nexo-ui";
import { bestDay, comparableSales } from "@/lib/sales-comparison";
import { monthLabel } from "@/lib/month-nav";
import { FinanceComparison } from "@/pages/FinanceComparison";
import { money, muted, panel } from "@/pages/CommercePages";
import type { CommercialInsights } from "@shared/commerce";

/** Leitura do mês: só frases que repetem números da própria consulta, com a base de cada comparação. */
export function SalesReading({ data, previous, previousFailed }: { data: CommercialInsights; previous?: CommercialInsights; previousFailed: boolean }) {
  const comparable = previous && previous.currency === data.currency;
  const best = bestDay(data.daily);
  const classA = data.abc.classes.A, items = classA + data.abc.classes.B + data.abc.classes.C;
  return (
    <section aria-labelledby="reading-title" className={`${panel} space-y-4`}>
      <h2 id="reading-title" className="text-lg font-semibold">Leitura de {monthLabel(data.month)}</h2>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {([["registeredCents", "Vendas registradas"], ["shippedCents", "Vendas expedidas"]] as const).map(([key, label]) => {
          const result = comparable ? comparableSales(data.daily, previous.daily, key) : null;
          return (
            <div key={key} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-4">
              <p className={muted}>{label}</p>
              <p className="mt-1 break-words text-2xl font-bold tabular-nums">{money(key === "registeredCents" ? data.registered.totalCents : data.shipped.totalCents, data.currency)}</p>
              {result ? (
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
                  {result.changePct === null ? null : <TrendCapsule changePct={result.changePct} basis={result.running ? `mesmos ${result.days} dias` : "mês anterior"} size="sm" />}
                  <span className="min-w-0 break-words text-xs text-[var(--text-secondary)]">
                    {result.running ? `Hoje ainda em aberto. Nos primeiros ${result.days} dias de ${monthLabel(previous!.month)}` : `Em ${monthLabel(previous!.month)}`}: {money(result.before, data.currency)}
                    {result.shortened ? `. A comparação usa os primeiros ${result.days} dias dos dois meses.` : ""}
                  </span>
                </div>
              ) : (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">{previousFailed ? "Não foi possível consultar o mês anterior." : previous ? "Mês anterior em outra moeda: sem comparação." : "Consultando o mês anterior…"}</p>
              )}
            </div>
          );
        })}
      </div>
      <FinanceComparison currency={data.currency} items={[
        { label: "Registradas", cents: data.registered.totalCents, tone: "accent" },
        { label: "Expedidas", cents: data.shipped.totalCents, tone: "accent" },
        { label: "Recebidas", cents: data.received.totalCents, tone: "success" },
        { label: "Devolvidas", cents: data.returned.creditCents, tone: "danger" },
      ]} />
      <ul className="space-y-1.5 text-sm">
        {best && best.registeredCents ? <li>Dia com mais vendas registradas: <strong>dia {Number(best.date.slice(8))}</strong>, com {money(best.registeredCents, data.currency)} em {best.registeredOrders ?? 0} {best.registeredOrders === 1 ? "pedido" : "pedidos"}.</li> : null}
        {items ? <li><strong>{classA} de {items}</strong> produtos vendidos formam a classe A da curva ABC.</li> : null}
      </ul>
      <p className={muted}>Cada valor usa a própria data. Uma venda registrada neste mês pode ser expedida ou recebida em outro, por isso as barras não formam um funil exato.</p>
    </section>
  );
}
