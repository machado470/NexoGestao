import { formatOrganizationDate, formatRecordedMoney } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";

type AgendaCharge = { id: string | number; status?: unknown; dueDate?: unknown; balanceCents?: unknown; currency?: unknown; customer?: { name?: unknown } | null };

export function agendaReceivables<T extends AgendaCharge>(charges: readonly T[]): T[] {
  return charges.filter(c => c.status === "PENDING" || c.status === "OVERDUE")
    .slice().sort((a,b) => {
      const date = (v: unknown) => typeof v === "string" || v instanceof Date ? new Date(v).getTime() : NaN;
      const x = date(a.dueDate), y = date(b.dueDate);
      return (Number.isFinite(x) ? x : Infinity) - (Number.isFinite(y) ? y : Infinity) || String(a.id).localeCompare(String(b.id));
    });
}

export function ReceivablesAgenda({charges, timezone, onOpen}: {charges: readonly AgendaCharge[]; timezone?: string; onOpen: (id: string) => void}) {
  const rows = agendaReceivables(charges);
  return <section aria-label="Agenda de recebíveis" className="min-w-0 space-y-2">
    <p className="text-sm text-[var(--text-muted)]">Vencimentos oficiais das cobranças abertas neste recorte. Não é previsão de caixa nem inclui contas a pagar.</p>
    {!rows.length && <p role="status">Nenhum recebível aberto neste recorte.</p>}
    {rows.map(c => <article key={String(c.id)} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] p-3">
      <div className="min-w-0 flex-1"><p className="break-words font-semibold">{String(c.customer?.name || "Cliente não informado")}</p><p className="text-sm text-[var(--text-muted)]">{formatOrganizationDate(typeof c.dueDate === "string" || c.dueDate instanceof Date ? c.dueDate : null, timezone, "Vencimento não informado", {dateStyle:"short"})} · {c.status === "OVERDUE" ? "Vencida" : "Pendente"}</p><p className="break-words font-medium tabular-nums">{formatRecordedMoney(c.balanceCents,c.currency)}</p></div>
      <Button variant="outline" onClick={() => onOpen(String(c.id))}>Consultar</Button>
    </article>)}
  </section>;
}
