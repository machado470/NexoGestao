import { DateTime } from "luxon";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { cn } from "@/lib/utils";

/** Civil dates only: no availability or capacity inferred from presentation. */
export function agendaWeek(day: string, timezone?: string) {
  const date = DateTime.fromISO(day, timezone ? { zone: timezone } : {});
  if (!date.isValid || date.toISODate() !== day) return [];
  const monday = date.startOf("week");
  return Array.from({ length: 7 }, (_, index) => {
    const item = monday.plus({ days: index }).setLocale("pt-BR");
    return { date: item.toISODate()!, label: item.toFormat("ccc").replace(".", ""), number: item.day, accessible: item.toFormat("cccc, dd 'de' LLLL") };
  });
}

export function shiftAgendaDay(day: string, days: number, timezone?: string) {
  const date = DateTime.fromISO(day, timezone ? { zone: timezone } : {});
  return date.isValid && date.toISODate() === day ? date.plus({ days }).toISODate() : null;
}

const control = "grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-50";

export function AgendaDateStrip({ today, selected, timezone, onSelect, onCalendar }: {
  today: string; selected: string; timezone?: string;
  onSelect: (day: string) => void; onCalendar: () => void;
}) {
  const anchor = selected || today;
  const week = agendaWeek(anchor, timezone);
  const month = week.length ? DateTime.fromISO(anchor, timezone ? { zone: timezone } : {}).setLocale("pt-BR").toFormat("LLLL 'de' yyyy") : "Aguardando fuso da empresa";
  const move = (days: number) => { const next = shiftAgendaDay(anchor, days, timezone); if (next) onSelect(next); };
  return (
    <DashboardCard title="Calendário da agenda" icon={<CalendarDays />} bodyClassName="space-y-3">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <button type="button" className={control} aria-label="Semana anterior" disabled={!week.length} onClick={() => move(-7)}><ChevronLeft className="size-4" /></button>
        <div className="min-w-0 text-center">
          <p className="break-words text-sm font-semibold capitalize">{month}</p>
          <button type="button" disabled={!today} onClick={() => onSelect(today)} className="min-h-8 px-2 text-xs font-semibold text-[var(--nx-brand-text,var(--accent-primary))]">Hoje</button>
        </div>
        <button type="button" className={control} aria-label="Próxima semana" disabled={!week.length} onClick={() => move(7)}><ChevronRight className="size-4" /></button>
      </div>
      {week.length > 0 && (
        <div className="grid min-w-0 grid-cols-7 gap-1" aria-label="Dias da semana">
          {week.map(day => (
            <button key={day.date} type="button" aria-label={day.accessible} aria-pressed={selected === day.date}
              aria-current={day.date === today ? "date" : undefined} onClick={() => onSelect(day.date)}
              className={cn("flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border border-transparent px-0.5 text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]", selected === day.date ? "nexo-brand-gradient text-[var(--nx-on-brand,#fff)]" : day.date === today ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "bg-[var(--surface-elevated)]")}>
              <span className="text-[10px] capitalize">{day.label}</span><strong className="text-sm tabular-nums">{day.number}</strong>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" aria-pressed={!selected} onClick={() => onSelect("")} className="min-h-10 text-sm font-medium text-[var(--text-secondary)]">Todas as datas</button>
        <button type="button" onClick={onCalendar} className="min-h-10 text-sm font-semibold text-[var(--nx-brand-text,var(--accent-primary))]">Calendário completo →</button>
      </div>
    </DashboardCard>
  );
}
