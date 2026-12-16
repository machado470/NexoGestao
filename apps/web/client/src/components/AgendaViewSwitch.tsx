import { CalendarDays, ListChecks } from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";

const views = [
  { path: "/appointments", label: "Lista", Icon: ListChecks },
  { path: "/calendar", label: "Calendário", Icon: CalendarDays },
] as const;

/** Lista e Calendário são duas visões da mesma agenda; o dia escolhido acompanha a troca. */
export function AgendaViewSwitch({ current, day }: { current: "/appointments" | "/calendar"; day?: string }) {
  return (
    <nav aria-label="Visões da agenda" className="grid min-w-0 grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1 sm:max-w-sm">
      {views.map(({ path, label, Icon }) => (
        <Link
          key={path}
          href={day ? `${path}?date=${encodeURIComponent(day)}` : path}
          aria-current={path === current ? "page" : undefined}
          className={cn(
            "flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]",
            path === current ? "nexo-brand-action" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          )}
        >
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
