import { useRef, type KeyboardEvent } from "react";
import type { SalesIndicator, SalesIndicators } from "@shared/commerce";
import { cn } from "@/lib/utils";
import { money } from "@/pages/CommercePages";
import { bestDay, indicatorOf, monthName } from "./indicator-rules";

/** Um gráfico para o número escolhido. Tocar em um dia filtra a lista; setas percorrem os dias no teclado. */
export function DailyBars({ data, metric, day, onDay }: { data: SalesIndicators; metric: SalesIndicator; day: number | null; onDay: (day: number | null) => void }) {
  const { label, color } = indicatorOf(metric);
  const group = useRef<HTMLDivElement | null>(null);
  const { days, records, refunds } = data.indicators[metric];
  const scale = Math.max(1, ...days.flatMap(item => [Math.abs(item.cents ?? 0), Math.max(0, item.previousCents ?? 0)]));
  const best = bestDay(days);
  const elapsed = data.today ? Number(data.today.slice(8)) : days.length;
  const previous = monthName(data.previousMonth);
  const negative = days.some(item => (item.cents ?? 0) < 0);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = ({ ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: elapsed - 1 } as Record<string, number | undefined>)[event.key];
    if (next === undefined || next < 0 || next >= elapsed) return;
    event.preventDefault();
    group.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  };
  return (
    <figure aria-label={`${label} por dia`} className="min-w-0 px-4 py-3.5">
      <figcaption className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-[15px] font-semibold">{label} por dia</h2>
        <span className="text-[13px] text-[var(--text-secondary)]">
          Traço: mesmo dia de {previous}{data.comparedDays && data.today && data.comparedDays < elapsed ? `. Comparação até o dia ${data.comparedDays}` : ""}{negative ? ". Vermelho: mais estornos que recebimentos" : ""}
        </span>
      </figcaption>
      <div ref={group} role="group" aria-label={`Dias de ${monthName(data.month)}`} className="mt-3 grid h-32 gap-0.5 border-b border-[var(--border-strong,var(--text-muted))] @3xl:h-44 @3xl:gap-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((item, index) => {
          const number = index + 1, future = item.cents === null, value = item.cents ?? 0, active = day === number;
          return (
            <button
              key={item.date}
              type="button"
              data-day={number}
              disabled={future}
              aria-pressed={active}
              tabIndex={(day ?? elapsed) === number ? 0 : -1}
              title={`Dia ${number}: ${future ? "ainda não ocorreu" : money(value, data.currency)}`}
              aria-label={`Dia ${number}${future ? ", ainda não ocorreu" : `: ${money(value, data.currency)}`}${item.previousCents === null ? "" : `. Em ${previous}: ${money(item.previousCents, data.currency)}`}`}
              onClick={() => onDay(active ? null : number)}
              onKeyDown={event => onKeyDown(event, index)}
              style={{ minHeight: 0 }}
              className={cn("relative flex h-full min-w-0 items-end rounded-t-[3px] p-0 focus-visible:outline-2 focus-visible:outline-[var(--ring)]", active ? "bg-[var(--accent-soft)]" : !future && "hover:bg-[var(--surface-elevated)]")}
            >
              {value ? <span aria-hidden="true" className={cn("block w-full rounded-t-[3px]", day && !active && "opacity-40")} style={{ height: `${Math.max(1.5, (Math.abs(value) / scale) * 100)}%`, backgroundColor: value < 0 ? "var(--danger)" : color }} /> : null}
              {(item.previousCents ?? 0) > 0 ? <span aria-hidden="true" className="absolute inset-x-0 h-0.5 bg-[var(--text-primary)]" style={{ bottom: `calc(${(item.previousCents! / scale) * 100}% - 1px)` }} /> : null}
            </button>
          );
        })}
      </div>
      <p aria-hidden="true" className="mt-1 flex justify-between text-[13px] tabular-nums text-[var(--text-secondary)]"><span>1</span><span>{Math.ceil(days.length / 2)}</span><span>{days.length}</span></p>
      <p className="mt-1.5 text-[13px] text-[var(--text-secondary)]">
        {best ? `Melhor dia: ${best.day}, com ${money(best.cents, data.currency)}.${data.today ? " Hoje ainda está em aberto." : ""}` : records + refunds ? "Nenhum dia com saldo positivo." : "Nada neste mês com este filtro."}
      </p>
    </figure>
  );
}
