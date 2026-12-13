import { useId, useState } from "react";
import { CalendarClock, RefreshCw } from "lucide-react";
import { DateTime } from "luxon";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Range = { startsAt: string; endsAt: string };
type Status = "READY" | "UNCONFIGURED" | "INACTIVE" | "INVALID_SCHEDULE" | "AMBIGUOUS_CIVIL_TIME" | "INVALID_INTERVAL";
export type DayAvailability = {
  personId: string; date: string; timezone: string; from: string; toExclusive: string; status: Status;
  metrics: { plannedMinutes: number; unavailableMinutes: number; effectiveMinutes: number; bookedMinutes: number; freeMinutes: number; bookedOutsideCapacityMinutes: number; occupancyPct: number | null } | null;
  working: Range[]; pauses: Range[]; unavailable: Range[]; booked: Range[]; free: Range[]; bookedOutsideCapacity: Range[];
};

export function availabilityStatusLabel(status: Exclude<Status, "READY">) {
  switch (status) {
    case "UNCONFIGURED": return "Jornada não configurada. Configure a jornada para consultar horários livres.";
    case "INACTIVE": return "Colaborador inativo.";
    case "INVALID_SCHEDULE": return "Jornada inválida. Revise a configuração.";
    case "AMBIGUOUS_CIVIL_TIME": return "Horário local ambíguo ou inexistente neste dia. Disponibilidade não calculada.";
    case "INVALID_INTERVAL": return "Há intervalos inválidos nos registros. Disponibilidade não calculada.";
  }
}
export function plannedDuration(minutes: number) {
  const seconds = Math.round(minutes * 60);
  const hours = Math.floor(seconds / 3600), mins = Math.floor(seconds % 3600 / 60), secs = seconds % 60;
  return [hours ? hours + " h" : "", mins || !hours && !secs ? mins + " min" : "", secs ? secs + " s" : ""].filter(Boolean).join(" ");
}

export function availabilityRangeLabel(range: Range, day: string, timezone: string) {
  const format = (instant: string) => {
    const date = DateTime.fromISO(instant, { zone: timezone });
    if (!date.isValid) return "Horário inválido";
    const prefix = date.toISODate() === day ? "" : date.toFormat("dd/MM") + " ";
    const clock = date.toFormat(date.millisecond ? "HH:mm:ss.SSS" : date.second ? "HH:mm:ss" : "HH:mm");
    return prefix + clock + (date.getPossibleOffsets().length > 1 ? " (UTC" + date.toFormat("ZZ") + ")" : "");
  };
  return format(range.startsAt) + " – " + format(range.endsAt);
}

const lanes = [
  { key: "free", label: "Livre na jornada", accent: "border-l-[var(--success)]" },
  { key: "booked", label: "Reservado", accent: "border-l-[var(--info)]" },
  { key: "pauses", label: "Pausa / intervalo", accent: "border-l-[var(--border-subtle)]" },
  { key: "unavailable", label: "Indisponível", accent: "border-l-[var(--warning)]" },
  { key: "bookedOutsideCapacity", label: "Reserva fora da capacidade", accent: "border-l-[var(--danger)]" },
] as const;

/** A chronological projection of official intervals, not inferred from the visible appointment page. */
export function availabilityTimeline(data: DayAvailability) {
  if (data.status !== "READY" || !data.metrics) return [];
  return lanes.flatMap(lane => data[lane.key].map((range, index) => ({
    ...range, key: lane.key + "-" + index, label: lane.label, accent: lane.accent,
  }))).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || Date.parse(a.endsAt) - Date.parse(b.endsAt) || a.key.localeCompare(b.key));
}

export function AgendaDayAvailability({ day, isDayView, today, responsibleId, people, peopleUnavailable, onSelectDay, onSelectPerson, data, loading, failed, onRetry, onConfigure }: {
  day: string; isDayView: boolean; today: string; responsibleId: string; people: { id: string; name: string }[];
  peopleUnavailable: boolean; onSelectDay: (day: string) => void; onSelectPerson: (id: string) => void;
  data?: DayAvailability; loading: boolean; failed: boolean; onRetry: () => void; onConfigure: (id: string) => void;
}) {
  const controlsId = useId();
  const [showControls, setShowControls] = useState(false);
  const selected = people.find(person => person.id === responsibleId);
  const scoped = isDayView && Boolean(day && selected);
  const expanded = scoped || showControls;
  const result = scoped && data?.date === day && data.personId === responsibleId ? data : undefined;
  const metrics = result?.status === "READY" ? result.metrics : null;
  const intervals = result ? availabilityTimeline(result) : [];
  return <section aria-label="Disponibilidade por horário" className="agenda-availability mb-3 min-w-0 space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5">
    <div className="flex min-w-0 items-center justify-between gap-2">
      <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold"><CalendarClock aria-hidden="true" className="size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />Disponibilidade por horário</h3>
      {!scoped && <Button type="button" variant="ghost" className="min-h-11 shrink-0" aria-expanded={expanded} aria-controls={controlsId} onClick={() => setShowControls(value => !value)}>{expanded ? "Recolher" : "Consultar"}</Button>}
      {scoped && <Button type="button" variant="outline" size="icon" className="size-11 shrink-0" disabled={loading} aria-label="Atualizar disponibilidade" onClick={onRetry}><RefreshCw aria-hidden="true" className="size-4" /></Button>}
    </div>
    {!expanded && <p className="text-xs text-[var(--text-secondary)]">Consulte um dia e um responsável para ver horários livres e reservas.</p>}
    <div id={controlsId} hidden={!expanded} className="space-y-2">
    <label className="block space-y-1 text-xs text-[var(--text-secondary)]">
      Responsável
      <select aria-label="Responsável para disponibilidade" className="block min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-sm text-[var(--text-primary)]" disabled={peopleUnavailable} value={responsibleId} onChange={event => onSelectPerson(event.target.value)}>
        <option value="all">Todos os responsáveis</option>
        {responsibleId !== "all" && !selected && <option value={responsibleId}>Responsável não disponível</option>}
        {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
    </label>
    {!isDayView || !day ? <div className="space-y-2">
      <p className="text-sm text-[var(--text-secondary)]">Selecione um dia no calendário para consultar a disponibilidade individual.</p>
      <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" disabled={!day && !today} onClick={() => onSelectDay(day || today)}>{day ? "Consultar dia selecionado" : "Consultar hoje"}</Button>
    </div> : peopleUnavailable ? <p role="status" className="text-sm text-[var(--text-secondary)]">A lista de responsáveis está indisponível.</p>
    : !selected ? <p className="text-sm text-[var(--text-secondary)]">Escolha um responsável. Não calculamos ocupação global a partir de jornadas individuais.</p>
    : loading ? <p role="status" className="text-sm text-[var(--text-secondary)]">Consultando jornada e reservas...</p>
    : failed || !result ? <div role="status" className="space-y-2"><p className="text-sm text-[var(--text-secondary)]">Não foi possível confirmar a disponibilidade. A lista de agendamentos continua utilizável.</p><Button type="button" variant="outline" onClick={onRetry}>Tentar novamente</Button></div>
    : <>
      <p className="break-words text-xs text-[var(--text-secondary)]">{selected.name} · {day.split("-").reverse().join("/")} · {result.timezone}</p>
      {result.status !== "READY" ? <div className="space-y-2">
        <p role="status" className="text-sm text-[var(--text-secondary)]">{availabilityStatusLabel(result.status)}</p>
        {result.status === "UNCONFIGURED" || result.status === "INVALID_SCHEDULE" ? <Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => onConfigure(responsibleId)}>Configurar jornada</Button> : null}
      </div> : metrics && <>
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">Ocupação planejada</p><strong className="text-xl tabular-nums text-[var(--nx-brand-text,var(--accent-primary))]">{metrics.occupancyPct === null ? "—" : metrics.occupancyPct.toLocaleString("pt-BR") + "%"}</strong></div>
          {metrics.occupancyPct !== null && <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]" role="progressbar" aria-label="Ocupação planejada" aria-valuemin={0} aria-valuemax={100} aria-valuenow={metrics.occupancyPct}><div className="h-full rounded-full bg-[var(--accent-primary)]" style={{ width: metrics.occupancyPct + "%" }} /></div>}
          <dl className="mt-2 grid min-w-0 grid-cols-2 gap-2 text-xs sm:grid-cols-3">
            {([["Jornada", metrics.plannedMinutes], ["Tempo útil", metrics.effectiveMinutes], ["Reservado", metrics.bookedMinutes], ["Livre", metrics.freeMinutes], ["Indisponível na jornada", metrics.unavailableMinutes]] as const).map(([label, minutes]) => <div key={label}><dt className="text-[var(--text-secondary)]">{label}</dt><dd className="mt-1 text-sm font-semibold tabular-nums">{plannedDuration(minutes)}</dd></div>)}
          </dl>
          {metrics.plannedMinutes === 0 ? <p className="mt-2 text-sm text-[var(--text-secondary)]">Folga configurada para este dia.</p> : metrics.effectiveMinutes === 0 ? <p className="mt-2 text-sm text-[var(--text-secondary)]">Sem tempo útil neste dia.</p> : null}
          {metrics.bookedOutsideCapacityMinutes > 0 && <p className="mt-2 text-sm text-[var(--warning)]">Reservas fora da capacidade: {plannedDuration(metrics.bookedOutsideCapacityMinutes)}.</p>}
        </div>
        {intervals.length > 0 && <details className="group min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
          <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Horários da jornada ({intervals.length} intervalos)</summary>
          <div className="space-y-1.5 px-2 pb-2">
          {intervals.map(interval => <div key={interval.key} className={cn("flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] border-l-4 bg-[var(--surface-primary)] p-2", interval.accent)}>
            <span className="break-words text-sm font-semibold tabular-nums">{availabilityRangeLabel(interval, day, result.timezone)}</span><span className="text-xs text-[var(--text-secondary)]">{interval.label}</span>
          </div>)}
          </div>
        </details>}
        <p className="text-xs text-[var(--text-muted)]">Projeção de jornada e reservas do dia inteiro, incluindo horários já passados. Não segue os filtros de texto ou status; intervalos fora da capacidade podem coincidir com pausas e indisponibilidades. Não é garantia de reserva nem medição de presença.</p>
      </>}
    </>}
    </div>
  </section>;
}
