import { cn } from "@/lib/utils";

/** As contagens são o próprio filtro e valem para o recorte inteiro da busca. Escolher de novo a mesma volta para todas. */
export function SituationFilter<K extends string>({ label, all, options, counts, failed, value, onChange }: {
  label: string;
  /** Nome e total do recorte sem situação. */
  all: { label: string; count: number | undefined };
  options: readonly { key: K; label: string; color: string }[];
  counts: Partial<Record<K, number>> | undefined;
  failed: boolean;
  value: "" | K;
  onChange: (value: "" | K) => void;
}) {
  const shown = (count: number | undefined) => (failed ? "Indisponível" : count === undefined ? "—" : count.toLocaleString("pt-BR"));
  return (
    <div role="group" aria-label={label} className="flex min-w-0 gap-1 overflow-x-auto p-2 [scrollbar-width:none] sm:grid sm:auto-cols-fr sm:grid-flow-col">
      {[{ key: "" as const, label: all.label, color: "var(--text-primary)", count: all.count }, ...options.map(option => ({ ...option, count: counts?.[option.key] }))].map(option => {
        const active = value === option.key;
        return (
          <button
            key={option.key || "all"}
            type="button"
            data-situation={option.key || "all"}
            aria-pressed={active}
            onClick={() => onChange(active ? "" : option.key)}
            className={cn(
              "flex min-h-14 shrink-0 flex-col justify-center rounded-xl px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-w-0 sm:shrink sm:px-4",
              active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
            )}
          >
            <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[var(--text-secondary)]">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />
              {option.label}
            </span>
            <strong className={cn("tabular-nums leading-tight tracking-tight", failed ? "text-sm" : "text-2xl sm:text-[28px]", active && "text-[var(--nx-brand-text,var(--accent-primary))]")}>{shown(option.count)}</strong>
          </button>
        );
      })}
    </div>
  );
}
