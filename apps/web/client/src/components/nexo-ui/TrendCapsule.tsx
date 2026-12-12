import { Minus, TriangleIcon } from "./icons";
import { cn } from "@/lib/utils";

/**
 * Variation capsule (▲ 12% / ▼ 4% / — ). Colour expresses whether the change is an
 * improvement, not only its sign: for "lower-is-better" indicators (overdue orders,
 * failures) a rise is shown in red. Without a comparable base it renders a neutral
 * "—" with an explicit screen-reader text, never a made-up percentage.
 */
export type TrendPolarity = "higher-is-better" | "lower-is-better" | "neutral";
export type TrendTone = "positive" | "negative" | "neutral";

export function trendTone(changePct: number | null | undefined, polarity: TrendPolarity = "higher-is-better"): TrendTone {
  if (typeof changePct !== "number" || !Number.isFinite(changePct) || changePct === 0 || polarity === "neutral") return "neutral";
  const up = changePct > 0;
  return (polarity === "higher-is-better" ? up : !up) ? "positive" : "negative";
}

export function formatTrend(changePct: number) {
  const abs = Math.abs(changePct);
  return `${abs.toLocaleString("pt-BR", { maximumFractionDigits: abs >= 10 ? 0 : 1 })}%`;
}

const toneClass: Record<TrendTone, string> = {
  positive: "text-[var(--success)] bg-[color-mix(in_srgb,var(--success)_16%,transparent)]",
  negative: "text-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_16%,transparent)]",
  neutral: "text-[var(--text-secondary)] bg-[var(--surface-elevated)]",
};

export function TrendCapsule({
  changePct,
  polarity = "higher-is-better",
  basis,
  size = "md",
  className,
}: {
  changePct: number | null | undefined;
  polarity?: TrendPolarity;
  /** Plain-language comparison base for screen readers ("vs. ontem até o mesmo horário"). */
  basis?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const hasValue = typeof changePct === "number" && Number.isFinite(changePct);
  const tone = trendTone(changePct, polarity);
  const label = !hasValue
    ? "Sem base comparável"
    : changePct === 0
      ? "Sem variação"
      : `${changePct > 0 ? "Aumento" : "Queda"} de ${formatTrend(changePct)}${tone === "positive" ? ", melhora" : tone === "negative" ? ", piora" : ""}`;
  return (
    <span
      data-tone={tone}
      className={cn(
        "nexo-trend inline-flex shrink-0 items-center gap-1 rounded-full font-semibold tabular-nums",
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
        toneClass[tone],
        className
      )}
    >
      {hasValue && changePct !== 0 ? (
        <TriangleIcon aria-hidden="true" className={cn("size-2.5 fill-current", changePct < 0 && "rotate-180")} />
      ) : (
        <Minus aria-hidden="true" className="size-3" />
      )}
      <span aria-hidden="true">{hasValue && changePct !== 0 ? formatTrend(changePct) : hasValue ? "0%" : "—"}</span>
      <span className="sr-only">{label}{basis ? ` ${basis}` : ""}</span>
    </span>
  );
}
