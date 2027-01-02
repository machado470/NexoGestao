import { availabilityDraftFor, availabilityDraftsReducer } from "@/lib/availability-drafts";
import { transientReadOptions } from "@/lib/read-query-retry";
import { reportUnconfirmed } from "@/lib/dated-confirmation";
import { useConfirmedTimezone, useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, type Instant } from "@/lib/organization-locale";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useMobileDetailNavigation } from "@/hooks/useMobileDetailNavigation";
import { MobileDetailBack, MobileDetailState } from "@/components/MobileDetailBack";
import { parseAvailabilityInterval } from "@/lib/availability-input";
import { useMemo, useReducer, useRef, useState } from "react";
import { CalendarClock, ChevronRight, Trash2, UserRound, Users, Wrench } from "lucide-react";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { can } from "@/lib/rbac";
import CreatePersonModal from "@/components/CreatePersonModal";
import EditPersonModal from "@/components/EditPersonModal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CapacityMeter, PeopleAvailabilityBoard, TeamAttention } from "@/components/people/PeopleBoard";
import { ResponsibilityTransfer } from "@/components/people/ResponsibilityTransfer";
import { PersonWorkspace } from "@/components/people/PersonWorkspace";
import { DetailModal, UserAvatar } from "@/components/nexo-ui";
import { teamFunctionLabel } from "@/lib/people-presentation";
import { Button } from "@/components/ui/button";
import {
  AppField,
  AppInput,
  AppOperationalStatusBadge,
  AppPageShell,
  AppPriorityBadge,
  AppRowActionsDropdown,
  AppSectionCard,
  AppSelect,
  AppStatusBadge,
  type AppOperationalStatus,
  type AppPriorityLevel,
} from "@/components/app-system";
import {
  AppContextWorkspace,
  AppFiltersBar,
  AppOperationalHeader,
  AppPageEmptyState,
  AppPageErrorState,
  AppPageLoadingState,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { useAuth } from "@/contexts/AuthContext";
import {
  normalizeArrayPayload,
  normalizeObjectPayload,
} from "@/lib/query-helpers";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";

type LoadStatus = "IDLE" | "NORMAL" | "BUSY" | "OVERLOADED";
type CapacityStatus = "UNDER_CAPACITY" | "AT_CAPACITY" | "OVER_CAPACITY";
type AvailabilityStatus = "AVAILABLE" | "UNAVAILABLE_NOW" | "UNAVAILABLE_SOON";
type RecommendedActionTarget =
  | "PERSON"
  | "SERVICE_ORDERS"
  | "APPOINTMENTS"
  | "TIMELINE";

type AvailabilityException = {
  id: string;
  startsAt: string;
  endsAt: string;
  reason?: string | null;
};

type PersonNextAppointment = {
  id: string;
  customerName?: string | null;
  startsAt: string;
  status: string;
};

type PersonRecentServiceOrder = {
  id: string;
  number?: string | null;
  customerName?: string | null;
  status: string;
  dueAt?: string | null;
  completedAt?: string | null;
};

type PersonTimelineEvent = {
  id: string;
  eventType?: string | null;
  title?: string | null;
  description?: string | null;
  createdAt: string;
};

type TeamTimelineEvent = {
  id?: string;
  action?: string | null;
  type?: string | null;
  title?: string | null;
  description?: string | null;
  entityName?: string | null;
  customerName?: string | null;
  actorName?: string | null;
  personName?: string | null;
  createdAt?: string | null;
  occurredAt?: string | null;
};

type OperationalPerson = {
  personId: string;
  name: string;
  role: string;
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED" | "INVITED";
  openServiceOrdersCount: number;
  overdueServiceOrdersCount: number;
  futureAppointmentsCount: number;
  todayAppointmentsCount: number;
  lastActivityAt?: string | null;
  loadStatus: LoadStatus;
  /** F2 · Lote 9: visitas futuras dentro de uma ausência registrada; inativa com pendências. */
  appointmentsInAbsenceCount?: number;
  pendingWhileInactive?: boolean;
  dailyServiceOrderCapacity: number | null;
  dailyAppointmentCapacity: number | null;
  workloadNotes?: string | null;
  serviceOrderCapacityUsagePct: number | null;
  appointmentCapacityUsagePct: number | null;
  capacityStatus: CapacityStatus;
  availabilityStatus: AvailabilityStatus;
  currentAvailabilityException?: AvailabilityException | null;
  nextAvailabilityException?: AvailabilityException | null;
  operationalStatus: AppOperationalStatus;
  priority: AppPriorityLevel;
  interventionReason: string | null;
  recommendedActionLabel: string | null;
  recommendedActionTarget: RecommendedActionTarget | null;
  operationalSummaryText?: string | null;
  capacitySummaryText?: string | null;
  customers?: {
    activeCustomersCount: number;
    attendedCustomersCount: number;
    customersWithOpenServiceOrdersCount: number;
    customersWithOverdueServiceOrdersCount: number;
  };
  appointments?: { nextAppointments: PersonNextAppointment[] };
  serviceOrders?: {
    completedServiceOrdersCount: number;
    averageCompletionMinutes?: number | null;
    completionRatePct?: number | null;
    recentServiceOrders: PersonRecentServiceOrder[];
  };
  timeline?: { lastEvents: PersonTimelineEvent[] };
};

type RegistrationFilter = "all" | OperationalPerson["status"];
type AvailabilityFilter = "all" | AvailabilityStatus;
type PriorityFilter = "all" | AppPriorityLevel;

const availabilityLabels: Record<AvailabilityStatus, string> = {
  // O estado oficial só diz que não há ausência registrada; não é presença nem horário livre.
  AVAILABLE: "Sem ausência registrada",
  UNAVAILABLE_NOW: "Indisponível agora",
  UNAVAILABLE_SOON: "Indisponível em breve",
};

const capacityLabels: Record<CapacityStatus, string> = {
  UNDER_CAPACITY: "Dentro da capacidade",
  AT_CAPACITY: "No limite da capacidade",
  OVER_CAPACITY: "Acima da capacidade",
};

const loadLabels: Record<LoadStatus, string> = {
  IDLE: "Sem carga atribuída",
  NORMAL: "Carga normal",
  BUSY: "Carga alta",
  OVERLOADED: "Sobrecarregado",
};

function formatOfficialNumber(value: number | null | undefined, suffix = "") {
  return value === null || value === undefined
    ? "Indisponível"
    : `${value}${suffix}`;
}

function registrationLabel(status: OperationalPerson["status"]) {
  if (status === "ACTIVE") return "Ativo";
  if (status === "INACTIVE") return "Inativo";
  if (status === "SUSPENDED") return "Suspenso";
  return "Convidado";
}

function runOfficialRecommendation(
  person: OperationalPerson,
  actions: {
    openPerson: () => void;
    navigate: (path: string) => void;
  }
) {
  switch (person.recommendedActionTarget) {
    case "SERVICE_ORDERS":
      actions.navigate(`/service-orders?personId=${person.personId}`);
      return;
    case "APPOINTMENTS":
      actions.navigate(`/appointments?personId=${person.personId}`);
      return;
    case "TIMELINE":
      actions.navigate(`/timeline?personId=${person.personId}`);
      return;
    default:
      actions.openPerson();
  }
}

function timelineTitle(event: TeamTimelineEvent) {
  return (
    event.title ??
    event.description ??
    event.action ??
    event.type ??
    "Evento operacional registrado"
  );
}

export default function PeoplePage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { timezone, ready: localeReady } = useOrganizationLocale();
  const formatDateTime = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback);

  const [, navigate] = useLocation();
  const { isAuthenticated, isInitializing, role } = useAuth();
  // F2 · Lote 9 (aprovado): gestor vê a Equipe em leitura; cadastro, jornada, ausências e transferência são do ADMIN.
  const canManage = Boolean(role && can(role, "people:manage"));
  const utils = trpc.useUtils();
  const mobile = useMobileDetailNavigation();
  const [createOpen, setCreateOpen] = useState(false);
  useCreateFromRoute("people:manage", setCreateOpen);
  const [editPersonId, setEditPersonId] = useState<string | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [scheduleOnly, setScheduleOnly] = useState(false);
  const [removingAbsence, setRemovingAbsence] = useState<AvailabilityException | null>(null);
  const detailClosing = useRef(false);
  const lastPersonId = useRef<string | null>(null);
  const openPerson = (id: string) => { detailClosing.current = false; lastPersonId.current = id; setSelectedPersonId(id); };
  const restoreRowFocus = (event: Event) => {
    // Fechar por causa de um formulário não devolve o foco à lista.
    if (!detailClosing.current) return;
    event.preventDefault();
    detailClosing.current = false;
    (document.getElementById(`person-row-${lastPersonId.current}`) ?? document.getElementById("people-search"))?.focus({ preventScroll: true });
  };
  const [queryText, setQueryText] = useState("");
  const [registrationFilter, setRegistrationFilter] =
    useState<RegistrationFilter>("all");
  const [availabilityFilter, setAvailabilityFilter] =
    useState<AvailabilityFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const availabilityPending = useRef(false);
  const deletionPending = useRef(false);
  const [availabilityDrafts, dispatchAvailability] = useReducer(availabilityDraftsReducer, {});
  const { startsAt, endsAt, reason, error: availabilityError, removalError } = availabilityDraftFor(availabilityDrafts, selectedPersonId);
  const { confirm: confirmTimezone, checking: confirmingTimezone } = useConfirmedTimezone(Boolean(startsAt || endsAt), { selectedPersonId, startsAt, endsAt, reason });
  const setAvailabilityError = (message: string | null) => {
    if (selectedPersonId) dispatchAvailability({ type: "error", personId: selectedPersonId, message });
  };
  const editAvailability = (values: Partial<{ startsAt: string; endsAt: string; reason: string }>) => {
    if (selectedPersonId) dispatchAvailability({ type: "edit", personId: selectedPersonId, values });
  };

  const summaryQuery = trpc.people.operationalSummary.useQuery(undefined, {
    enabled: isAuthenticated,
    ...transientReadOptions,
    refetchOnWindowFocus: false,
  });
  const timelineQuery = trpc.timeline.listByOrg.useQuery(
    { limit: 5 },
    { enabled: isAuthenticated, ...transientReadOptions, refetchOnWindowFocus: false }
  );
  const exceptionsQuery = trpc.people.listAvailabilityExceptions.useQuery(
    { personId: selectedPersonId ?? "" },
    { enabled: isAuthenticated && Boolean(selectedPersonId), ...transientReadOptions }
  );
  const createAvailabilityException =
    trpc.people.createAvailabilityException.useMutation({
      onError: (error, input) => dispatchAvailability({ type: "error", personId: input.personId, message: "Não foi possível registrar a indisponibilidade. " + error.message }),
      onSettled: () => { availabilityPending.current = false; },
      onSuccess: (created, input) => {
        dispatchAvailability({ type: "saved", personId: input.personId });
        // F2 · Lote 9: visitas já marcadas dentro da ausência voltam da API para a equipe remarcar ou transferir.
        const affected = Array.isArray((created as { affectedAppointments?: unknown[] } | null)?.affectedAppointments) ? (created as { affectedAppointments: unknown[] }).affectedAppointments.length : 0;
        if (affected) toast.warning(`${affected} visita(s) já marcada(s) caem nessa ausência. Remarque ou transfira em "Transferir responsabilidades".`);
        void Promise.allSettled([
          utils.people.operationalSummary.invalidate(),
          utils.people.agendaAvailability.invalidate({ personId: input.personId }),
          utils.people.listAvailabilityExceptions.invalidate({ personId: input.personId }),
        ]);
      },
    });
  const deleteAvailabilityException =
    trpc.people.deleteAvailabilityException.useMutation({
      onError: (error, input) => dispatchAvailability({ type: "removalError", personId: input.personId, message: "Não foi possível remover a indisponibilidade. " + error.message }),
      onSettled: () => { deletionPending.current = false; },
      onSuccess: (_, input) => {
        dispatchAvailability({ type: "removed", personId: input.personId });
        void Promise.allSettled([
          utils.people.operationalSummary.invalidate(),
          utils.people.agendaAvailability.invalidate({ personId: input.personId }),
          utils.people.listAvailabilityExceptions.invalidate({ personId: input.personId }),
        ]);
      },
    });

  const payload = normalizeObjectPayload<{ people?: OperationalPerson[]; unassigned?: { serviceOrders: number; overdueServiceOrders: number; appointments: number } }>(
    summaryQuery.data
  );
  const people = normalizeArrayPayload<OperationalPerson>(payload?.people);
  const selectedPerson =
    people.find(person => person.personId === selectedPersonId) ?? null;
  const exceptions = normalizeArrayPayload<AvailabilityException>(
    exceptionsQuery.data
  );
  const teamTimelineEvents = normalizeArrayPayload<TeamTimelineEvent>(
    normalizeObjectPayload<{ events?: TeamTimelineEvent[] }>(timelineQuery.data)
      ?.events ?? timelineQuery.data
  ).slice(0, 5);

  const roles = useMemo(
    () =>
      Array.from(new Set(people.map(person => person.role).filter(Boolean))),
    [people]
  );
  // Presentation-only filters preserve the relative order returned by
  // people.operationalSummary. No ranking or operational classification occurs here.
  const filteredPeople = useMemo(() => {
    const search = queryText.trim().toLowerCase();
    return people.filter(person => {
      if (registrationFilter !== "all" && person.status !== registrationFilter)
        return false;
      if (
        availabilityFilter !== "all" &&
        person.availabilityStatus !== availabilityFilter
      )
        return false;
      if (priorityFilter !== "all" && person.priority !== priorityFilter)
        return false;
      if (roleFilter !== "all" && person.role !== roleFilter) return false;
      if (!search) return true;
      return `${person.name} ${person.role} ${teamFunctionLabel(person.role)}`
        .toLowerCase()
        .includes(search);
    });
  }, [
    availabilityFilter,
    people,
    priorityFilter,
    queryText,
    registrationFilter,
    roleFilter,
  ]);

  const teamSummaryReady = summaryQuery.isSuccess && !summaryQuery.isFetching && !summaryQuery.isError && Array.isArray(payload?.people);
  const refresh = () => void summaryQuery.refetch();
  const submitAvailability = async () => {
    if (!selectedPersonId || availabilityPending.current || deletionPending.current || deleteAvailabilityException.isPending) return;
    if (!localeReady) { setAvailabilityError("Aguarde a confirmação do fuso da empresa."); return; }
    const interval = parseAvailabilityInterval(startsAt, endsAt, timezone);
    if (!interval.ok) { setAvailabilityError(interval.message); return; }
    setAvailabilityError(null);
    availabilityPending.current = true;
    try { await confirmTimezone(); } catch (error) { availabilityPending.current = false; reportUnconfirmed(error, setAvailabilityError); return; }
    createAvailabilityException.mutate({ personId: selectedPersonId, startsAt: interval.startsAt, endsAt: interval.endsAt, reason: reason.trim() || null });
  };

  if (isInitializing) {
    return (
      <AppPageShell>
        <AppPageLoadingState title="Carregando equipe operacional" />
      </AppPageShell>
    );
  }

  if (!isAuthenticated) {
    return (
      <AppPageShell>
        <AppPageErrorState
          description="Sua sessão expirou. Entre novamente para supervisionar a equipe."
          actionLabel="Entrar novamente"
          onAction={() => navigate("/login")}
        />
      </AppPageShell>
    );
  }

  const absenceSections = selectedPerson ? (
    <>
              {role === "ADMIN" ? (
                <AppSectionCard
                  className="space-y-3 p-4"
                  data-testid="availability-exception-form"
                >
                  <h3 className="font-semibold">Registrar indisponibilidade</h3>
                  {availabilityError ? <p role="alert" className="text-sm text-destructive">{availabilityError}</p> : null}
                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    <AppField
                      label="Início"
                      htmlFor="availability-exception-start"
                    >
                      <AppInput
                        id="availability-exception-start"
                        type="datetime-local"
                        disabled={createAvailabilityException.isPending || confirmingTimezone || deleteAvailabilityException.isPending}
                        value={startsAt}
                        onChange={event => editAvailability({ startsAt: event.target.value })}
                      />
                    </AppField>
                    <AppField
                      label="Fim"
                      htmlFor="availability-exception-end"
                    >
                      <AppInput
                        id="availability-exception-end"
                        type="datetime-local"
                        disabled={createAvailabilityException.isPending || confirmingTimezone || deleteAvailabilityException.isPending}
                        value={endsAt}
                        onChange={event => editAvailability({ endsAt: event.target.value })}
                      />
                    </AppField>
                  </div>
                  <AppField
                    label="Motivo"
                    htmlFor="availability-exception-reason"
                  >
                    <AppInput
                      id="availability-exception-reason"
                      disabled={createAvailabilityException.isPending || confirmingTimezone || deleteAvailabilityException.isPending}
                      value={reason}
                      maxLength={200}
                      onChange={event => editAvailability({ reason: event.target.value })}
                    />
                  </AppField>
                  <Button
                    disabled={
                      !startsAt ||
                      !endsAt ||
                      createAvailabilityException.isPending || confirmingTimezone || deleteAvailabilityException.isPending
                    }
                    onClick={submitAvailability}
                  >
                    Adicionar indisponibilidade
                  </Button>
                </AppSectionCard>
              ) : null}

              <AppSectionCard className="space-y-2 p-4">
                <h3 className="font-semibold">
                  Indisponibilidades registradas
                </h3>
                {removalError ? <p role="alert" className="text-sm text-destructive">{removalError}</p> : null}
                {exceptionsQuery.isLoading || (exceptionsQuery.isFetching && !exceptionsQuery.data) ? (
                  <AppPageLoadingState description="Carregando indisponibilidades..." />
                ) : exceptionsQuery.error && !exceptionsQuery.isFetching ? (
                  <AppPageErrorState
                    description="Não foi possível carregar as ausências; a situação da pessoa continua visível."
                    actionLabel="Tentar novamente"
                    onAction={() => void exceptionsQuery.refetch()}
                  />
                ) : exceptions.length === 0 ? (
                  <AppPageEmptyState
                    title="Nenhum registro"
                    description="Nenhuma ausência registrada."
                  />
                ) : (
                  exceptions.map(exception => (
                    <div
                      key={exception.id}
                      className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] p-2 text-sm"
                    >
                      <span className="min-w-0 break-words">
                        {formatDateTime(exception.startsAt)} até{" "}
                        {formatDateTime(exception.endsAt)} ·{" "}
                        {exception.reason ?? "Sem motivo informado"}
                      </span>
                      {role === "ADMIN" ? (
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={createAvailabilityException.isPending || confirmingTimezone || deleteAvailabilityException.isPending || exceptionsQuery.isFetching}
                          aria-label={`Remover indisponibilidade de ${selectedPerson.name}`}
                          onClick={() => setRemovingAbsence(exception)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      ) : null}
                    </div>
                  ))
                )}
              </AppSectionCard>
    </>
  ) : null;
  const removeAbsence = () => {
    const exception = removingAbsence;
    setRemovingAbsence(null);
    if (!exception || !selectedPersonId || deletionPending.current || availabilityPending.current) return;
    dispatchAvailability({ type: "removalError", personId: selectedPersonId, message: null });
    deletionPending.current = true;
    deleteAvailabilityException.mutate({ personId: selectedPersonId, exceptionId: exception.id });
  };

  return (
    <AppPageShell ref={mobile.anchorRef} className="operational-mobile-page gap-3">
      <MobileDetailBack visible={mobile.isOpen} onBack={mobile.back} label="Voltar à equipe" />
      <MobileDetailState visible={mobile.isOpen && !selectedPerson} loading={summaryQuery.isLoading} failed={summaryQuery.isError} onRetry={() => void summaryQuery.refetch()} />
      <div className={`${mobile.listClass} space-y-3`}>
      <AppOperationalHeader
        title="Equipe"
        icon={<Users />}
        description="Consulte funções na equipe, disponibilidade e capacidade para atribuir atendimentos."
        density="compact"
        primaryAction={
          canManage ? <Button onClick={() => setCreateOpen(true)}>Nova pessoa</Button> : undefined
        }
        secondaryActions={
          role === "ADMIN" ? (
            <Button variant="outline" onClick={() => navigate("/settings/access")}>
              Gerenciar convites e acessos
            </Button>
          ) : undefined
        }
        contextChips={
          <>
            <AppStatusBadge
              label={premiumSkin && !teamSummaryReady ? "Quantidade não confirmada" : `${people.length} ${people.length === 1 ? "pessoa" : "pessoas"}`}
              tone="neutral"
            />
            {premiumSkin && summaryQuery.isFetching ? (
              <AppStatusBadge label="Consultando a equipe" tone="neutral" />
            ) : (premiumSkin ? teamSummaryReady : Boolean(summaryQuery.data)) ? (
              null
            ) : (
              <AppStatusBadge
                label="Resumo da equipe indisponível"
                tone="warning"
              />
            )}
          </>
        }
      />

      {premiumSkin ? (
        <PeopleAvailabilityBoard people={people} ready={teamSummaryReady} value={availabilityFilter} onChange={setAvailabilityFilter} />
      ) : null}
      {premiumSkin ? (
        <TeamAttention ready={teamSummaryReady} unassigned={payload?.unassigned} people={people} onNavigate={navigate} onFilterPerson={openPerson} />
      ) : null}
      <AppFiltersBar className="min-w-0 flex-col items-stretch gap-2 border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2 md:flex-row md:items-center">
        <div className="min-w-0 flex-1 md:min-w-[16rem]">
          <label htmlFor="people-search" className="sr-only">
            Buscar pessoas
          </label>
          <AppInput
            id="people-search"
            value={queryText}
            onChange={event => setQueryText(event.target.value)}
            placeholder="Buscar por nome ou função"
            className="h-11 w-full md:h-9"
          />
        </div>
<ResponsiveDetails title="Mais filtros" controls>

        <div className="w-full md:min-w-[160px] md:w-auto">
          <AppSelect
            value={roleFilter}
            onValueChange={setRoleFilter}
            ariaLabel="Filtrar por função"
            options={[
              { value: "all", label: "Todas as funções" },
              ...roles.map(personRole => ({
                value: personRole,
                label: teamFunctionLabel(personRole),
              })),
            ]}
          />
        </div>

        <div className="w-full md:min-w-[160px] md:w-auto">
          <AppSelect
            value={registrationFilter}
            onValueChange={value =>
              setRegistrationFilter(value as RegistrationFilter)
            }
            ariaLabel="Filtrar por situação cadastral"
            options={[
              { value: "all", label: "Todas as situações" },
              { value: "ACTIVE", label: "Ativos" },
              { value: "INACTIVE", label: "Inativos" },
            ]}
          />
        </div>

        <div className="w-full md:min-w-[180px] md:w-auto">
          <AppSelect
            value={availabilityFilter}
            onValueChange={value =>
              setAvailabilityFilter(value as AvailabilityFilter)
            }
            ariaLabel="Filtrar por disponibilidade"
            options={[
              { value: "all", label: "Toda disponibilidade" },
              ...Object.entries(availabilityLabels).map(([value, label]) => ({
                value,
                label,
              })),
            ]}
          />
        </div>

        <div className="w-full md:min-w-[160px] md:w-auto">
          <AppSelect
            value={priorityFilter}
            onValueChange={value =>
              setPriorityFilter(value as PriorityFilter)
            }
            ariaLabel="Filtrar por prioridade"
            options={[
              { value: "all", label: "Todas as prioridades" },
              { value: "P0", label: "Prioridade P0" },
              { value: "P1", label: "Prioridade P1" },
              { value: "P2", label: "Prioridade P2" },
              { value: "P3", label: "Prioridade P3" },
            ]}
          />
        </div>
        <span className="text-xs text-[var(--text-muted)]">
          {filteredPeople.length} resultado(s)
        </span>

</ResponsiveDetails>
        {premiumSkin && (queryText || registrationFilter !== "all" || availabilityFilter !== "all" || priorityFilter !== "all" || roleFilter !== "all") ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => { setQueryText(""); setRegistrationFilter("all"); setAvailabilityFilter("all"); setPriorityFilter("all"); setRoleFilter("all"); }}>Limpar filtros</Button>
        ) : null}
</AppFiltersBar>

      </div>
      <div className={cn("grid min-w-0 grid-cols-1 gap-4", !premiumSkin && "xl:grid-cols-12")}>
        <AppSectionBlock
          title="Equipe operacional"
          subtitle={premiumSkin ? "Carga atual comparada à capacidade planejada de cada pessoa." : "Pessoas em ordem de prioridade, com disponibilidade, capacidade, contexto e recomendação."}
          className={cn("min-w-0", premiumSkin ? "col-span-full" : "xl:col-span-7", mobile.listClass)}
          compact
        >
          {summaryQuery.isLoading || (summaryQuery.isFetching && !payload) ? (
            <AppPageLoadingState description="Carregando equipe..." />
          ) : summaryQuery.error && !summaryQuery.isFetching ? (
            <AppPageErrorState
              description="O resumo da equipe está indisponível agora; não é possível confirmar se está tudo em dia."
              actionLabel="Tentar novamente"
              onAction={refresh}
            />
          ) : people.length === 0 ? (
            <AppPageEmptyState
              title="Nenhuma pessoa cadastrada"
              description="Cadastre uma pessoa para formar a equipe operacional."
            />
          ) : filteredPeople.length === 0 ? (
            <AppPageEmptyState
              title="Nenhum resultado"
              description="Nenhuma pessoa corresponde aos filtros selecionados."
            />
          ) : premiumSkin ? (
            <ul className="grid min-w-0 gap-3 lg:grid-cols-2">
              {filteredPeople.map(person => (
                <li key={person.personId} className="flex min-w-0 flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
                  <button type="button" id={`person-row-${person.personId}`} className="flex min-w-0 flex-1 flex-col gap-3 rounded-2xl p-4 text-left transition-colors hover:bg-[var(--accent-soft)]/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]" onClick={() => openPerson(person.personId)}>
                    <span className="flex min-w-0 items-center gap-3">
                      <UserAvatar name={person.name} size={44} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-semibold leading-tight">{person.name}</span>
                        <span className="block break-words text-sm text-[var(--text-secondary)]">{teamFunctionLabel(person.role)}{person.status === "ACTIVE" ? "" : " · Inativo"}</span>
                      </span>
                      <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-[var(--text-muted)]" />
                    </span>
                    {person.currentAvailabilityException ? (
                      <span className="block text-sm font-semibold text-[var(--danger)]">Ausente até {formatDateTime(person.currentAvailabilityException.endsAt)}</span>
                    ) : person.availabilityStatus === "UNAVAILABLE_SOON" && person.nextAvailabilityException ? (
                      <span className="block text-sm font-semibold text-[var(--warning)]">Ausência a partir de {formatDateTime(person.nextAvailabilityException.startsAt)}</span>
                    ) : null}
                    <span className="grid min-w-0 grid-cols-2 gap-4">
                      <CapacityMeter label="O.S. abertas" count={person.openServiceOrdersCount} limit={person.dailyServiceOrderCapacity} />
                      <CapacityMeter label="Agenda hoje" count={person.todayAppointmentsCount} limit={person.dailyAppointmentCapacity} />
                    </span>
                  </button>
                  {person.recommendedActionLabel && person.recommendedActionTarget ? (
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-4 py-2">
                      <p className="min-w-0 flex-1 basis-40 text-sm text-[var(--text-secondary)]">{person.interventionReason}</p>
                      <Button type="button" variant="outline" className="min-h-11" onClick={() => runOfficialRecommendation(person, { openPerson: () => openPerson(person.personId), navigate })}>{person.recommendedActionLabel}</Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <div className="space-y-2" data-testid="people-operational-list">
              {filteredPeople.map(person => {
                const hasRecommendation = Boolean(
                  person.recommendedActionLabel &&
                  person.recommendedActionTarget
                );
                return (
                  <article
                    key={person.personId}
                    className={cn(
                      "min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3",
                      premiumSkin && "md:p-4",
                      selectedPersonId === person.personId &&
                        "border-[var(--accent-primary)] bg-[var(--accent-soft)]/25"
                    )}
                  >
                    <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => { setSelectedPersonId(person.personId); mobile.open(); }}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {premiumSkin ? <span aria-hidden="true" className="hidden size-8 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--nx-brand-text)] md:grid">{person.name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toLocaleUpperCase("pt-BR") || "?"}</span> : null}
                          <h3 className="break-words text-sm font-semibold text-[var(--text-primary)]">
                            {person.name}
                          </h3>
                          <AppStatusBadge
                            label={registrationLabel(person.status)}
                            tone={
                              person.status === "ACTIVE" ? "success" : "neutral"
                            }
                          />
                        </div>
                        <p className="mt-1 text-xs text-[var(--text-secondary)]">
                          {teamFunctionLabel(person.role)}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <AppOperationalStatusBadge
                            status={person.operationalStatus}
                          />
                          <AppPriorityBadge priority={person.priority} />
                          <AppStatusBadge
                            label={
                              availabilityLabels[person.availabilityStatus]
                            }
                            tone={
                              person.availabilityStatus === "AVAILABLE"
                                ? "success"
                                : "warning"
                            }
                          />
                        </div>
                        <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
                          {person.interventionReason ??
                            person.operationalSummaryText ??
                            "Justificativa operacional indisponível"}
                        </p>
                        <p className="mt-1 text-xs text-[var(--text-muted)]">
                          Capacidade: O.S.{" "}
                          {formatOfficialNumber(
                            person.dailyServiceOrderCapacity,
                            "/dia"
                          )}{" "}
                          · Agenda{" "}
                          {formatOfficialNumber(
                            person.dailyAppointmentCapacity,
                            "/dia"
                          )}{" "}
                          · {capacityLabels[person.capacityStatus] ?? "Capacidade não informada"}
                        </p>
                      </button>
                      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                        <Button
                          size="sm"
                          disabled={!hasRecommendation}
                          onClick={() =>
                            runOfficialRecommendation(person, {
                              openPerson: () =>
                                (setSelectedPersonId(person.personId), mobile.open()),
                              navigate,
                            })
                          }
                        >
                          {person.recommendedActionLabel ??
                            "Recomendação indisponível"}
                        </Button>
                        <AppRowActionsDropdown
                          triggerLabel={`Ações de ${person.name}`}
                          items={[
                            {
                              label: "Abrir detalhe",
                              tone: "primary",
                              onSelect: () => { setSelectedPersonId(person.personId); mobile.open(); },
                            },
                            ...(canManage ? [{
                              label: "Editar pessoa",
                              onSelect: () => setEditPersonId(person.personId),
                            }] : []),
                            {
                              label: "Abrir agenda",
                              onSelect: () =>
                                navigate(
                                  `/appointments?personId=${person.personId}`
                                ),
                            },
                            {
                              label: "Abrir O.S.",
                              onSelect: () =>
                                navigate(
                                  `/service-orders?personId=${person.personId}`
                                ),
                            },
                          ]}
                        />
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </AppSectionBlock>

        {premiumSkin ? null : <AppContextWorkspace
          title="Detalhe da pessoa"
          subtitle="Contexto e fatos relacionados à pessoa selecionada."
          className={cn("min-w-0 xl:col-span-5", mobile.detailClass)}
        >
          {!selectedPerson ? (
            <AppPageEmptyState
              title="Selecione uma pessoa"
              description="Escolha alguém na equipe para consultar o contexto operacional."
            />
          ) : (
            <div className="min-w-0 space-y-3">
              <AppSectionCard className="min-w-0 space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="break-words text-xl font-semibold">
                      {selectedPerson.name}
                    </h2>
                    <p className="text-sm text-[var(--text-secondary)]">
                      {teamFunctionLabel(selectedPerson.role)}
                    </p>
                  </div>
                  {canManage ? <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditPersonId(selectedPerson.personId)}
                  >
                    Editar pessoa
                  </Button> : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <AppOperationalStatusBadge
                    status={selectedPerson.operationalStatus}
                  />
                  <AppPriorityBadge priority={selectedPerson.priority} />
                  <AppStatusBadge
                    label={
                      availabilityLabels[selectedPerson.availabilityStatus]
                    }
                    tone={
                      selectedPerson.availabilityStatus === "AVAILABLE"
                        ? "success"
                        : "warning"
                    }
                  />
                </div>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Capacidade de O.S.
                    </dt>
                    <dd>
                      {formatOfficialNumber(
                        selectedPerson.dailyServiceOrderCapacity,
                        "/dia"
                      )}{" "}
                      ·{" "}
                      {formatOfficialNumber(
                        selectedPerson.serviceOrderCapacityUsagePct,
                        "% usado"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Capacidade de agenda
                    </dt>
                    <dd>
                      {formatOfficialNumber(
                        selectedPerson.dailyAppointmentCapacity,
                        "/dia"
                      )}{" "}
                      ·{" "}
                      {formatOfficialNumber(
                        selectedPerson.appointmentCapacityUsagePct,
                        "% usado"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Carga
                    </dt>
                    <dd>{loadLabels[selectedPerson.loadStatus]}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Última atividade factual
                    </dt>
                    <dd>{formatDateTime(selectedPerson.lastActivityAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      O.S. abertas
                    </dt>
                    <dd>{selectedPerson.openServiceOrdersCount}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">
                      Agenda hoje
                    </dt>
                    <dd>{selectedPerson.todayAppointmentsCount}</dd>
                  </div>
                </dl>
              </AppSectionCard>

              <AppSectionCard
                className="space-y-3 p-4"
                data-testid="people-official-recommendation"
              >
                <p className="nexo-overline">Recomendação</p>
                <h3 className="text-base font-semibold">
                  {selectedPerson.recommendedActionLabel ??
                    "Recomendação indisponível"}
                </h3>
                <p className="text-sm text-[var(--text-secondary)]">
                  {selectedPerson.interventionReason ??
                    "Justificativa operacional indisponível"}
                </p>
                <Button
                  disabled={
                    !selectedPerson.recommendedActionLabel ||
                    !selectedPerson.recommendedActionTarget
                  }
                  onClick={() =>
                    runOfficialRecommendation(selectedPerson, {
                      openPerson: () =>
                        setSelectedPersonId(selectedPerson.personId),
                      navigate,
                    })
                  }
                >
                  {selectedPerson.recommendedActionLabel ??
                    "Recomendação indisponível"}
                </Button>
              </AppSectionCard>

              <AppSectionCard className="space-y-2 p-4">
                <h3 className="font-semibold">Relacionamento operacional</h3>
                <p className="text-sm">
                  Clientes ativos:{" "}
                  {formatOfficialNumber(
                    selectedPerson.customers?.activeCustomersCount
                  )}
                </p>
                <p className="text-sm">
                  O.S. concluídas:{" "}
                  {formatOfficialNumber(
                    selectedPerson.serviceOrders?.completedServiceOrdersCount
                  )}
                </p>
                <p className="text-sm">
                  Taxa de conclusão:{" "}
                  {formatOfficialNumber(
                    selectedPerson.serviceOrders?.completionRatePct,
                    "%"
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      navigate(
                        `/appointments?personId=${selectedPerson.personId}`
                      )
                    }
                  >
                    <CalendarClock className="mr-1.5 h-4 w-4" />
                    Abrir agenda
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      navigate(
                        `/service-orders?personId=${selectedPerson.personId}`
                      )
                    }
                  >
                    <Wrench className="mr-1.5 h-4 w-4" />
                    Abrir O.S.
                  </Button>
                </div>
              </AppSectionCard>

              <ResponsiveDetails title="Disponibilidade e ausências">
              {absenceSections}
              </ResponsiveDetails>
            </div>
          )}
        </AppContextWorkspace>}
      </div>

      <ResponsiveDetails title="Atividade recente da empresa">
      <AppSectionBlock
        title="Atividade recente da empresa"
        subtitle="Últimos registros gerais. O histórico de cada pessoa fica no cadastro dela."
        compact
      >
        {timelineQuery.isLoading ? (
          <AppPageLoadingState description="Carregando Timeline..." />
        ) : timelineQuery.error ? (
          <AppPageErrorState
            description="O histórico está indisponível agora. Equipe, detalhes e recomendações continuam acessíveis."
            actionLabel="Tentar Timeline novamente"
            onAction={() => void timelineQuery.refetch()}
          />
        ) : teamTimelineEvents.length === 0 ? (
          <AppPageEmptyState
            title="Timeline sem eventos"
            description="Nenhuma evidência histórica foi retornada."
          />
        ) : (
          <div className="space-y-2">
            {teamTimelineEvents.map((event, index) => (
              <article
                key={event.id ?? `event-${index}`}
                className="rounded-lg border border-[var(--border-subtle)] p-3"
              >
                <h3 className="text-sm font-semibold">
                  {timelineTitle(event)}
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  {event.personName ?? event.actorName ?? "Equipe"} ·{" "}
                  {event.entityName ?? event.customerName ?? "Operação"} ·{" "}
                  {formatDateTime(event.occurredAt ?? event.createdAt)}
                </p>
              </article>
            ))}
            <Button variant="outline" onClick={() => navigate("/timeline")}>
              Abrir Timeline completa
            </Button>
          </div>
        )}
      </AppSectionBlock>
      </ResponsiveDetails>

      <CreatePersonModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={refresh}
      />
      {premiumSkin ? (
        <DetailModal
          open={Boolean(selectedPerson && !editPersonId)}
          onOpenChange={open => { if (!open) { detailClosing.current = true; setSelectedPersonId(null); } }}
          onCloseAutoFocus={restoreRowFocus}
          title="Pessoa da equipe"
          description="Horários, jornada, cadastro, acesso e histórico da pessoa"
          icon={<UserRound />}
          size="lg"
        >
          {selectedPerson ? (
            <PersonWorkspace
              person={selectedPerson}
              recommendation={selectedPerson.recommendedActionLabel && selectedPerson.recommendedActionTarget ? (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--accent-soft)] p-4">
                  <p className="min-w-0 flex-1 basis-40 text-sm font-medium">{selectedPerson.interventionReason}</p>
                  <Button type="button" className="min-h-11" onClick={() => runOfficialRecommendation(selectedPerson, { openPerson: () => { if (canManage) setEditPersonId(selectedPerson.personId); }, navigate })}>{selectedPerson.recommendedActionLabel}</Button>
                </div>
              ) : null}
              absences={absenceSections}
              transfer={role === "ADMIN" ? (
                <section className="grid min-w-0 gap-2 rounded-2xl border border-[var(--border-subtle)] p-4" aria-label="Transferir responsabilidades">
                  <h3 className="text-sm font-semibold">Transferir responsabilidades</h3>
                  <p className="text-xs text-[var(--text-secondary)]">Para desligamento, ausência longa ou redistribuição. As visitas passam pela disponibilidade de quem recebe.</p>
                  <ResponsibilityTransfer personId={selectedPerson.personId} people={people} />
                </section>
              ) : null}
              canManage={canManage}
              onEdit={() => setEditPersonId(selectedPerson.personId)}
              onEditSchedule={() => { setScheduleOnly(true); setEditPersonId(selectedPerson.personId); }}
            />
          ) : null}
        </DetailModal>
      ) : null}
      <ConfirmDialog
        open={Boolean(removingAbsence)}
        title="Remover esta ausência?"
        description={removingAbsence ? `${formatDateTime(removingAbsence.startsAt)} até ${formatDateTime(removingAbsence.endsAt)}. A pessoa volta a constar sem ausência nesse período.` : ""}
        actionLabel="Remover ausência"
        cancelLabel="Voltar"
        isDangerous
        onCancel={() => setRemovingAbsence(null)}
        onConfirm={removeAbsence}
      />
      <EditPersonModal
        open={Boolean(editPersonId)}
        personId={editPersonId}
        scheduleOnly={scheduleOnly}
        onClose={() => { setEditPersonId(null); setScheduleOnly(false); }}
        onSaved={refresh}
      />
    </AppPageShell>
  );
}
