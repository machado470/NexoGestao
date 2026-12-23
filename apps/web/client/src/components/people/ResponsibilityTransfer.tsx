import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, type Instant } from "@/lib/organization-locale";
import { transientReadOptions } from "@/lib/read-query-retry";

/** Motivos com que a API recusa uma visita no destino (mesmas regras da Agenda). */
export const TRANSFER_BLOCK_LABEL: Record<string, string> = {
  CONFLICT: "conflito de horário",
  ABSENCE: "ausência registrada",
  OFF_HOURS: "fora da jornada",
  CAPACITY_REACHED: "capacidade do dia atingida",
  INACTIVE: "pessoa inativa",
  INVALID_SCHEDULE: "jornada inválida",
  AMBIGUOUS_CIVIL_TIME: "mudança de fuso",
};

type Preview = {
  serviceOrders: Array<{ id: string; title: string; customerName: string; overdue: boolean }>;
  appointments: Array<{ id: string; startsAt: string; customerName: string; blockedReason: string | null }>;
  blockedAppointments: number;
  target: { name: string; openServiceOrders: number | null; dailyServiceOrderCapacity: number | null } | null;
};

/**
 * F2 · Lote 9 — transferência das O.S. em aberto e das visitas futuras de uma pessoa (desligamento, ausência longa,
 * redistribuição). A prévia mostra o que vai e o que não cabe no destino; nada é perdido: o que não cabe só fica
 * "sem responsável" (triagem) se a pessoa marcar essa opção.
 */
export function ResponsibilityTransfer({ personId, people, onDone }: {
  personId: string;
  people: ReadonlyArray<{ personId: string; name: string; status: string }>;
  onDone?: () => void;
}) {
  const { timezone } = useOrganizationLocale();
  const utils = trpc.useUtils();
  const [target, setTarget] = useState<string>("");
  const [unassignConflicts, setUnassignConflicts] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const destinations = people.filter(p => p.personId !== personId && p.status === "ACTIVE");
  const preview = trpc.people.responsibilities.useQuery(
    { personId, ...(target && target !== "none" ? { targetPersonId: target } : {}) },
    { ...transientReadOptions },
  );
  const transfer = trpc.people.transferResponsibilities.useMutation();
  const data = preview.data as Preview | undefined;
  const total = (data?.serviceOrders.length ?? 0) + (data?.appointments.length ?? 0);
  const blocked = target === "none" ? 0 : data?.blockedAppointments ?? 0;

  async function run() {
    setMessage(null);
    try {
      const result = await transfer.mutateAsync({ personId, targetPersonId: target === "none" ? null : target, unassignConflicts: target === "none" || unassignConflicts });
      const moved = (result as { moved?: { serviceOrders: number; appointments: number; unassignedAppointments: number; skipped: number } })?.moved;
      setMessage(moved ? `Transferidas: ${moved.serviceOrders} O.S. e ${moved.appointments} visita(s)${moved.unassignedAppointments ? `; ${moved.unassignedAppointments} visita(s) ficaram sem responsável` : ""}${moved.skipped ? `; ${moved.skipped} item(ns) já tinham mudado` : ""}.` : "Responsabilidades transferidas.");
      await Promise.allSettled([utils.people.operationalSummary.invalidate(), utils.people.responsibilities.invalidate(), utils.serviceOrders.invalidate(), utils.appointments.invalidate()]);
      onDone?.();
    } catch (error: any) {
      setMessage(error?.message ?? "Não foi possível transferir.");
    }
  }

  if (preview.isError) return <p role="alert" className="text-sm text-[var(--text-secondary)]">Não foi possível consultar as responsabilidades.</p>;
  if (!data) return <p role="status" className="text-sm text-[var(--text-secondary)]">Consultando responsabilidades...</p>;
  if (!total && !message) return <p className="text-sm text-[var(--text-secondary)]" data-transfer-empty>Nenhuma O.S. em aberto ou visita futura com esta pessoa.</p>;

  return (
    <div className="grid min-w-0 gap-3" data-responsibility-transfer>
      <p className="text-sm">
        <strong>{data.serviceOrders.length}</strong> O.S. em aberto{data.serviceOrders.some(o => o.overdue) ? ` (${data.serviceOrders.filter(o => o.overdue).length} atrasada(s))` : ""} e <strong>{data.appointments.length}</strong> visita(s) futura(s).
      </p>
      <label className="grid gap-1 text-sm">
        Para quem
        <select
          aria-label="Destino das responsabilidades"
          className="h-11 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-sm text-[var(--text-primary)]"
          value={target}
          onChange={event => { setTarget(event.target.value); setMessage(null); }}
        >
          <option value="">Escolha uma pessoa</option>
          {destinations.map(p => <option key={p.personId} value={p.personId}>{p.name}</option>)}
          <option value="none">Ninguém — deixar sem responsável (triagem)</option>
        </select>
      </label>
      {target && target !== "none" && data.target ? (
        <p className="text-xs text-[var(--text-secondary)]">
          {data.target.name} tem {data.target.openServiceOrders ?? 0} O.S. em aberto{data.target.dailyServiceOrderCapacity ? ` (capacidade diária ${data.target.dailyServiceOrderCapacity})` : ""}.
        </p>
      ) : null}
      {target && target !== "none" && blocked ? (
        <div className="grid gap-1 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 p-3 text-sm" data-transfer-blocked>
          <p className="font-medium">{blocked} visita(s) não cabem na agenda de {data.target?.name}:</p>
          <ul className="grid gap-0.5 text-xs text-[var(--text-secondary)]">
            {data.appointments.filter(a => a.blockedReason).slice(0, 5).map(a => (
              <li key={a.id}>{formatOrganizationDate(a.startsAt as Instant, timezone)} · {a.customerName} · {TRANSFER_BLOCK_LABEL[a.blockedReason!] ?? "indisponível"}</li>
            ))}
          </ul>
          <label className="mt-1 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={unassignConflicts} onChange={event => setUnassignConflicts(event.target.checked)} />
            Deixar essas visitas sem responsável para remarcar
          </label>
        </div>
      ) : null}
      {message ? <p role="status" className="text-sm">{message}</p> : null}
      <Button type="button" className="min-h-11 justify-self-start" disabled={!target || transfer.isPending || (blocked > 0 && !unassignConflicts)} onClick={() => void run()}>
        {transfer.isPending ? "Transferindo..." : target === "none" ? "Deixar sem responsável" : "Transferir responsabilidades"}
      </Button>
    </div>
  );
}
