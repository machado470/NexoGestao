import { useId, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Tabs in the premium segmented style (WAI-ARIA tabs: arrow keys, Home/End).
 * Returns the tab list; the caller renders the active panel with `panelProps(key)`.
 */
export function useSegmentedTabsIds(prefix = "tabs") {
  const id = useId().replace(/:/g, "");
  return {
    tabId: (key: string) => `${prefix}-${id}-tab-${key}`,
    panelId: (key: string) => `${prefix}-${id}-panel-${key}`,
  };
}

export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  ids,
  className,
}: {
  tabs: readonly { key: T; label: ReactNode; badge?: ReactNode }[];
  value: T;
  onChange: (key: T) => void;
  label: string;
  ids: { tabId: (key: string) => string; panelId: (key: string) => string };
  className?: string;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    onChange(tabs[next].key);
    (document.getElementById(ids.tabId(tabs[next].key)) as HTMLButtonElement | null)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={cn("nexo-segmented flex min-w-0 gap-1 overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1 [scrollbar-width:none]", className)}>
      {tabs.map((tab, index) => {
        const active = tab.key === value;
        return (
          <button
            key={tab.key}
            id={ids.tabId(tab.key)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={ids.panelId(tab.key)}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.key)}
            onKeyDown={event => onKeyDown(event, index)}
            className={cn(
              "flex min-h-10 min-w-fit flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 max-[359px]:px-1 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-[var(--ring)] sm:text-sm",
              active ? "nexo-brand-gradient text-[var(--nx-on-brand,#fff)] shadow-sm" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            )}
          >
            {tab.label}
            {tab.badge}
          </button>
        );
      })}
    </div>
  );
}
