import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Card shell of the Dashboard Original: compact surface, soft border,
 * orange line icon + title and an optional control on the right.
 * Replaces the generic AppSectionBlock (divider + muted heading) on the dashboard only.
 */
export function DashboardCard({
  title,
  icon,
  action,
  children,
  className,
  bodyClassName,
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("nexo-dash-card min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4", className)}>
      <div className="flex min-h-9 min-w-0 items-center justify-between gap-3">
        <h2 id={id} className="flex min-w-0 items-center gap-2.5 text-[17px] font-semibold leading-tight tracking-tight text-[var(--text-primary)]">
          {icon ? <span aria-hidden="true" className="grid shrink-0 place-items-center text-[var(--nx-brand-text,var(--accent-primary))] [&_svg]:size-5 [&_svg]:stroke-[1.75]">{icon}</span> : null}
          <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
        </h2>
        {action ? <div className="flex shrink-0 items-center">{action}</div> : null}
      </div>
      <div className={cn("mt-3 min-w-0", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Compact pill select used in card headers ("30 dias", "Este mês"). */
export const dashboardPillSelectClass =
  "min-h-11 appearance-none rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] py-1.5 pl-3 pr-8 text-sm font-medium text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]";
