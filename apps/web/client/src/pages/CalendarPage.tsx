import { presentationLabel } from "@/lib/presentation-labels";
import luxon3Plugin from "@fullcalendar/luxon3";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, type Instant } from "@/lib/organization-locale";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DatesSetArg,
  EventClickArg,
  EventInput,
} from "@fullcalendar/core";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, RefreshCcw } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { AgendaViewSwitch, agendaPeriodOf } from "@/components/AgendaViewSwitch";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { DetailModal } from "@/components/nexo-ui";
import { cn } from "@/lib/utils";
import { organizationDayRange } from "@/lib/local-date-time";
import { can } from "@/lib/rbac";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { CreateAppointmentModal } from "@/components/CreateAppointmentModal";
import {
  AppFiltersBar,
  AppOperationalHeader,
  AppPageEmptyState,
  AppPageErrorState,
  AppPageLoadingState,
  AppPageShell,
  AppSectionBlock,
  AppStatusBadge,
} from "@/components/internal-page-system";
import { trpc } from "@/lib/trpc";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import { useOperationalMemoryState } from "@/hooks/useOperationalMemory";
import { useModuleAvailable } from "@/lib/commercial-module-gate";

type ViewMode = "timeGridDay" | "timeGridWeek" | "dayGridMonth";

type Appointment = {
  id: string;
  customerId: string;
  assignedToPersonId?: string | null;
  customer?: { id?: string; name?: string } | null;
  startsAt: string;
  endsAt?: string | null;
  status: "SCHEDULED" | "CONFIRMED" | "DONE" | "CANCELED" | "NO_SHOW";
  title?: string | null;
  notes?: string | null;
  serviceOrderId?: string | null;
  serviceOrder?: { id?: string | null } | null;
  serviceOrders?: Array<{ id?: string | null }> | null;
};

type Person = { id: string; name?: string | null; fullName?: string | null };
type OfficialPersonSummary = {
  personId: string;
  name: string;
  todayAppointmentsCount?: number | null;
  dailyAppointmentCapacity?: number | null;
  appointmentCapacityUsagePct?: number | null;
  capacityStatus?: string | null;
  availabilityStatus?: string | null;
  capacitySummaryText?: string | null;
};

const STATUS_LABEL: Record<Appointment["status"], string> = {
  SCHEDULED: "Agendado",
  CONFIRMED: "Confirmado",
  DONE: "Concluído",
  CANCELED: "Cancelado",
  NO_SHOW: "Não compareceu",
};

const STATUS_COLOR: Record<Appointment["status"], string> = {
  SCHEDULED: "var(--warning)",
  CONFIRMED: "var(--success)",
  DONE: "var(--success)",
  CANCELED: "var(--danger)",
  NO_SHOW: "var(--text-secondary)",
};

function durationLabel(item: Appointment) {
  if (!item.endsAt) return "Não informada";
  const start = new Date(item.startsAt).getTime();
  const end = new Date(item.endsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    return "Não informada";
  return `${Math.round((end - start) / 60000)} min`;
}

function serviceOrderLink(item: Appointment) {
  const id =
    item.serviceOrderId ??
    item.serviceOrder?.id ??
    item.serviceOrders?.find(order => order.id)?.id;
  return id
    ? `/service-orders?id=${id}`
    : `/service-orders?appointmentId=${item.id}`;
}

function officialLabel(value?: string | null) {
  if (!value) return "Indisponível no momento";
  return presentationLabel(value);
}

export default function CalendarPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { timezone, loading: localeLoading } = useOrganizationLocale();
  const search = useSearch();
  const requestedDay = new URLSearchParams(search).get("date");
  const initialDay = premiumSkin && requestedDay && organizationDayRange(requestedDay, timezone) ? requestedDay : undefined;
  const formatDateTime = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback);

  const [, navigate] = useLocation();
  const { isAuthenticated, role } = useAuth();
  const canCreateAppointment = Boolean(
    role && can(role, "appointments:create")
  );
  // Lote F: a capacidade da equipe é da Gestão de equipe; sem o módulo, o calendário segue sem ela.
  const teamAvailable = useModuleAvailable("gestao_equipe");
  const canReadTeamSummary = Boolean(role && can(role, "people:manage")) && teamAvailable;
  const calendarRef = useRef<FullCalendar>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  // Dia em que o calendário está agora: acompanha a troca para a Lista mesmo depois de navegar.
  const [shownDay, setShownDay] = useState(initialDay);
  const [periodTitle, setPeriodTitle] = useState("Período atual");
  const [viewMode, setViewMode] = useOperationalMemoryState<ViewMode>(
    "nexo.calendar.view.v2",
    "timeGridWeek"
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [textFilter, setTextFilter] = useState("");
  const [teamFilter, setTeamFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // O período vem da grade, montada no fuso da empresa. Outro fuso, ou nenhum, não aproveita o período anterior.
  const [shownRange, setShownRange] = useState<{ timezone: string; from: string; to: string } | null>(null);
  const visibleRange = timezone && shownRange?.timezone === timezone ? { from: shownRange.from, to: shownRange.to } : null;
  const [calendarPage, setCalendarPage] = useState(1);
  const debouncedSearch = useDebouncedValue(textFilter);
  useEffect(() => setCalendarPage(1), [teamFilter, statusFilter, debouncedSearch]);

  const appointmentsQuery = trpc.appointments.page.useQuery(
    { ...(visibleRange ?? { from: "", to: "" }), page: calendarPage, limit: 200, search: debouncedSearch || undefined, status: statusFilter === 'all' ? undefined : statusFilter as 'SCHEDULED' | 'CONFIRMED' | 'CANCELED' | 'DONE' | 'NO_SHOW', ...(teamFilter === 'all' ? {} : { assignedToPersonId: teamFilter }) },
    { enabled: isAuthenticated && visibleRange !== null, retry: false }
  );
  // Sem período confirmado não há contagem nem "nenhum evento".
  const periodReady = visibleRange !== null && appointmentsQuery.isSuccess;
  const customersQuery = trpc.customers.list.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });
  const peopleQuery = trpc.people.assignees.useQuery(undefined, {
    enabled: isAuthenticated,
    retry: false,
  });
  const officialCapacityQuery = trpc.people.operationalSummary.useQuery(
    undefined,
    { enabled: isAuthenticated && canReadTeamSummary, retry: false }
  );

  const appointments = useMemo(
    () => normalizeArrayPayload<Appointment>(appointmentsQuery.data?.items),
    [appointmentsQuery.data]
  );
  const customers = useMemo(
    () =>
      normalizeArrayPayload<{ id: string; name: string }>(customersQuery.data),
    [customersQuery.data]
  );
  const people = useMemo(
    () => normalizeArrayPayload<Person>(peopleQuery.data),
    [peopleQuery.data]
  );
  const officialPeople = useMemo(
    () =>
      normalizeArrayPayload<OfficialPersonSummary>(
        officialCapacityQuery.data?.people
      ),
    [officialCapacityQuery.data]
  );

  const filteredAppointments = useMemo(() => {
    const search = textFilter.trim().toLocaleLowerCase("pt-BR");
    return appointments
      .filter(
        item => teamFilter === "all" || item.assignedToPersonId === teamFilter
      )
      .filter(item => statusFilter === "all" || item.status === statusFilter)
      .filter(item => {
        if (!search) return true;
        return [item.customer?.name, item.title, item.notes].some(value =>
          String(value ?? "")
            .toLocaleLowerCase("pt-BR")
            .includes(search)
        );
      })
      .sort(
        (a, b) =>
          new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()
      );
  }, [appointments, statusFilter, teamFilter, textFilter]);

  const events = useMemo<EventInput[]>(
    () =>
      filteredAppointments.map(item => ({
        id: item.id,
        title: `${item.customer?.name ?? "Cliente não informado"} · ${item.title ?? "Serviço não informado"}`,
        start: item.startsAt,
        end: item.endsAt ?? undefined,
        backgroundColor: STATUS_COLOR[item.status],
        borderColor: STATUS_COLOR[item.status],
        extendedProps: {
          customerName: item.customer?.name ?? "Cliente não informado",
          serviceName: item.title ?? "Serviço não informado",
          statusLabel: STATUS_LABEL[item.status],
        },
      })),
    [filteredAppointments]
  );

  const selected = appointments.find(item => item.id === selectedId) ?? null;
  const selectedPerson = selected?.assignedToPersonId
    ? people.find(person => person.id === selected.assignedToPersonId)
    : null;
  const officialScope =
    teamFilter === "all"
      ? officialPeople
      : officialPeople.filter(person => person.personId === teamFilter);

  const factualCounts = useMemo(
    () => ({
      total: filteredAppointments.length,
      confirmed: filteredAppointments.filter(
        item => item.status === "CONFIRMED"
      ).length,
      done: filteredAppointments.filter(item => item.status === "DONE").length,
      canceled: filteredAppointments.filter(item => item.status === "CANCELED")
        .length,
    }),
    [filteredAppointments]
  );

  const changeView = (next: ViewMode) => {
    setViewMode(next);
    calendarRef.current?.getApi().changeView(next);
  };
  const movePeriod = (direction: "prev" | "today" | "next") => {
    calendarRef.current?.getApi()[direction]();
  };
  const onDatesSet = (arg: DatesSetArg) => {
    const next = { from: arg.start.toISOString(), to: new Date(arg.end.getTime() - 1).toISOString() };
    if (timezone && (visibleRange?.from !== next.from || visibleRange.to !== next.to)) { setShownRange({ ...next, timezone }); setCalendarPage(1); }
    setPeriodTitle(arg.view.title);
    setViewMode(arg.view.type as ViewMode);
    setShownDay(arg.view.calendar.formatIso(arg.view.calendar.getDate(), true));
  };
  const refetchAll = () => {
    void Promise.all([
      ...(visibleRange ? [appointmentsQuery.refetch()] : []),
      customersQuery.refetch(),
      peopleQuery.refetch(),
      ...(canReadTeamSummary ? [officialCapacityQuery.refetch()] : []),
    ]);
  };

  const awaitingTimezone = localeLoading ? "Carregando o fuso da empresa..." : "Horário indisponível até a confirmação do fuso da empresa.";
  const partialSources = [
    customersQuery.isError ? "clientes" : null,
    peopleQuery.isError ? "responsáveis" : null,
    officialCapacityQuery.isError
      ? "capacidade e disponibilidade da equipe"
      : null,
  ].filter(Boolean) as string[];

  const eventDetail = <>
    {selected ? (
                  <div className="space-y-4">
                    <dl className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-4">
                      {[
                        ["Cliente", selected.customer?.name ?? "Não informado"],
                        ["Serviço", selected.title ?? "Não informado"],
                        ["Início", formatDateTime(selected.startsAt)],
                        ["Fim", formatDateTime(selected.endsAt)],
                        ["Duração", durationLabel(selected)],
                        [
                          "Responsável",
                          selectedPerson?.name ??
                            selectedPerson?.fullName ??
                            "Não atribuído",
                        ],
                        ["Status", STATUS_LABEL[selected.status]],
                        [
                          "O.S.",
                          selected.serviceOrderId ||
                          selected.serviceOrder?.id ||
                          selected.serviceOrders?.some(order => order.id)
                            ? "Vinculada"
                            : "Sem O.S. vinculada",
                        ],
                      ].map(([label, value]) => (
                        <div key={label} className="py-2">
                          <dt className="text-xs text-[var(--text-muted)]">
                            {label}
                          </dt>
                          <dd className="text-sm font-medium text-[var(--text-primary)]">
                            {value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() =>
                          navigate(
                            `/appointments?id=${selected.id}&source=calendar`
                          )
                        }
                      >
                        Abrir agendamento
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          navigate(
                            `/appointments?id=${selected.id}&action=reschedule&source=calendar`
                          )
                        }
                      >
                        Editar / remarcar
                      </Button>
                      {selected.status === "SCHEDULED" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            navigate(
                              `/appointments?id=${selected.id}&source=calendar`
                            )
                          }
                        >
                          Confirmar no agendamento
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          navigate(
                            `/appointments?id=${selected.id}&source=calendar`
                          )
                        }
                      >
                        Cancelar no agendamento
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(serviceOrderLink(selected))}
                      >
                        Abrir O.S.
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          navigate(
                            `/customers?customerId=${selected.customerId}&source=calendar`
                          )
                        }
                      >
                        Abrir cliente
                      </Button>
                    </div>
                  </div>
                ) : (
                  <AppPageEmptyState
                    title="Nenhum evento selecionado"
                    description="Selecione um evento na grade ou na lista para ver seus fatos e ações."
                  />
                )}
  </>;

  return (
    <AppPageShell data-agenda={premiumSkin ? "premium" : undefined} className={premiumSkin ? "nexo-dash min-w-0 gap-3" : undefined}>
      <AppOperationalHeader
        title="Calendário"
        icon={<CalendarDays />}
        description="Seus agendamentos por dia, semana ou mês."
        primaryAction={
          <Button
            disabled={!canCreateAppointment}
            onClick={() => setShowCreateModal(true)}
          >
            <Plus className="mr-1.5 h-4 w-4" /> Novo agendamento
          </Button>
        }
        secondaryActions={
          <Button variant="outline" size="sm" onClick={refetchAll}>
            <RefreshCcw className="mr-1.5 h-4 w-4" /> Atualizar
          </Button>
        }
        contextChips={
          <>
            <AppStatusBadge
              label={periodReady ? `${factualCounts.total} ${factualCounts.total === 1 ? "agendamento" : "agendamentos"} nesta visão` : "Contagem indisponível"}
            />
          </>
        }
      >
        <div
          className="flex flex-wrap items-center gap-2"
          aria-label="Navegação temporal"
        >
          <Button
            size="sm"
            variant="outline"
            onClick={() => movePeriod("prev")}
            aria-label="Período anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => movePeriod("today")}
          >
            Hoje
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => movePeriod("next")}
            aria-label="Próximo período"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="text-sm font-medium text-[var(--text-primary)]">
            {periodTitle}
          </span>
        </div>
      </AppOperationalHeader>
      <AgendaViewSwitch current="/calendar" day={shownDay} period={agendaPeriodOf(viewMode)} />

      {partialSources.length > 0 && !appointmentsQuery.isError ? (
        <div
          role="status"
          className="mt-4 rounded-xl border border-[var(--warning)]/35 bg-[var(--warning)]/10 p-4 text-sm text-[var(--text-secondary)]"
        >
          <strong className="text-[var(--text-primary)]">
            Leitura parcial.
          </strong>{" "}
          Indisponibilidade em {partialSources.join(", ")}. A grade permanece
          baseada somente nos agendamentos retornados.
        </div>
      ) : null}

      <div className="mt-4 space-y-4">
        <AppSectionBlock
          title="Controles de visualização"
          compact
          className="[&>div:first-child]:sr-only"
        >
          <div
            className="flex flex-wrap gap-2"
            aria-label="Visualizações do calendário"
          >
            {(
              [
                ["timeGridDay", "Dia"],
                ["timeGridWeek", "Semana"],
                ["dayGridMonth", "Mês"],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                size="sm"
                variant={viewMode === value ? "default" : "outline"}
                className={premiumSkin && viewMode === value ? "nexo-brand-action" : undefined}
                aria-pressed={viewMode === value}
                onClick={() => changeView(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </AppSectionBlock>

        <AppFiltersBar className="gap-2">
          <input
            aria-label="Filtrar por texto"
            value={textFilter}
            onChange={event => setTextFilter(event.target.value)}
            placeholder="Cliente, serviço ou observação"
            className="min-h-11 min-w-0 flex-1 basis-48 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-base text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] md:min-h-9 md:text-sm"
          />
          <select
            aria-label="Filtrar por responsável"
            value={teamFilter}
            onChange={event => setTeamFilter(event.target.value)}
            disabled={peopleQuery.isError}
            className="min-h-11 min-w-0 max-w-full rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-base text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] md:min-h-9 md:text-sm"
          >
            <option value="all">Todos os responsáveis</option>
            {people.map(person => (
              <option key={person.id} value={person.id}>
                {person.name ?? person.fullName ?? "Responsável"}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrar por status"
            value={statusFilter}
            onChange={event => setStatusFilter(event.target.value)}
            className="min-h-11 min-w-0 max-w-full rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-base text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] md:min-h-9 md:text-sm"
          >
            <option value="all">Todos os status</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </AppFiltersBar>

        <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
          <div className="min-w-0">
            {appointmentsQuery.isLoading ? (
              <AppPageLoadingState description="Carregando agendamentos do calendário..." />
            ) : null}
            {appointmentsQuery.isError ? (
              <AppPageErrorState
                description="Não foi possível carregar os agendamentos do calendário."
                onAction={refetchAll}
              />
            ) : null}
            {premiumSkin || (!appointmentsQuery.isLoading && !appointmentsQuery.isError) ? (
              <AppSectionBlock
                title="Grade do calendário"
                subtitle="Sobreposições são organizadas apenas pelo layout visual da grade."
                className={cn("min-w-0", premiumSkin && "nexo-dash-card rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]")}
              >
                {periodReady && filteredAppointments.length === 0 ? (
                  <AppPageEmptyState
                    title="Nenhum evento encontrado"
                    description="Ajuste os filtros factuais ou crie um agendamento."
                  />
                ) : null}
                {(appointmentsQuery.data?.meta.pages ?? 0) > 1 ? <div className="flex flex-wrap items-center gap-3 pb-3"><Button variant="outline" disabled={calendarPage <= 1 || appointmentsQuery.isFetching} onClick={() => setCalendarPage(page => page - 1)}>Anterior</Button><span>Página {calendarPage} de {appointmentsQuery.data?.meta.pages} dos agendamentos deste período</span><Button variant="outline" disabled={calendarPage >= (appointmentsQuery.data?.meta.pages ?? 0) || appointmentsQuery.isFetching} onClick={() => setCalendarPage(page => page + 1)}>Próxima</Button></div> : null}
                <div className={cn("overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2 md:block", premiumSkin && viewMode === "dayGridMonth" ? "block" : "hidden")}>
                  <div className={premiumSkin && viewMode === "dayGridMonth" ? "min-w-0 md:min-w-[640px]" : "min-w-[640px]"}>{!timezone ? <AppPageLoadingState description={awaitingTimezone} /> : <FullCalendar
                    key={timezone}
                    ref={calendarRef}
                    timeZone={timezone}
                    plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin, luxon3Plugin]}
                    initialView={viewMode}
                    initialDate={shownDay}
                    dateClick={premiumSkin ? arg => { if (viewMode === "dayGridMonth") { calendarRef.current?.getApi().changeView("timeGridDay", arg.date); setViewMode("timeGridDay"); } } : undefined}
                    headerToolbar={false}
                    events={appointmentsQuery.isError || appointmentsQuery.isLoading ? [] : events}
                    datesSet={onDatesSet}
                    eventClick={(arg: EventClickArg) =>
                      setSelectedId(arg.event.id)
                    }
                    locale="pt-br"
                    allDaySlot={false}
                    slotMinTime="07:00:00"
                    slotMaxTime="19:00:00"
                    nowIndicator
                    height="min(70vh, 720px)"
                    stickyHeaderDates={true}
                    eventContent={info => (
                      <div className="p-1 text-xs">
                        <strong>{info.timeText}</strong>
                        <span className="block truncate">
                          {info.event.extendedProps.customerName}
                        </span>
                        <span className="block truncate">
                          {info.event.extendedProps.statusLabel}
                        </span>
                      </div>
                    )}
                  />}</div>
                </div>
                <div
                  className="space-y-2 md:hidden"
                  aria-label="Agenda em lista para telas pequenas"
                >
                  {timezone || (premiumSkin && viewMode === "dayGridMonth") ? null : <AppPageLoadingState description={awaitingTimezone} />}
                  {(periodReady ? filteredAppointments : []).map(item => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-left"
                    >
                      <span className="block text-sm font-semibold text-[var(--text-primary)]">
                        {formatDateTime(item.startsAt)}
                      </span>
                      <span className="block text-sm text-[var(--text-secondary)]">
                        {item.customer?.name ?? "Cliente não informado"} ·{" "}
                        {item.title ?? "Serviço não informado"}
                      </span>
                      <span className="block text-xs text-[var(--text-muted)]">
                        {STATUS_LABEL[item.status]}
                      </span>
                    </button>
                  ))}
                </div>
              </AppSectionBlock>

            ) : null}
          </div>
          <div className="grid min-w-0 gap-4">
            {!premiumSkin && !appointmentsQuery.isLoading && !appointmentsQuery.isError ? (
              <AppSectionBlock
                title="Detalhe do evento selecionado"
                subtitle="Dados do agendamento e ações disponíveis."
                className="min-w-0"
              >
                {eventDetail}
              </AppSectionBlock>
            ) : null}
            <AppSectionBlock
              title="Disponibilidade e capacidade"
              subtitle="Dados do resumo operacional da equipe."
              compact
            >
              {!teamAvailable ? (
                <p role="status" className="text-sm text-[var(--text-secondary)]" data-testid="calendar-team-module-unavailable">
                  O resumo de capacidade da equipe faz parte do módulo Gestão de equipe.
                  A agenda continua disponível.
                </p>
              ) : !canReadTeamSummary ? (
                <p role="status" className="text-sm text-[var(--text-secondary)]">
                  O resumo de capacidade da equipe está disponível para
                  administradores.
                </p>
              ) : officialCapacityQuery.isLoading ? (
                <AppPageLoadingState description="Carregando capacidade e disponibilidade..." />
              ) : officialCapacityQuery.isError || officialScope.length === 0 ? (
                <div
                  role="status"
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4 text-sm text-[var(--text-secondary)]"
                >
                  Capacidade e disponibilidade indisponíveis no momento para
                  este período.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                  {officialScope.map(person => (
                    <article
                      key={person.personId}
                      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4"
                    >
                      <h3 className="break-all font-semibold text-[var(--text-primary)]">
                        {person.name}
                      </h3>
                      <dl className="mt-2 grid gap-x-3 gap-y-2 text-sm sm:grid-cols-2">
                        <div>
                          <dt className="text-[var(--text-muted)]">
                            Disponibilidade
                          </dt>
                          <dd className="font-medium text-[var(--text-primary)]">
                            {officialLabel(person.availabilityStatus)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--text-muted)]">
                            Capacidade
                          </dt>
                          <dd className="font-medium text-[var(--text-primary)]">
                            {officialLabel(person.capacityStatus)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--text-muted)]">Uso</dt>
                          <dd className="font-medium text-[var(--text-primary)]">
                            {person.appointmentCapacityUsagePct == null
                              ? "Indisponível no momento"
                              : `${person.appointmentCapacityUsagePct}%`}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[var(--text-muted)]">
                            Agendamentos hoje / limite diário
                          </dt>
                          <dd className="font-medium text-[var(--text-primary)]">
                            {person.todayAppointmentsCount == null ||
                            person.dailyAppointmentCapacity == null
                              ? "Indisponível no momento"
                              : `${person.todayAppointmentsCount} / ${person.dailyAppointmentCapacity}`}
                          </dd>
                        </div>
                      </dl>
                      {person.capacitySummaryText ? (
                        <p className="mt-3 text-xs text-[var(--text-secondary)]">
                          {person.capacitySummaryText.replace(
                            /\b(?:UNDER_CAPACITY|AT_CAPACITY|OVER_CAPACITY)\b/g,
                            code => officialLabel(code).toLocaleLowerCase("pt-BR")
                          )}
                        </p>
                      ) : null}
                    </article>
                  ))}
                </div>
              )}
            </AppSectionBlock>
          </div>
        </div>

        <AppSectionBlock
          title="Indicadores factuais"
          subtitle="Agendamentos desta visão, por situação."
        >
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ["Eventos", factualCounts.total],
              ["Confirmados", factualCounts.confirmed],
              ["Concluídos", factualCounts.done],
              ["Cancelados", factualCounts.canceled],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3"
              >
                <p className="text-xs text-[var(--text-muted)]">{label}</p>
                <p className="text-xl font-semibold text-[var(--text-primary)]">
                  {periodReady ? value : "…"}
                </p>
              </div>
            ))}
          </div>
        </AppSectionBlock>

        <AppSectionBlock
          title="Evidências e navegação contextual"
          subtitle="A agenda é uma leitura temporal; a Timeline continua sendo a fonte de evidências operacionais."
        >
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--text-secondary)]">
            <p>
              Eventos exibidos derivam dos agendamentos persistidos. Fontes
              auxiliares ausentes são declaradas como leitura parcial.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate("/appointments")}
              >
                Ver Agendamentos
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate("/timeline")}
              >
                Abrir Timeline
              </Button>
            </div>
          </div>
        </AppSectionBlock>
      </div>

      {premiumSkin && <DetailModal open={Boolean(selectedId && selected)} onOpenChange={open => { if (!open) setSelectedId(null); }} title="Detalhes do atendimento" description="Agendamento selecionado no calendário" size="lg">{eventDetail}</DetailModal>}
      <CreateAppointmentModal
        isOpen={showCreateModal && canCreateAppointment}
        onClose={() => setShowCreateModal(false)}
        onSuccess={refetchAll}
        customers={customers}
      />
    </AppPageShell>
  );
}
