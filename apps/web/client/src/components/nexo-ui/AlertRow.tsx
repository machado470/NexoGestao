import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

export type AlertSeverity = "danger" | "warning" | "info";
const severityColor: Record<AlertSeverity, string> = { danger: "var(--danger)", warning: "var(--warning)", info: "var(--info)" };

/** One operation alert: category icon, title, description, real count and a chevron. */
export function AlertRow({
  icon,
  title,
  description,
  count,
  severity,
  onOpen,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  count: number;
  severity: AlertSeverity;
  onOpen: () => void;
}) {
  const color = severityColor[severity];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`${title}: ${count}. ${description} Ver detalhes`}
      className="flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl px-1.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
    >
      <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full [&_svg]:size-5 [&_svg]:stroke-[1.7]" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)` }}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-tight text-[var(--text-primary)]">{title}</span>
        <span className="mt-0.5 block text-xs leading-snug text-[var(--text-secondary)]">{description}</span>
      </span>
      <span aria-hidden="true" className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full px-1.5 text-xs font-bold tabular-nums" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)` }}>{count}</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
    </button>
  );
}
