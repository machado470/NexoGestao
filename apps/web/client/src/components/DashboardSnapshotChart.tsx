import { OperationalInnerCard } from "@/components/operational";

type SnapshotPoint = {
  label: string;
  value: number | null;
  display: string;
};

export function DashboardSnapshotChart({
  title,
  series,
}: {
  title: string;
  series: SnapshotPoint[];
}) {
  const scale = Math.max(1, ...series.map(({ value }) => Math.abs(value ?? 0)));

  return (
    <OperationalInnerCard className="min-w-0 bg-[var(--surface-elevated)] p-3 sm:p-4">
      <h4 className="text-sm font-semibold">{title}</h4>
      <ul aria-label={`Indicadores de ${title}`} className="mt-3 space-y-3">
        {series.map(({ label, value, display }) => (
          <li key={label}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
              <span className="text-[var(--text-secondary)]">{label}</span>
              <strong className="tabular-nums">{display}</strong>
            </div>
            {value !== null ? (
              <div aria-hidden="true" className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                <div
                  className={value < 0 ? "h-full rounded-full bg-[var(--danger)]" : "h-full rounded-full bg-[var(--accent-primary)]"}
                  style={{ width: `${Math.abs(value) / scale * 100}%` }}
                />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </OperationalInnerCard>
  );
}
