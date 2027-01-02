import { DateTime } from "luxon";
import { toLocalDateTimeInput } from "@/lib/local-date-time";

/** Presentation only: no capacity, conflict or next-action inference. */
export function agendaTimelineDay(day: string): string {
  const value = DateTime.fromISO(day);
  return value.isValid && value.toISODate() === day
    ? value.setLocale("pt-BR").toFormat("cccc, dd 'de' LLLL 'de' yyyy")
    : "Data não informada";
}

export function agendaTimelineTime(startsAt?: string | null, endsAt?: string | null, timezone?: string): string | null {
  if (!timezone) return null;
  const start = toLocalDateTimeInput(startsAt, timezone);
  if (!start) return null;
  const end = toLocalDateTimeInput(endsAt, timezone);
  const startInstant = startsAt ? DateTime.fromISO(startsAt, { setZone: true }) : null;
  const endInstant = endsAt ? DateTime.fromISO(endsAt, { setZone: true }) : null;
  const startLabel = start.slice(11);
  if (!end || !startInstant?.isValid || !endInstant?.isValid || endInstant.toMillis() <= startInstant.toMillis()) return startLabel;
  const endLabel = end.slice(11);
  return start.slice(0, 10) === end.slice(0, 10)
    ? `${startLabel} – ${endLabel}`
    : `${startLabel} – ${end.slice(0, 10).split("-").reverse().join("/")} ${endLabel}`;
}

export function agendaTimelineAccent(status: string): string {
  switch (status) {
    case "CONFIRMED": return "before:bg-[var(--success)]";
    case "SCHEDULED": return "before:bg-[var(--warning)]";
    case "DONE": return "before:bg-[var(--info)]";
    case "CANCELED": return "before:bg-[var(--danger)]";
    case "NO_SHOW": return "before:bg-[var(--warning)]";
    default: return "before:bg-[var(--border-subtle)]";
  }
}
