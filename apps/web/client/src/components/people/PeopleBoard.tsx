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
