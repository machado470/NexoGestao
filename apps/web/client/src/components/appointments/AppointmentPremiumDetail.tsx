import { useState, type ReactNode } from "react";
import { CalendarDays, Clock, UserRound, FileText, History } from "lucide-react";
import { SegmentedTabs, useSegmentedTabsIds } from "@/components/nexo-ui";
import { AppStatusBadge } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { AppPageLoadingState, AppPageErrorState } from "@/components/internal-page-system";

export type DetailHistoryEvent = {
  id: string; title: string | null; description: string | null; occurredAt: string;
  actor: { name: string } | null; entity: { type: string; id: string } | null;
};

export function splitAppointmentHistory(events: DetailHistoryEvent[], appointmentId: string) {
  const direct: DetailHistoryEvent[] = [], context: DetailHistoryEvent[] = [];
  for (const event of events) {
    if (event.entity?.type === "appointment" && event.entity.id === appointmentId) direct.push(event);
    else context.push(event);
  }
  return { direct, context };
}

/** A unique appointment linkage must be confirmed by the scoped server response. */
export function appointmentOrderState(result: { items: { id?: string; appointmentId?: string | null; title?: string | null }[]; meta: { total: number } } | undefined, appointmentId: string) {
  if (!result || !appointmentId) return { state: "unknown" as const };
  if (result.meta.total === 0 && result.items.length === 0) return { state: "none" as const };
  const order = result.items[0];
  if (result.meta.total === 1 && result.items.length === 1 && order?.id && order.appointmentId === appointmentId) return { state: "linked" as const, order };
  return { state: "unknown" as const };
}

type StatusTone = Parameters<typeof AppStatusBadge>[0]["tone"];
type HistoryState = "loading" | "error" | "ready";
const tabs = [{key:"summary",label:"Detalhes"},{key:"history",label:"Histórico"}] as const;

function HistoryList({ events, formatDate }: { events: DetailHistoryEvent[]; formatDate: (value: string) => string }) {
  return <ol className="grid min-w-0 gap-3">{events.map(event => <li key={event.id} className="min-w-0 border-l-2 border-[var(--border-subtle)] pl-3">
    <p className="break-words text-sm font-semibold">{event.title || "Evento registrado"}</p>
    {event.description && <p className="mt-1 break-words whitespace-pre-wrap text-sm text-[var(--text-secondary)]">{event.description}</p>}
    <p className="mt-1 break-words text-xs text-[var(--text-muted)]">{formatDate(event.occurredAt)} · {event.actor?.name || "Ator não informado"}</p>
  </li>)}</ol>;
}

export function AppointmentPremiumDetail({ id, customerName, status, date, time, duration, responsible, title, notes, actions, orderContent, history, historyState, onRetryHistory, formatDate }: {
  id: string; customerName: string; status: { label: string; tone: StatusTone };
  date: string; time: string; duration: string; responsible: string; title?: string | null; notes?: string | null;
  actions: ReactNode; orderContent: ReactNode; history: DetailHistoryEvent[]; historyState: HistoryState; onRetryHistory: () => void; formatDate: (value: string) => string;
}) {
  const [tab,setTab] = useState<"summary" | "history">("summary");
  const ids = useSegmentedTabsIds("appointment-detail");
  const {direct, context} = splitAppointmentHistory(history, id);
  return <div className="min-w-0 space-y-4">
    <section aria-label="Resumo do atendimento" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 break-words text-lg font-semibold">{customerName}</h3>
        <AppStatusBadge {...status} />
      </div>
      <div className="mt-4 flex min-w-0 items-start gap-3">
        <CalendarDays aria-hidden="true" className="mt-1 size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
        <div className="min-w-0"><p className="break-words text-sm text-[var(--text-secondary)]">{date}</p><p className="mt-1 break-words text-xl font-semibold tabular-nums">{time}</p></div>
      </div>
      <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 items-start gap-2"><Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--text-muted)]"/><div className="min-w-0"><p className="text-xs text-[var(--text-secondary)]">Duração</p><p className="break-words text-sm font-medium">{duration}</p></div></div>
        <div className="flex min-w-0 items-start gap-2"><UserRound aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--text-muted)]"/><div className="min-w-0"><p className="text-xs text-[var(--text-secondary)]">Responsável</p><p className="break-words text-sm font-medium">{responsible}</p></div></div>
      </div>
    </section>
    <section aria-label="Ações do agendamento" className="min-w-0 space-y-2">{actions}</section>
    <SegmentedTabs tabs={tabs} value={tab} onChange={setTab} label="Informações do agendamento" ids={ids}/>
    <div id={ids.panelId("summary")} role="tabpanel" aria-labelledby={ids.tabId("summary")} hidden={tab !== "summary"} tabIndex={0} className="min-w-0 space-y-3">
      <section className="min-w-0 space-y-3 rounded-xl border border-[var(--border-subtle)] p-3">
        <h4 className="flex items-center gap-2 text-sm font-semibold"><FileText aria-hidden="true" className="size-4 text-[var(--nx-brand-text,var(--accent-primary))]"/>Serviço e observação</h4>
        <dl className="space-y-3 text-sm"><div><dt className="text-xs text-[var(--text-muted)]">Serviço / título</dt><dd className="mt-1 break-words">{title || "Não informado"}</dd></div><div><dt className="text-xs text-[var(--text-muted)]">Observações</dt><dd className="mt-1 break-words whitespace-pre-wrap">{notes || "Nenhuma observação registrada"}</dd></div></dl>
      </section>
      <section aria-label="Ordem de serviço vinculada" className="min-w-0 space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
        <h4 className="text-sm font-semibold">Ordem de serviço</h4>{orderContent}
      </section>
    </div>
    <div id={ids.panelId("history")} role="tabpanel" aria-labelledby={ids.tabId("history")} hidden={tab !== "history"} tabIndex={0} className="min-w-0 space-y-4">
      <h4 className="flex items-center gap-2 text-sm font-semibold"><History aria-hidden="true" className="size-4 text-[var(--nx-brand-text,var(--accent-primary))]"/>Histórico recente</h4>
      <p className="text-xs text-[var(--text-secondary)]">Recorte dos últimos 25 eventos consultados no histórico do cliente. Não representa o histórico completo do agendamento.</p>
      {historyState === "loading" ? <AppPageLoadingState description="Carregando histórico..." /> : historyState === "error" ? <AppPageErrorState description="Histórico indisponível." actionLabel="Tentar novamente" onAction={onRetryHistory}/> : <>
        <section aria-label="Eventos vinculados ao agendamento" className="space-y-2">
          <h5 className="text-sm font-semibold">Deste agendamento</h5>
          {direct.length ? <HistoryList events={direct} formatDate={formatDate}/> : <p className="text-sm text-[var(--text-secondary)]">Nenhum evento deste agendamento no recorte consultado.</p>}
        </section>
        <details className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Outros eventos do cliente ({context.length})</summary>
          {context.length ? <HistoryList events={context} formatDate={formatDate}/> : <p className="text-sm text-[var(--text-secondary)]">Nenhum outro evento no recorte.</p>}
        </details>
      </>}
    </div>
  </div>;
}
