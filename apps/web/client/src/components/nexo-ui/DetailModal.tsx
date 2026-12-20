import type { CSSProperties, ReactNode } from "react";
import { ExternalLink, X } from "lucide-react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * Detail window over the page (indicators, alerts, quick consultations).
 * Radix Dialog gives focus trap, Esc, focus return and scroll lock without
 * resetting the page scroll, so closing keeps the user where they were.
 * Visual: blurred dark backdrop, graphite window, round corners, X at top right.
 */
export function DetailModal({
  open,
  onOpenChange,
  title,
  description,
  icon,
  color = "var(--accent-primary)",
  children,
  moduleAction,
  onCloseAutoFocus,
  size = "md",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Screen-reader description of what the window shows. */
  description: string;
  icon?: ReactNode;
  color?: string;
  children: ReactNode;
  /** "Acessar módulo completo": shown only when the user can open the module. */
  moduleAction?: { label?: string; onClick: () => void } | null;
  /** Optional restoration for programmatically opened dialogs with no DialogTrigger. */
  onCloseAutoFocus?: (event: Event) => void;
  size?: "md" | "lg";
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={onCloseAutoFocus}
        style={{ "--detail": color } as CSSProperties}
        className={cn(
          "nexo-detail-modal flex max-h-[min(88dvh,46rem)] flex-col gap-0 overflow-hidden rounded-[1.25rem] border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-0 text-[var(--text-primary)] shadow-2xl",
          size === "lg" ? "sm:max-w-2xl" : "sm:max-w-md"
        )}
      >
        <div className="flex min-w-0 items-center gap-3 px-5 pt-5">
          {icon ? (
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full [&_svg]:size-[22px] [&_svg]:stroke-[1.6]" style={{ color, backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)` }}>{icon}</span>
          ) : null}
          <DialogTitle className="min-w-0 flex-1 text-lg font-semibold leading-tight tracking-tight">{title}</DialogTitle>
          <DialogClose className="grid size-11 shrink-0 place-items-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-elevated)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]" aria-label="Fechar">
            <X className="size-5" />
          </DialogClose>
        </div>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-4">{children}</div>
        {moduleAction ? (
          <div className="border-t border-[var(--border-subtle)] px-5 py-4">
            <button
              type="button"
              onClick={moduleAction.onClick}
              className="nexo-brand-gradient flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold text-[var(--nx-on-brand,#fff)] shadow-sm transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              <ExternalLink aria-hidden="true" className="size-[18px]" />
              {moduleAction.label ?? "Acessar módulo completo"}
            </button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Label/value row used inside detail windows. */
export function DetailRow({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3 py-2.5">
      <span className="min-w-0 text-sm text-[var(--text-secondary)]">
        {label}
        {hint ? <span className="mt-0.5 block text-[11px] text-[var(--text-muted)]">{hint}</span> : null}
      </span>
      <strong className="shrink-0 text-right text-sm font-semibold tabular-nums">{value}</strong>
    </div>
  );
}
