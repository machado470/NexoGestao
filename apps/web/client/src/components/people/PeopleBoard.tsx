import { UserAvatar } from "@/components/nexo-ui";
import { capacityMeter } from "@/lib/people-presentation";
import { cn } from "@/lib/utils";

export type AvailabilityKey = "AVAILABLE" | "UNAVAILABLE_NOW" | "UNAVAILABLE_SOON";
type BoardPerson = { personId: string; name: string; status: string; availabilityStatus: AvailabilityKey };

const groups: readonly { key: AvailabilityKey; label: string; empty: string; color: string }[] = [
  { key: "AVAILABLE", label: "Sem ausência registrada", empty: "Ninguém", color: "var(--success)" },
  { key: "UNAVAILABLE_NOW", label: "Ausentes agora", empty: "Ninguém", color: "var(--danger)" },
  { key: "UNAVAILABLE_SOON", label: "Ausência em até 48 h", empty: "Ninguém", color: "var(--warning)" },
];

/** Quem está na equipe ativa hoje, por ausência registrada. Cada faixa filtra a lista. Não mede presença. */
export function PeopleAvailabilityBoard({ people, ready, value, onChange }: {
  people: readonly BoardPerson[];
  ready: boolean;
  value: "all" | AvailabilityKey;
  onChange: (value: "all" | AvailabilityKey) => void;
}) {
  const active = people.filter(person => person.status === "ACTIVE");
  return (
    <section aria-label="Disponibilidade da equipe" className="min-w-0 overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] md:grid md:grid-cols-3 md:divide-x md:divide-[var(--border-subtle)]">
      {groups.map(group => {
        const members = active.filter(person => person.availabilityStatus === group.key);
        const pressed = value === group.key;
        return (
          <button
            key={group.key}
            type="button"
            aria-pressed={pressed}
            disabled={!ready}
            onClick={() => onChange(pressed ? "all" : group.key)}
            className={cn("flex min-h-16 w-full min-w-0 items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)] md:border-b-0", pressed && "bg-[var(--accent-soft)]")}
          >
            <span aria-hidden="true" className="h-9 w-1 shrink-0 rounded-full" style={{ backgroundColor: group.color }} />
            <strong className="min-w-7 shrink-0 text-2xl font-bold tabular-nums">{ready ? members.length : "—"}</strong>
            <span className="min-w-0 flex-1 break-words text-sm font-medium leading-tight">{group.label}</span>
            {ready && members.length ? (
              <span className="flex shrink-0 -space-x-2">
                {members.slice(0, 3).map(person => <UserAvatar key={person.personId} name={person.name} size={30} className="ring-2 ring-[var(--surface-primary)]" />)}
                {members.length > 3 ? <span className="grid size-[30px] place-items-center rounded-full bg-[var(--surface-elevated)] text-xs font-semibold ring-2 ring-[var(--surface-primary)]">+{members.length - 3}</span> : null}
              </span>
            ) : null}
          </button>
        );
      })}
    </section>
  );
}

export function CapacityMeter({ label, count, limit }: { label: string; count: number; limit: number | null | undefined }) {
  const meter = capacityMeter(count, limit);
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap justify-between gap-x-2 text-xs"><span className="text-[var(--text-secondary)]">{label}</span><span className={cn("font-semibold tabular-nums", meter.over && "text-[var(--danger)]")}>{meter.label}</span></p>
      {meter.value !== null ? (
        <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--border-subtle)]"><div className={cn("h-full rounded-full", meter.over ? "bg-[var(--danger)]" : "bg-[var(--accent-primary)]")} style={{ width: `${meter.value * 100}%` }} /></div>
      ) : null}
    </div>
  );
}

type Unassigned = { serviceOrders: number; overdueServiceOrders: number; appointments: number };

/**
 * F2 · Lote 9 — o que pede ação agora, só com dados reais da API: trabalho sem responsável, pessoas acima da
 * capacidade, visitas marcadas dentro de uma ausência e pessoas inativas com pendências. Itens zerados não aparecem.
 */
export function TeamAttention({ ready, unassigned, people, onNavigate, onFilterPerson }: {
  ready: boolean;
  unassigned?: Unassigned;
  people: ReadonlyArray<{ personId: string; name: string; status?: string; capacityStatus?: string; overdueServiceOrdersCount?: number; appointmentsInAbsenceCount?: number; pendingWhileInactive?: boolean }>;
  onNavigate: (path: string) => void;
  onFilterPerson: (personId: string) => void;
}) {
  if (!ready) return null;
  // Capacidade cadastrada ultrapassada (API) e O.S. atrasadas: sinais distintos, cada um com sua ação.
  const overloaded = people.filter(p => p.capacityStatus === "OVER_CAPACITY");
  const late = people.filter(p => (p.overdueServiceOrdersCount ?? 0) > 0);
  const inAbsence = people.filter(p => (p.appointmentsInAbsenceCount ?? 0) > 0);
  const inactive = people.filter(p => p.pendingWhileInactive);
  const items: Array<{ key: string; tone: string; text: string; action: string; run: () => void }> = [];
  if (unassigned?.serviceOrders) items.push({ key: "os", tone: unassigned.overdueServiceOrders ? "var(--danger)" : "var(--warning)", text: `${unassigned.serviceOrders} O.S. sem responsável${unassigned.overdueServiceOrders ? ` (${unassigned.overdueServiceOrders} atrasada${unassigned.overdueServiceOrders > 1 ? "s" : ""})` : ""}`, action: "Distribuir", run: () => onNavigate("/service-orders?responsible=unassigned") });
  if (unassigned?.appointments) items.push({ key: "visits", tone: "var(--warning)", text: `${unassigned.appointments} visita(s) sem responsável`, action: "Ver agenda", run: () => onNavigate("/appointments") });
  for (const person of inAbsence) items.push({ key: `abs-${person.personId}`, tone: "var(--danger)", text: `${person.name}: ${person.appointmentsInAbsenceCount} visita(s) durante a ausência`, action: "Revisar", run: () => onFilterPerson(person.personId) });
  for (const person of inactive) items.push({ key: `inact-${person.personId}`, tone: "var(--danger)", text: `${person.name} está inativa com pendências`, action: "Transferir", run: () => onFilterPerson(person.personId) });
  for (const person of overloaded) items.push({ key: `over-${person.personId}`, tone: "var(--warning)", text: `${person.name} acima da capacidade cadastrada`, action: "Redistribuir", run: () => onFilterPerson(person.personId) });
  for (const person of late) items.push({ key: `late-${person.personId}`, tone: "var(--danger)", text: `${person.name}: ${person.overdueServiceOrdersCount} O.S. atrasada(s)`, action: "Ver O.S.", run: () => onNavigate(`/service-orders?status=overdue&personId=${person.personId}`) });
  if (!items.length) return <p className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-4 py-3 text-sm text-[var(--text-secondary)]" data-team-attention-empty>Nada pendente: todo trabalho em aberto tem responsável e ninguém está acima da capacidade.</p>;
  return (
    <section aria-label="Pendências da equipe" data-team-attention className="min-w-0 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
      <h2 className="px-1 pb-2 text-sm font-semibold">Pede ação agora</h2>
      <ul className="grid min-w-0 gap-2 md:grid-cols-2">
        {items.slice(0, 8).map(item => (
          <li key={item.key} className="flex min-w-0 items-center gap-3 rounded-xl bg-[var(--surface-elevated)] px-3 py-2">
            <span aria-hidden="true" className="h-8 w-1 shrink-0 rounded-full" style={{ backgroundColor: item.tone }} />
            <span className="min-w-0 flex-1 break-words text-sm">{item.text}</span>
            <button type="button" onClick={item.run} className="min-h-10 shrink-0 rounded-lg border border-[var(--border-subtle)] px-3 text-sm font-medium hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">{item.action}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
