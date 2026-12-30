import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Figure<K extends string> = { key: K; label: ReactNode; color: string; value: string | undefined; detail: string | undefined; tone?: string };

/** Os números são o próprio filtro da lista abaixo. Valores longos quebram em vez de cortar. */
export function FigureFilter<K extends string>({ label, figures, value, failed, onChange, className }: {
  label: string;
  figures: readonly Figure<K>[];
  value: "" | K;
  failed: boolean;
  onChange: (value: K) => void;
  className: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("grid min-w-0 gap-1 p-2", className)}>
      {figures.map(figure => {
        const active = value === figure.key;
        return (
          <button
            key={figure.key}
            type="button"
            data-figure={figure.key}
            aria-pressed={active}
            onClick={() => onChange(figure.key)}
            className={cn(
              "flex min-h-16 min-w-0 flex-col rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] @3xl:px-3.5",
              active ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-elevated)]"
            )}
          >
            <span className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-secondary)]">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: figure.color }} />
              {figure.label}
            </span>
            <strong className={cn("block font-bold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere]", failed ? "text-sm" : "text-[19px] @3xl:text-[22px]", active && "text-[var(--nx-brand-text,var(--accent-primary))]")}>{failed ? "Indisponível" : figure.value ?? "—"}</strong>
            <span className="block min-h-5 text-[13px] text-[var(--text-secondary)]" style={{ color: failed ? undefined : figure.tone }}>{failed ? "" : figure.detail}</span>
          </button>
        );
      })}
    </div>
  );
}
