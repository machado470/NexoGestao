import { cn } from "@/lib/utils";

/** Loading / error / empty states with one visual language for every premium card. */
export function StateBlock({
  kind,
  title,
  description,
  action,
  className,
}: {
  kind: "loading" | "error" | "empty";
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void };
  className?: string;
}) {
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={cn("nexo-state flex min-w-0 flex-col items-start gap-1 rounded-xl px-1 py-3 text-sm", className)}
    >
      {kind === "loading" ? (
        <span aria-hidden="true" className="mb-1 block h-2 w-24 animate-pulse rounded-full bg-[var(--surface-elevated)]" />
      ) : null}
      <p className={cn("font-medium", kind === "error" ? "text-[var(--text-primary)]" : "text-[var(--text-secondary)]")}>{title}</p>
      {description ? <p className="text-xs leading-relaxed text-[var(--text-muted)]">{description}</p> : null}
      {action ? (
        <button type="button" onClick={action.onClick} className="mt-1 min-h-11 rounded-lg px-1 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
