import type { CSSProperties, ReactNode } from "react";
import { Sparkline, isDrawableSeries } from "@/components/dashboard/DashboardCharts";
import { TrendCapsule, type TrendPolarity } from "./TrendCapsule";
import { cn } from "@/lib/utils";

export type MetricTone = "orange" | "purple" | "green" | "blue" | "red";
export const metricToneColor: Record<MetricTone, string> = {
  orange: "var(--nx-brand-text, var(--accent-primary))",
  purple: "var(--dash-purple, #b990ef)",
  green: "var(--success)",
  blue: "var(--info)",
  red: "var(--danger)",
};

export type MetricTrend = { changePct: number | null; polarity?: TrendPolarity; basis: string };

/**
 * Indicator card: icon in a soft coloured circle, title, value, variation capsule and a
 * curved minigraph at the bottom right. The minigraph has its own box (never overlays text);
 * without real history the corner stays empty — nothing is drawn.
 */
export function MetricCard({
  label,
  value,
  icon,
  tone,
  trend,
  note,
  noteTone = "neutral",
  series,
  seriesLabel,
  onOpen,
  wide = false,
  className,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  tone: MetricTone;
  /** Real comparison; omit when the indicator has no comparable base. */
  trend?: MetricTrend | null;
  /** Context shown when there is no trend ("hoje", "3 atrasadas"). */
  note?: string;
  noteTone?: "neutral" | "danger";
  series?: number[];
  seriesLabel?: string;
  onOpen: () => void;
  wide?: boolean;
  className?: string;
}) {
  const color = metricToneColor[tone];
  const unavailable = value === "Indisponível" || value === "…";
  const long = value.length > 9;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`${label}: ${value}. Ver detalhes`}
      style={{ "--metric": color } as CSSProperties}
      className={cn(
        "nexo-metric-card group relative flex min-h-[120px] min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3.5 text-left transition-[border-color,transform] duration-200 hover:border-[color-mix(in_srgb,var(--metric)_45%,var(--border-subtle))] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:p-4",
        wide && "col-span-2 lg:col-span-1",
        className
      )}
    >
      {/* F2 · Lote 3: abaixo de 380 px o ícone sobe e o rótulo ganha a largura toda — nada de palavra partida ("andament/o"). */}
      <span className="flex min-w-0 items-center gap-2.5 max-[379px]:flex-col max-[379px]:items-start max-[379px]:gap-1.5">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full [&_svg]:size-[18px] [&_svg]:stroke-[1.7]" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 17%, transparent)` }}>{icon}</span>
        <span className="min-w-0 text-[13px] leading-tight text-[var(--text-secondary)] [overflow-wrap:break-word] [hyphens:auto] sm:text-sm">{label}</span>
      </span>
      <strong className={cn("mt-2 block min-w-0 font-bold leading-none tracking-tight tabular-nums text-[var(--text-primary)] break-normal", long ? "text-[19px] min-[380px]:text-[21px] sm:text-2xl" : "text-[26px] min-[380px]:text-[28px]")}>
        {value}
      </strong>
      <span className="mt-auto flex min-w-0 items-end justify-between gap-2 pt-1.5">
        {unavailable ? (
          <span className="text-[11px] text-[var(--text-muted)]">sem dados</span>
        ) : trend ? (
          <TrendCapsule changePct={trend.changePct} polarity={trend.polarity} basis={trend.basis} size="sm" />
        ) : note ? (
          <span className={cn("min-w-0 rounded-full px-2 py-0.5 text-[11px] font-medium", noteTone === "danger" ? "bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] text-[var(--danger)]" : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]")}>{note}</span>
        ) : <span />}
        {isDrawableSeries(series) ? (
          <span className="-mb-1 block h-9 w-[55%] max-w-[9rem] shrink-0" title={seriesLabel}>
            <Sparkline values={series} color={color} className="block h-full w-full" />
          </span>
        ) : null}
      </span>
    </button>
  );
}
