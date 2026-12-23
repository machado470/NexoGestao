import { useEffect, useState, type ReactNode } from "react";
import { CalendarClock, ChevronRight, History, KeyRound, Wrench } from "lucide-react";
import { useLocation } from "wouter";
import { SegmentedTabs, UserAvatar, useSegmentedTabsIds } from "@/components/nexo-ui";
import { availabilityRangeLabel, availabilityStatusLabel, availabilityTimeline, plannedDuration } from "@/components/appointments/AgendaDayAvailability";
import { Button } from "@/components/ui/button";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { organizationToday } from "@/lib/local-date-time";
import { formatOrganizationDate, type Instant } from "@/lib/organization-locale";
import { accessRoleLabel, dayScheduleLabel, personAccess, teamFunctionLabel, type AccessMember } from "@/lib/people-presentation";
import { normalizeObjectPayload } from "@/lib/query-helpers";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { readWorkSchedule, weekdayLabels } from "@/lib/weekly-work-schedule";
import { CapacityMeter } from "./PeopleBoard";

type View = "today" | "schedule" | "record" | "history";
const views: readonly { key: View; label: string }[] = [
  { key: "today", label: "Hoje" },
  { key: "schedule", label: "Jornada" },
  { key: "record", label: "Cadastro" },
  { key: "history", label: "Histórico" },
];
const orderStatus: Record<string, string> = { OPEN: "Aberta", ASSIGNED: "Atribuída", IN_PROGRESS: "Em execução", DONE: "Concluída", CANCELED: "Cancelada" };

export type WorkspacePerson = {
  personId: string;
  name: string;
  role?: string | null;
  status: string;
  openServiceOrdersCount: number;
  overdueServiceOrdersCount: number;
  todayAppointmentsCount: number;
  futureAppointmentsCount: number;
  dailyServiceOrderCapacity: number | null;
  dailyAppointmentCapacity: number | null;
  workloadNotes?: string | null;
  lastActivityAt?: string | null;
  interventionReason: string | null;
  currentAvailabilityException?: { endsAt: string; reason?: string | null } | null;
  nextAvailabilityException?: { startsAt: string; endsAt: string; reason?: string | null } | null;
  appointments?: { nextAppointments: { id: string; customerName?: string | null; startsAt: string }[] };
  serviceOrders?: { recentServiceOrders: { id: string; customerName?: string | null; status: string; dueAt?: string | null }[] };
  timeline?: { lastEvents: { id: string; title?: string | null; description?: string | null; createdAt: string }[] };
};

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
      <div className="flex min-w-0 items-center justify-between gap-2"><h3 className="min-w-0 break-words font-semibold">{title}</h3>{action}</div>
      {children}
    </section>
  );
}
function LinkRow({ title, meta, onClick }: { title: string; meta: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex min-h-12 w-full min-w-0 items-center gap-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
        <span className="min-w-0 flex-1"><span className="block break-words text-sm font-medium">{title}</span><span className="block text-xs text-[var(--text-secondary)]">{meta}</span></span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
      </button>
    </li>
  );
}
const muted = "text-sm text-[var(--text-secondary)]";
const list = "divide-y divide-[var(--border-subtle)]";

/**
 * Central de uma pessoa da equipe (tema Premium). Tudo vem das leituras oficiais; disponibilidade é
 * jornada e ausência registradas, nunca presença.
 */
export function PersonWorkspace({ person, recommendation, absences, transfer, onEdit, onEditSchedule, canManage = true }: {
  person: WorkspacePerson;
  recommendation: ReactNode;
  absences: ReactNode;
  /** F2 · Lote 9: transferência de responsabilidades, logo abaixo das ações da pessoa. */
  transfer?: ReactNode;
  /** F2 · Lote 9 (aprovado): gestor lê a pessoa; cadastro, acesso, jornada e horários detalhados são do ADMIN. */
  canManage?: boolean;
  onEdit: () => void;
  onEditSchedule: () => void;
}) {
  const [, navigate] = useLocation();
  const { timezone, ready } = useOrganizationLocale();
  const [view, setView] = useState<View>("today");
  const ids = useSegmentedTabsIds("person");
  useEffect(() => setView("today"), [person.personId]);
  const format = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback);
  const active = person.status === "ACTIVE";
  const today = ready ? organizationToday(timezone) : "";

  const dayQuery = trpc.people.agendaAvailability.useQuery(
    { personId: person.personId, date: today },
    { ...transientReadOptions, enabled: canManage && Boolean(today) && active && view === "today" }
  );
  const recordQuery = trpc.people.getById.useQuery({ id: person.personId }, { ...transientReadOptions, enabled: canManage });
  const membersQuery = trpc.invites.members.useQuery(undefined, { ...transientReadOptions, enabled: canManage && view === "record" });
  const record = normalizeObjectPayload<{ email?: string | null; userId?: string | null; weeklyWorkSchedule?: unknown }>(recordQuery.data);
  const members = normalizeObjectPayload<{ users?: AccessMember[] }>(membersQuery.data);
  const access = personAccess(record ? (record.userId ?? null) : undefined, Array.isArray(members?.users) ? members.users : undefined);
  const day = dayQuery.data;
  const schedule = record ? readWorkSchedule(record.weeklyWorkSchedule) : undefined;
  const absence = person.currentAvailabilityException;
  const panel = (key: View) => ({ role: "tabpanel", id: ids.panelId(key), "aria-labelledby": ids.tabId(key), hidden: view !== key, className: "min-w-0 space-y-3" });
  const retry = (label: string, run: () => unknown) => (
    <div role="alert" className="space-y-2"><p className={muted}>{label}</p><Button type="button" variant="outline" className="min-h-11" onClick={() => void run()}>Tentar novamente</Button></div>
  );

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex min-w-0 items-center gap-3">
        <UserAvatar name={person.name} size={56} />
        <div className="min-w-0">
          <h2 className="break-words text-xl font-bold leading-tight">{person.name}</h2>
          <p className={muted}>{teamFunctionLabel(person.role)}{active ? "" : " · Cadastro inativo"}</p>
          {absence ? <p className="text-sm font-semibold text-[var(--danger)]">Ausente até {format(absence.endsAt)}</p> : null}
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-4">
        <CapacityMeter label="O.S. abertas" count={person.openServiceOrdersCount} limit={person.dailyServiceOrderCapacity} />
        <CapacityMeter label="Agenda hoje" count={person.todayAppointmentsCount} limit={person.dailyAppointmentCapacity} />
      </div>
      {recommendation}
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <Button type="button" variant="outline" className="min-h-11 min-w-0" onClick={() => navigate(`/service-orders?personId=${person.personId}`)}><Wrench className="mr-1.5 size-4" />Ver O.S.</Button>
        <Button type="button" variant="outline" className="min-h-11 min-w-0" onClick={() => navigate(`/appointments?personId=${person.personId}`)}><CalendarClock className="mr-1.5 size-4" />Ver agenda</Button>
      </div>

      {transfer}

      <SegmentedTabs tabs={canManage ? views : views.filter(item => item.key === "today" || item.key === "history")} value={view} onChange={setView} label="Áreas da pessoa" ids={ids} />

      <div {...panel("today")}>
        {canManage ? <Section title="Horários de hoje">
          {!active ? <p className={muted}>Cadastro inativo: não há disponibilidade a consultar.</p>
            : dayQuery.isError ? retry("Não foi possível consultar os horários.", dayQuery.refetch)
            : !day ? <p role="status" className={muted}>Consultando jornada e reservas...</p>
            : day.status !== "READY" || !day.metrics ? (
              <><p className={muted}>{day.status === "READY" ? "Horários indisponíveis." : availabilityStatusLabel(day.status)}</p>
                {day.status === "UNCONFIGURED" || day.status === "INVALID_SCHEDULE" ? <Button type="button" variant="outline" className="min-h-11" onClick={onEditSchedule}>Configurar jornada</Button> : null}</>
            ) : day.metrics.plannedMinutes === 0 && !day.booked.length && !day.bookedOutsideCapacity.length ? <p className={muted}>Folga na jornada de hoje.</p>
            : <>
                <dl className="grid grid-cols-3 gap-2 text-sm">
                  {([["Jornada", day.metrics.plannedMinutes], ["Reservado", day.metrics.bookedMinutes], ["Livre", day.metrics.freeMinutes]] as const).map(([label, minutes]) => <div key={label} className="min-w-0"><dt className="text-xs text-[var(--text-secondary)]">{label}</dt><dd className="font-semibold tabular-nums">{plannedDuration(minutes)}</dd></div>)}
                </dl>
                <ul className="space-y-1.5">
                  {availabilityTimeline(day).map(item => (
                    <li key={item.key} className={cn("flex min-w-0 flex-wrap justify-between gap-x-3 rounded-lg border-l-4 bg-[var(--surface-primary)] px-3 py-2 text-sm", item.accent)}>
                      <span className="font-semibold tabular-nums">{availabilityRangeLabel(item, day.date, day.timezone)}</span><span className="text-[var(--text-secondary)]">{item.label}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-[var(--text-muted)]">Planejamento do dia inteiro, não presença.</p>
              </>}
        </Section> : null}
        <Section title="Próximos atendimentos">
          {person.appointments?.nextAppointments.length ? <ul className={list}>{person.appointments.nextAppointments.map(item => <LinkRow key={item.id} title={item.customerName ?? "Cliente não informado"} meta={format(item.startsAt)} onClick={() => navigate(`/appointments?appointmentId=${item.id}`)} />)}</ul> : <p className={muted}>Nenhum atendimento futuro atribuído.</p>}
        </Section>
        <Section title="Ordens de serviço recentes">
          {person.serviceOrders?.recentServiceOrders.length ? <ul className={list}>{person.serviceOrders.recentServiceOrders.map(item => <LinkRow key={item.id} title={item.customerName ?? "Cliente não informado"} meta={[orderStatus[item.status] ?? "Situação não informada", item.dueAt ? `prazo ${format(item.dueAt)}` : "sem prazo"].join(" · ")} onClick={() => navigate(`/service-orders?id=${item.id}`)} />)}</ul> : <p className={muted}>Nenhuma O.S. atribuída.</p>}
        </Section>
      </div>

      <div {...panel("schedule")}>
        <Section title="Jornada semanal" action={<Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={onEditSchedule}>{schedule ? "Alterar" : "Configurar"}</Button>}>
          {recordQuery.isError ? retry("Não foi possível consultar a jornada.", recordQuery.refetch)
            : !record ? <p role="status" className={muted}>Consultando jornada...</p>
            : schedule === undefined ? <p className={muted}>Jornada não recebida ou inválida. Revise a configuração.</p>
            : schedule === null ? <p className={muted}>Jornada não configurada. Defina os horários para mostrar a disponibilidade.</p>
            : <dl className={list}>{schedule.map(item => <div key={item.weekday} className="flex min-w-0 justify-between gap-3 py-2 text-sm"><dt className="shrink-0 text-[var(--text-secondary)]">{weekdayLabels[item.weekday - 1].replace("-feira", "")}</dt><dd className={cn("min-w-0 text-right font-medium tabular-nums", !item.intervals.length && "font-normal text-[var(--text-muted)]")}>{dayScheduleLabel(item)}</dd></div>)}</dl>}
        </Section>
        {absences}
      </div>

      <div {...panel("record")}>
        <Section title="Cadastro na equipe" action={<Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={onEdit}>Editar</Button>}>
          {recordQuery.isError ? retry("Não foi possível consultar o cadastro.", recordQuery.refetch) : (
            <dl className={list}>
              {[["Função", teamFunctionLabel(person.role)], ["E-mail", record ? record.email || "Não informado" : "Consultando..."], ["Situação", active ? "Ativo" : "Inativo"], ["Nota operacional", person.workloadNotes || "Nenhuma"]].map(([label, value]) => <div key={label} className="flex min-w-0 justify-between gap-3 py-2 text-sm"><dt className="shrink-0 text-[var(--text-secondary)]">{label}</dt><dd className="min-w-0 break-words text-right font-medium [overflow-wrap:anywhere]">{value}</dd></div>)}
            </dl>
          )}
        </Section>
        <Section title="Acesso ao sistema">
          {recordQuery.isError || membersQuery.isError ? retry("Não foi possível confirmar o acesso.", () => Promise.allSettled([recordQuery.refetch(), membersQuery.refetch()]))
            : !record || !membersQuery.data ? <p role="status" className={muted}>Consultando acesso...</p>
            : access.kind === "linked" ? <p className="break-words text-sm"><strong className="font-semibold">{accessRoleLabel(access.member.role)}</strong>{access.member.active ? " · acesso ativo" : " · acesso desativado"}<span className="block text-[var(--text-secondary)] [overflow-wrap:anywhere]">{access.member.email}</span></p>
            : access.kind === "none" ? <p className={muted}>Sem login vinculado. Estar na equipe permite receber O.S. e agendamentos, mas não entrar no sistema.</p>
            : <p className={muted}>Vínculo de acesso não confirmado.</p>}
          <Button type="button" variant="outline" className="min-h-11" onClick={() => navigate("/settings/access")}><KeyRound className="mr-1.5 size-4" />Convites e permissões</Button>
        </Section>
      </div>

      <div {...panel("history")}>
        <Section title="Últimos registros">
          <p className="text-xs text-[var(--text-muted)]">Última atividade: {format(person.lastActivityAt, "nenhuma registrada")}</p>
          {person.timeline?.lastEvents.length ? <ul className={list}>{person.timeline.lastEvents.map(event => <li key={event.id} className="py-2.5 text-sm"><p className="break-words font-medium">{event.description ?? event.title ?? "Evento registrado"}</p><p className="text-xs text-[var(--text-secondary)]">{format(event.createdAt)}</p></li>)}</ul> : <p className={muted}>Nenhum registro ligado a esta pessoa.</p>}
          <Button type="button" variant="outline" className="min-h-11" onClick={() => navigate(`/timeline?personId=${person.personId}`)}><History className="mr-1.5 size-4" />Abrir histórico completo</Button>
        </Section>
      </div>
    </div>
  );
}
