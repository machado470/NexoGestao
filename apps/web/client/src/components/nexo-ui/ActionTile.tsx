import type { ComponentType } from "react";
import { cn } from "@/lib/utils";

/** Dashboard quick action: one compact icon tile for every screen size. */
export function ActionTile({
  label,
  Icon,
  featured = false,
  onClick,
}: {
  label: string;
  Icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  featured?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className={cn(
        "flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border px-1.5 py-2 text-center text-xs font-medium transition-[filter,border-color] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
        featured
          ? "nexo-brand-gradient border-transparent text-[var(--nx-on-brand,#fff)] shadow-sm hover:brightness-110"
          : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))]"
      )}
    >
      <Icon aria-hidden="true" className={cn("size-[18px] shrink-0 stroke-[1.6]", !featured && "text-[var(--nx-brand-text,var(--accent-primary))]")} />
      <span className="min-w-0 leading-tight [overflow-wrap:break-word] [hyphens:auto]">{label}</span>
    </button>
  );
}
