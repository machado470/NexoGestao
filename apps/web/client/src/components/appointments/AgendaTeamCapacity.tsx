import { UsersRound, RefreshCw, ChevronDown } from "lucide-react";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { Button } from "@/components/ui/button";

export type AgendaCapacityPerson = {
  personId: string;
  name: string;
  status: string;
  availabilityStatus?: string | null;
  todayAppointmentsCount?: number | null;
  dailyAppointmentCapacity?: number | null;
  appointmentCapacityUsagePct?: number | null;
};

/** Only format the official values. AVAILABLE describes exceptions, not free time. */
export function agendaAvailabilityLabel(value?: string | null) {
  switch (value) {
    case "AVAILABLE": return "Sem impedimento registrado agora";
    case "UNAVAILABLE_NOW": return "Indisponível agora";
    case "UNAVAILABLE_SOON": return "Indisponibilidade próxima";
    default: return "Disponibilidade não informada";
  }
}

export function presentAgendaCapacity(person: AgendaCapacityPerson) {
  const count = person.todayAppointmentsCount;
  const limit = person.dailyAppointmentCapacity;
  const usage = person.appointmentCapacityUsagePct;
  const validCount = typeof count === "number" && Number.isFinite(count) && count >= 0;
  const validLimit = typeof limit === "number" && Number.isFinite(limit) && limit > 0;
  const validUsage = typeof usage === "number" && Number.isFinite(usage) && usage >= 0;
  return {
    countLabel: validCount ? String(count) : "Não informado",
    limitLabel: validLimit ? String(limit) : "Não configurada",
    usageLabel: validCount && validLimit && validUsage ? `${usage}%` : "Indisponível",
    usageValue: validCount && validLimit && validUsage ? usage : null,
  };
}

export type AgendaDayReference = { timezone: string; from: string; toExclusive: string };

export function agendaCapacityDayLabel(reference?: AgendaDayReference) {
  if (!reference) return "Dia de referência não informado pela fonte oficial.";
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: reference.timezone, day: "2-digit", month: "2-digit", year: "numeric",
    }).format(new Date(reference.from)) + " · " + reference.timezone;
  } catch {
    return "Dia de referência inválido na fonte oficial.";
  }
}

export function AgendaTeamCapacity({ people, dayReference, loading, failed, onRetry, onSelectPerson, onConfigureSchedule, selectedPersonId }: {
  people: AgendaCapacityPerson[];
  dayReference?: AgendaDayReference;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onSelectPerson: (id: string) => void;
  onConfigureSchedule?: (id: string) => void;
  selectedPersonId?: string;
}) {
  const active = people.filter(person => person.status === "ACTIVE");
  return (
    <DashboardCard className="agenda-team-card" title="Equipe" icon={<UsersRound />} action={
      <Button type="button" size="icon" variant="outline" className="size-11" disabled={loading} aria-label="Atualizar resumo da equipe" onClick={onRetry}><RefreshCw aria-hidden="true" className="size-4" /></Button>
    }>
      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{!loading && !failed ? `${active.length} integrantes ativos · ` : ""}Capacidade por agendamentos abertos. Não representa horas livres.</p>
      {!loading && !failed && <p className="mt-2 text-xs text-[var(--text-muted)]">Dia do resumo: {agendaCapacityDayLabel(dayReference)}. Independente dos filtros da agenda.</p>}
      {loading ? <p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">Atualizando capacidade e disponibilidade...</p>
      : failed ? <div role="status" className="mt-3 space-y-2"><p className="text-sm text-[var(--text-secondary)]">Resumo indisponível. A agenda continua funcionando.</p><Button type="button" variant="outline" onClick={onRetry}>Tentar novamente</Button></div>
      : active.length === 0 ? <p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">Nenhum integrante ativo no resumo oficial.</p>
      : <div className="mt-3 grid min-w-0 gap-2">
        {active.map(person => {
          const capacity = presentAgendaCapacity(person);
          return (
            <details key={person.personId} className="group min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
              <summary className="flex min-h-12 min-w-0 cursor-pointer list-none items-center gap-2 p-2.5 focus-visible:outline-2 focus-visible:outline-[var(--ring)] [&::-webkit-details-marker]:hidden">
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] font-semibold text-[var(--nx-brand-text,var(--accent-primary))]">{person.name.trim().slice(0, 1).toLocaleUpperCase("pt-BR") || "?"}</span>
                <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{person.name}</span><span className="block break-words text-xs text-[var(--text-secondary)]">{capacity.countLabel} / {capacity.limitLabel} agend. · {capacity.usageLabel}</span>{selectedPersonId === person.personId && <span className="block text-xs text-[var(--nx-brand-text,var(--accent-primary))]">Filtro ativo</span>}</span>
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)] group-open:rotate-180" />
              </summary>
              <div className="space-y-3 border-t border-[var(--border-subtle)] p-3">
              <p className="break-words text-xs text-[var(--text-secondary)]">{agendaAvailabilityLabel(person.availabilityStatus)}</p>
              <p className="text-xs font-medium">Uso da capacidade de agenda: {capacity.usageLabel}</p>
              {capacity.usageValue !== null && <div className="h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]" role="progressbar" aria-label={`Uso da capacidade de agenda de ${person.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(capacity.usageValue, 100)} aria-valuetext={capacity.usageLabel}><div className="h-full rounded-full bg-[var(--accent-primary)]" style={{ width: `${Math.min(capacity.usageValue, 100)}%` }} /></div>}
              <dl className="grid grid-cols-2 gap-2 text-xs"><div><dt className="text-[var(--text-muted)]">Agendamentos</dt><dd className="mt-1 font-semibold">{capacity.countLabel}</dd></div><div><dt className="text-[var(--text-muted)]">Capacidade diária</dt><dd className="mt-1 font-semibold">{capacity.limitLabel}</dd></div></dl>
              <Button type="button" variant="outline" className="min-h-11 w-full whitespace-normal" onClick={() => onSelectPerson(person.personId)}>Filtrar agenda deste responsável</Button>
              {onConfigureSchedule && <Button type="button" variant="outline" className="min-h-11 w-full whitespace-normal" onClick={() => onConfigureSchedule(person.personId)}>Configurar jornada</Button>}
              </div>
            </details>
          );
        })}
      </div>}
    </DashboardCard>
  );
}
