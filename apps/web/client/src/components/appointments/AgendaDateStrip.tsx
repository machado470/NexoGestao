import { DateTime } from "luxon";
import { organizationDayRange } from "@/lib/local-date-time";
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

export type AgendaView = "day" | "week" | "month";

export function agendaPeriod(day: string, view: AgendaView, timezone?: string) {
  const date = DateTime.fromISO(day, timezone ? { zone: timezone } : {});
  if (!date.isValid || date.toISODate() !== day) return null;
  const first = view === "month" ? date.startOf("month") : view === "week" ? date.startOf("week") : date;
  const last = view === "month" ? date.endOf("month") : view === "week" ? date.endOf("week") : date;
  const firstDay = first.toISODate()!;
  const lastDay = last.toISODate()!;
  const from = organizationDayRange(firstDay, timezone)?.from;
  const to = organizationDayRange(lastDay, timezone)?.to;
  return from && to ? { firstDay, lastDay, from, to } : null;
}

export function agendaMonth(day: string, timezone?: string) {
  const date = DateTime.fromISO(day, timezone ? { zone: timezone } : {});
  if (!date.isValid || date.toISODate() !== day) return [];
  const start = date.startOf("month").startOf("week");
  const end = date.endOf("month").endOf("week").startOf("day");
  const count = Math.round(end.diff(start, "days").days) + 1;
  return Array.from({ length: count }, (_, index) => {
    const item = start.plus({ days: index }).setLocale("pt-BR");
    return { date: item.toISODate()!, number: item.day, inMonth: item.month === date.month, accessible: item.toFormat("cccc, dd 'de' LLLL 'de' yyyy") };
  });
}

export function shiftAgendaMonth(day: string, months: number, timezone?: string) {
  const date = DateTime.fromISO(day, timezone ? { zone: timezone } : {});
  return date.isValid && date.toISODate() === day ? date.plus({ months }).toISODate() : null;
}

const control = "grid size-11 shrink-0 place-items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-50";

export function AgendaDateStrip({ today, selected, timezone, view, onView, onMove, onSelect, onCalendar, hasTodayAppointments = false }: {
  today: string; selected: string; timezone?: string;
  view: AgendaView; onView: (view: AgendaView) => void; onMove: (day: string) => void;
  onSelect: (day: string) => void; onCalendar: () => void; hasTodayAppointments?: boolean;
}) {
  const anchor = selected || today;
  const week = agendaWeek(anchor, timezone);
  const month = week.length ? DateTime.fromISO(anchor, timezone ? { zone: timezone } : {}).setLocale("pt-BR").toFormat("LLLL 'de' yyyy") : "Aguardando fuso da empresa";
  const move = (direction: number, monthNavigation = view === "month") => { const next = monthNavigation ? shiftAgendaMonth(anchor, direction, timezone) : shiftAgendaDay(anchor, direction * 7, timezone); if (next) onMove(next); };
  return (
    <DashboardCard title="Calendário da agenda" icon={<CalendarDays />} className="agenda-calendar" bodyClassName="space-y-2">
      <div role="group" aria-label="Período dos atendimentos" className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1">
        {([["day", "Dia"], ["week", "Semana"], ["month", "Mês"]] as const).map(([mode, label]) => (
          <button key={mode} type="button" disabled={!anchor} aria-pressed={view === mode && Boolean(selected)} onClick={() => onView(mode)} className={cn("min-h-11 rounded-lg px-1 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]", view === mode && selected ? "nexo-brand-gradient text-[var(--nx-on-brand,#fff)]" : "text-[var(--text-secondary)]")}>{label}</button>
        ))}
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <button type="button" className={cn(control, "agenda-calendar-mobile-nav")} aria-label={view === "month" ? "Mês anterior" : "Semana anterior"} disabled={!week.length} onClick={() => move(-1)}><ChevronLeft className="size-4" /></button>
        <button type="button" className={cn(control, "agenda-calendar-desktop-nav hidden")} aria-label="Mês anterior" disabled={!week.length} onClick={() => move(-1, true)}><ChevronLeft className="size-4" /></button>
        <div className="min-w-0 text-center">
          <p className="break-words text-sm font-semibold capitalize">{month}</p>
          <button type="button" disabled={!today} onClick={() => onSelect(today)} className="min-h-8 px-2 text-xs font-semibold text-[var(--nx-brand-text,var(--accent-primary))]">Hoje</button>
        </div>
        <button type="button" className={cn(control, "agenda-calendar-mobile-nav")} aria-label={view === "month" ? "Próximo mês" : "Próxima semana"} disabled={!week.length} onClick={() => move(1)}><ChevronRight className="size-4" /></button>
        <button type="button" className={cn(control, "agenda-calendar-desktop-nav hidden")} aria-label="Próximo mês" disabled={!week.length} onClick={() => move(1, true)}><ChevronRight className="size-4" /></button>
      </div>
      {week.length > 0 && (
        <div className={cn("agenda-month-grid min-w-0 grid-cols-7 gap-1", view === "month" ? "grid" : "hidden")} aria-label="Dias do mês">
          {["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(label => <span key={label} className="text-center text-xs text-[var(--text-muted)]">{label}</span>)}
          {agendaMonth(anchor, timezone).map(day => (
            <button key={day.date} type="button" aria-label={day.accessible + (day.date === today && hasTodayAppointments ? " · com agendamentos hoje" : "")} aria-pressed={selected === day.date} aria-current={day.date === today ? "date" : undefined} onClick={() => onSelect(day.date)}
              className={cn("relative min-h-11 min-w-0 rounded-lg border border-transparent text-sm font-semibold tabular-nums focus-visible:outline-2 focus-visible:outline-[var(--ring)]", selected === day.date ? "nexo-brand-gradient text-[var(--nx-on-brand,#fff)]" : day.date === today ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "bg-[var(--surface-elevated)]", !day.inMonth && "opacity-60")}>{day.number}{day.date === today && hasTodayAppointments && <span aria-hidden="true" className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-current"/>}</button>
          ))}
        </div>
      )}
      {view !== "month" && week.length > 0 && (
        <div className="agenda-week-grid grid min-w-0 grid-cols-7 gap-1" aria-label="Dias da semana">
          {week.map(day => (
            <button key={day.date} type="button" aria-label={day.accessible + (day.date === today && hasTodayAppointments ? " · com agendamentos hoje" : "")} aria-pressed={selected === day.date}
              aria-current={day.date === today ? "date" : undefined} onClick={() => onSelect(day.date)}
              className={cn("relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-transparent px-0.5 text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]", selected === day.date ? "nexo-brand-gradient text-[var(--nx-on-brand,#fff)]" : day.date === today ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "bg-[var(--surface-elevated)]")}>
              <span className="text-[10px] capitalize">{day.label}</span><strong className="text-sm tabular-nums">{day.number}</strong>{day.date === today && hasTodayAppointments && <span aria-hidden="true" className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-current"/>}
            </button>
          ))}
        </div>
      )}
      {hasTodayAppointments && <p className="text-xs text-[var(--text-muted)]">• Hoje tem agendamentos no recorte consultado.</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0">
        <button type="button" aria-pressed={!selected} onClick={() => onSelect("")} className="min-h-10 text-sm font-medium text-[var(--text-secondary)]">Todas as datas</button>
        <button type="button" onClick={onCalendar} className="min-h-10 text-sm font-semibold text-[var(--nx-brand-text,var(--accent-primary))]">Calendário completo →</button>
      </div>
    </DashboardCard>
  );
}
