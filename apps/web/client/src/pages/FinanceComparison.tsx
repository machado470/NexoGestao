import { formatRecordedMoney } from "@/lib/organization-locale";

type ComparisonItem = { label: string; cents: number | null | undefined; tone: "success" | "danger" | "accent" };

/** Comparative bars share one scale; unknown or negative amounts remain text-only. */
export function comparisonWidths(values: readonly (number | null | undefined)[]): number[] | null {
  if (!values.length || values.some(v => typeof v !== "number" || !Number.isSafeInteger(v) || v < 0)) return null;
  const max = Math.max(...values as number[]);
  return max > 0 ? values.map(v => (v as number) / max * 100) : values.map(() => 0);
}

export function FinanceComparison({ currency, items }: { currency?: string; items: readonly ComparisonItem[] }) {
  const widths = currency && /^[A-Za-z]{3}$/.test(currency) ? comparisonWidths(items.map(i => i.cents)) : null;
  const colors = {success: "var(--success)", danger: "var(--danger)", accent: "var(--accent-primary)"};
  return <dl className="min-w-0 space-y-2 text-sm">
    {items.map((item, index) => <div key={item.label} className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1"><dt className="text-[var(--text-secondary)]">{item.label}</dt><dd className="break-words font-medium tabular-nums">{formatRecordedMoney(item.cents, currency)}</dd></div>
      {widths && <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-base)]"><div className="h-full rounded-full" style={{width: widths[index] + "%", backgroundColor: colors[item.tone]}} /></div>}
    </div>)}
  </dl>;
}
