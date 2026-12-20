import { useId, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

/**
 * Segmented period selector (7 / 30 / 90 dias). A radio group with roving focus:
 * arrow keys move and select, as in a native radio set.
 */
export function PeriodSelector<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const name = useId();
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = options[(index + step + options.length) % options.length];
    onChange(next.value);
    (event.currentTarget.parentElement?.querySelector(`[data-value="${next.value}"]`) as HTMLButtonElement | null)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={cn("nexo-period flex min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1", className)}>
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            name={name}
            data-value={option.value}
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.value)}
            onKeyDown={event => onKeyDown(event, index)}
            className={cn(
              "min-h-10 min-w-0 flex-1 whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-[var(--ring)] min-[380px]:text-sm",
              active ? "nexo-brand-gradient text-[var(--nx-on-brand,#fff)] shadow-sm" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
