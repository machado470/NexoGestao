import type { ComponentType } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** Quick action button; the featured one carries the orange gradient. */
export function ActionTile({
  label,
  Icon,
  featured = false,
  compact = false,
  onClick,
}: {
  label: string;
  Icon: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  featured?: boolean;
  /** Pill form for wide cards (e.g. inside Luma on desktop). */
  compact?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className={cn(
        compact ? "min-h-11 whitespace-nowrap rounded-full px-3.5" : "min-h-12 min-w-0 rounded-xl px-2.5 sm:px-3",
        "flex items-center gap-2 border py-2 text-left text-[13px] font-medium transition-[filter,border-color] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:gap-2.5 sm:text-sm",
        featured
          ? "nexo-brand-gradient border-transparent text-[var(--nx-on-brand,#fff)] shadow-sm hover:brightness-110"
          : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))]"
      )}
    >
      <Icon aria-hidden="true" className={cn("size-[18px] shrink-0 stroke-[1.6]", !featured && "text-[var(--text-secondary)]")} />
      <span className={cn("leading-tight", compact ? "" : "min-w-0 flex-1 [overflow-wrap:break-word] [hyphens:auto]")}>{label}</span>
      {/* F2 · Lote 3: abaixo de 380 px a seta sai para o rótulo caber sem partir palavra ("Consul/tar"). */}
      {compact ? null : <ChevronRight aria-hidden="true" className={cn("size-3.5 shrink-0 max-[379px]:hidden", featured ? "opacity-90" : "text-[var(--text-muted)]")} />}
    </button>
  );
}
