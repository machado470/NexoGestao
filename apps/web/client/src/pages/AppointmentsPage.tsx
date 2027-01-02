import { transientReadOptions } from "@/lib/read-query-retry";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { appointmentStatusFromRoute, personIdFromRoute } from "@/lib/route-filters";
import { useFormDiscardGuard } from "@/hooks/useFormDiscardGuard";
import { useConfirmedTimezone, useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, UNAVAILABLE_TIME, type Instant } from "@/lib/organization-locale";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import { useMobileDetailNavigation } from "@/hooks/useMobileDetailNavigation";
import { MobileDetailBack, MobileDetailState } from "@/components/MobileDetailBack";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  organizationDayRange,
  organizationToday,
  toLocalDateTimeInput,
  parseLocalDateTimeInput,
} from "@/lib/local-date-time";
import { InterruptedConfirmation } from "@/lib/dated-confirmation";
import { reprojectDraft } from "@/lib/organization-locale-state";
import { Fragment, useId, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CalendarCheck, CalendarClock, CalendarPlus, CheckCircle2 } from "lucide-react";
import { DetailModal, metricToneColor } from "@/components/nexo-ui";
import { AgendaDateStrip, agendaPeriod, type AgendaView } from "@/components/appointments/AgendaDateStrip";
import EditPersonModal from "@/components/EditPersonModal";
import { AppointmentPremiumDetail, appointmentOrderState } from "@/components/appointments/AppointmentPremiumDetail";
import { AgendaDayAvailability } from "@/components/appointments/AgendaDayAvailability";
import { AgendaTeamCapacity } from "@/components/appointments/AgendaTeamCapacity";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import { agendaTimelineDay, agendaTimelineTime, agendaTimelineAccent } from "@/components/appointments/agenda-timeline";
import { useLocation, useSearch } from "wouter";
import { AgendaViewSwitch } from "@/components/AgendaViewSwitch";
import { toast } from "sonner";
import { can } from "@/lib/rbac";
import { useAuth } from "@/contexts/AuthContext";
import { trpc } from "@/lib/trpc";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { cn } from "@/lib/utils";
import { normalizeArrayPayload } from "@/lib/query-helpers";
import type { OperationalSeverity } from "@/lib/operations/operational-intelligence";
import { Button } from "@/components/ui/button";
import { ConfirmModal, FormModal } from "@/components/app-modal-system";
import {
  AppField,
  AppForm,
  AppInput,
  AppPageShell,
  AppRowActionsDropdown,
  AppSelect,
  AppStatusBadge,
  AppTextarea,
} from "@/components/app-system";
import {
  AppFiltersBar,
  AppOperationalHeader,
  AppPageEmptyState,
  AppPageErrorState,
  AppPageLoadingState,
  AppPagination,
  AppSectionBlock,
} from "@/components/internal-page-system";
import CreateServiceOrderModal from "@/components/CreateServiceOrderModal";
import { PersonAssignmentWarning } from "@/components/PersonAssignmentWarning";
import { useAssigneeWarningTelemetry } from "@/hooks/useAssigneeWarningTelemetry";

type AppointmentStatus =
  | "SCHEDULED"
  | "CONFIRMED"
  | "CANCELED"
  | "DONE"
  | "NO_SHOW";

type AppointmentRow = {
  id?: string;
  customerId?: string;
  customer?: { id?: string; name?: string };
  assignedToPersonId?: string | null;
  personId?: string | null;
  title?: string | null;
  notes?: string | null;
  status?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  updatedAt?: string | null;
  seriesId?: string | null;
};

function parseDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function durationLabel(startsAt?: string | null, endsAt?: string | null) {
  const start = parseDate(startsAt);
  const end = parseDate(endsAt);
  if (!start || !end || end <= start) return "Duração não informada";
  return `${Math.round((end.getTime() - start.getTime()) / 60000)} min`;
}

function statusPresentation(status?: string | null) {
  const value = String(status ?? "SCHEDULED").toUpperCase();
  if (value === "CONFIRMED")
    return { label: "Confirmado", tone: "success" as const };
  if (value === "CANCELED")
    return { label: "Cancelado", tone: "danger" as const };
  if (value === "DONE") return { label: "Concluído", tone: "info" as const };
  if (value === "NO_SHOW")
    return { label: "Não compareceu", tone: "warning" as const };
  return { label: "Agendado", tone: "neutral" as const };
}

/** F2 · Lote 9: motivo, por visita, na prévia da série (mesmas validações da visita individual). */
const SERIES_AVAILABILITY_LABEL: Record<string, string> = {
  INACTIVE: "Responsável inativo",
  ABSENCE: "Ausência registrada",
  OFF_HOURS: "Fora da jornada",
  INVALID_SCHEDULE: "Jornada inválida",
  AMBIGUOUS_CIVIL_TIME: "Mudança de fuso",
  CAPACITY_REACHED: "Capacidade do dia atingida",
};

const AVAILABILITY_REFUSALS = new Set(["APPOINTMENT_OUTSIDE_AVAILABILITY", "APPOINTMENT_CAPACITY_REACHED"]);
/** F2 · Lote 8: mensagem da recusa por disponibilidade (código repassado pelo BFF em `data.upstreamCode`). */
export function availabilityRefusal(error: unknown): string | null {
  const candidate = error as { message?: string; data?: { upstreamCode?: string } } | null;
  const code = candidate?.data?.upstreamCode ?? null;
  if (!code || !AVAILABILITY_REFUSALS.has(code)) return null;
  return candidate?.message?.trim() || "O responsável não está disponível nesse horário.";
}

export default function AppointmentsPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { timezone, ready: localeReady } = useOrganizationLocale();
  const formatDateTime = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback);
  const dateValue = (value?: string | null) => timezone ? toLocalDateTimeInput(value, timezone).slice(0, 10) : "";

  const fieldId = useId();
  // Marcador tipado exigido pelo guardrail do Operating System. A página não
  // possui fonte oficial de severidade e, por isso, não renderiza nem deriva uma.
  const officialOperationalSeverity: OperationalSeverity | null = null;
  void officialOperationalSeverity;
  const [, navigate] = useLocation();
  const routeSearch = useSearch();
  const { isAuthenticated, role } = useAuth();
  const [availabilityBlock, setAvailabilityBlock] = useState<{ message: string; canOverride: boolean } | null>(null);
  const canCreateAppointment = Boolean(
    role && can(role, "appointments:create")
  );
  const canEditAppointment = Boolean(role && can(role, "appointments:update"));
  const canCreateOrder = Boolean(role && can(role, "orders:create"));
  const utils = trpc.useUtils();
  const params = useMemo(() => new URLSearchParams(routeSearch), [routeSearch]);
  const routeCustomerId = params.get("customerId");
  const routeAppointmentId = params.get("appointmentId") ?? params.get("id");
  const routeAction = params.get("action");
  const teamAvailable = useModuleAvailable("gestao_equipe");
  const canReadTeamSummary = Boolean(role && can(role, "people:manage")) && teamAvailable;
  const showTeamPanel = premiumSkin && !routeCustomerId && !routeAppointmentId;
  const [schedulePersonId, setSchedulePersonId] = useState<string | null>(null);
  useEffect(() => { if (!showTeamPanel || !canReadTeamSummary || !isAuthenticated) setSchedulePersonId(null); }, [showTeamPanel, canReadTeamSummary, isAuthenticated]);
  const teamSummaryQuery = trpc.people.operationalSummary.useQuery(undefined, {
    ...transientReadOptions,
    enabled: isAuthenticated && showTeamPanel && canReadTeamSummary,
  });
  const refreshTeamSummary = () => {
    if (showTeamPanel && canReadTeamSummary) void Promise.allSettled([utils.people.operationalSummary.invalidate(), utils.people.agendaAvailability.invalidate()]);
  };
  const mobile = useMobileDetailNavigation(premiumSkin ? null : routeAppointmentId);
  const [premiumDetailOpen, setPremiumDetailOpen] = useState(Boolean(routeAppointmentId));
  useEffect(() => { if (premiumSkin && routeAppointmentId) setPremiumDetailOpen(true); }, [premiumSkin, routeAppointmentId]);

  const [queryText, setQueryText] = useState("");
  // O dia acompanha a troca entre Calendário e Lista (?date=AAAA-MM-DD).
  const routeDay = params.get("date");
  const [dateFilter, setDateFilter] = useState(() => premiumSkin && routeDay && /^\d{4}-\d{2}-\d{2}$/.test(routeDay) && organizationDayRange(routeDay) ? routeDay : "");
  const [agendaView, setAgendaView] = useState<AgendaView>(() => { const view = params.get("view"); return dateFilter && (view === "week" || view === "month") ? view : "day"; });
  const awaitingClock = Boolean(dateFilter) && !localeReady;
  const selectedPeriod = dateFilter && localeReady ? agendaPeriod(dateFilter, premiumSkin ? agendaView : "day", timezone) : null;
  const selectAgendaDay = (day: string) => { setAgendaView("day"); setDateFilter(day); setPage(1); };
  // Alertas e Pessoas chegam com o filtro na URL (?status=pending-confirmation, ?personId=).
  const routeStatus = appointmentStatusFromRoute(params);
  const routePersonId = personIdFromRoute(params);
  const [statusFilter, setStatusFilter] = useState<string>(routeStatus ?? "all");
  const [responsibleFilter, setResponsibleFilter] = useState<string>(routePersonId ?? "all");
  useEffect(() => {
    if (!routeStatus && !routePersonId) return;
    setStatusFilter(routeStatus ?? "all");
    setResponsibleFilter(routePersonId ?? "all");
  }, [routeStatus, routePersonId, routeSearch]);
  const [selectedId, setSelectedId] = useState<string | null>(
    routeAppointmentId
  );
  const detailOriginRef = useRef<HTMLElement | null>(null);
  const detailClosingRef = useRef(false);
  const openAppointmentDetail = (id: string, trigger?: HTMLElement) => {
    setSelectedId(id);
    if (premiumSkin) {
      detailClosingRef.current = false;
      detailOriginRef.current = trigger ?? document.getElementById(`appointment-row-${id}`);
      setPremiumDetailOpen(true);
    } else mobile.open();
  };
  const restoreAppointmentDetailFocus = (event: Event) => {
    if (!detailClosingRef.current) return;
    event.preventDefault();
    detailClosingRef.current = false;
    const origin = detailOriginRef.current;
    detailOriginRef.current = null;
    if (origin?.isConnected && !origin.matches(":disabled")) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    document.getElementById("appointment-search")?.focus({ preventScroll: true });
  };
  const [page, setPage] = useState(1);
  const [openModal, setOpenModal] = useState(false);
  useEffect(() => { if (!openModal) setAvailabilityBlock(null); }, [openModal]);
  useCreateFromRoute("appointments:create", setOpenModal);
  const createTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [cancelFollowing, setCancelFollowing] = useState<AppointmentRow | null>(null);
  const [cancelSingleId, setCancelSingleId] = useState<string | null>(null);
  const [editing, setEditing] = useState<AppointmentRow | null>(null);
  const [openServiceOrderModal, setOpenServiceOrderModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const openedRouteAction = useRef<string | null>(null);
  const pageSize = 8;

  const debouncedSearch = useDebouncedValue(queryText);

  const appointmentListInput = useMemo(
    () => ({
      page,
      id: routeAppointmentId || undefined,
      limit: pageSize,
      search: debouncedSearch || undefined,
      status: statusFilter === 'all' ? undefined : statusFilter as 'SCHEDULED' | 'CONFIRMED' | 'CANCELED' | 'DONE' | 'NO_SHOW',
      from: selectedPeriod?.from,
      to: selectedPeriod?.to,
      ...(responsibleFilter === "all"
        ? {}
        : { assignedToPersonId: responsibleFilter }),
      ...(routeCustomerId ? { customerId: routeCustomerId } : {}),
    }),
    [responsibleFilter, routeCustomerId, routeAppointmentId, page, debouncedSearch, statusFilter, selectedPeriod?.from, selectedPeriod?.to]
  );
  const appointmentsQuery = trpc.appointments.page.useQuery(
    appointmentListInput,
    { enabled: isAuthenticated && !awaitingClock, ...transientReadOptions }
  );
  // Counts use the official paginated total for the organization-local day.
  const today = localeReady ? organizationToday(timezone) : "";
  const todayRange = today ? organizationDayRange(today, timezone) : undefined;
  const todayScope = { page: 1, limit: 1, from: todayRange?.from, to: todayRange?.to,
    ...(routeCustomerId ? { customerId: routeCustomerId } : {}),
    ...(routeAppointmentId ? { id: routeAppointmentId } : {}),
  };
  const countOptions = { ...transientReadOptions, enabled: premiumSkin && isAuthenticated && localeReady && Boolean(todayRange) };
  const todayTotal = trpc.appointments.page.useQuery(todayScope, countOptions);
  const todayConfirmed = trpc.appointments.page.useQuery({ ...todayScope, status: "CONFIRMED" }, countOptions);
  const todayScheduled = trpc.appointments.page.useQuery({ ...todayScope, status: "SCHEDULED" }, countOptions);
  const todayDone = trpc.appointments.page.useQuery({ ...todayScope, status: "DONE" }, countOptions);
  const customersQuery = trpc.customers.list.useQuery(undefined, {
    enabled: isAuthenticated,
    ...transientReadOptions,
  });
  const peopleQuery = trpc.people.assignees.useQuery(undefined, {
    enabled: isAuthenticated,
    ...transientReadOptions,
  });
  const serviceOrdersQuery = trpc.serviceOrders.list.useQuery(
    { page: 1, limit: 100 },
    { enabled: isAuthenticated, ...transientReadOptions }
  );

  const appointments = useMemo(
    () => normalizeArrayPayload<AppointmentRow>(appointmentsQuery.data?.items),
    [appointmentsQuery.data]
  );
  const customers = useMemo(
    () => normalizeArrayPayload<any>(customersQuery.data),
    [customersQuery.data]
  );
  const people = useMemo(
    () => normalizeArrayPayload<any>(peopleQuery.data),
    [peopleQuery.data]
  );
  const availabilityPeople = people.filter(person => typeof person.id === "string" && typeof person.name === "string").map(person => ({id: String(person.id), name: String(person.name)}));
  const availabilityEnabled = isAuthenticated && showTeamPanel && canReadTeamSummary && localeReady &&
    agendaView === "day" && Boolean(selectedPeriod) && !peopleQuery.isError && availabilityPeople.some(person => person.id === responsibleFilter);
  const availabilityQuery = trpc.people.agendaAvailability.useQuery({personId: responsibleFilter, date: dateFilter}, {
    ...transientReadOptions, enabled: availabilityEnabled, staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always",
  });
  const serviceOrders = useMemo(
    () => normalizeArrayPayload<any>(serviceOrdersQuery.data),
    [serviceOrdersQuery.data]
  );
  const customerNames = useMemo(
    () =>
      new Map(
        customers.map(item => [String(item.id), String(item.name ?? "Cliente")])
      ),
    [customers]
  );
  const peopleNames = useMemo(
    () =>
      new Map(
        people.map(item => [
          String(item.id),
          String(item.name ?? "Responsável"),
        ])
      ),
    [people]
  );
  const orderByAppointment = useMemo(
    () =>
      new Map(
        serviceOrders
          .filter(item => item?.appointmentId)
          .map(item => [String(item.appointmentId), item])
      ),
    [serviceOrders]
  );

  // Transformação exclusivamente visual: associa nomes e vínculos persistidos.
  // Não deriva atraso, conflito, risco, prioridade, capacidade ou próxima ação.
  const rows = useMemo(
    () =>
      appointments.map(item => {
        const customerId = String(item.customerId ?? item.customer?.id ?? "");
        const responsibleId = String(
          item.assignedToPersonId ?? item.personId ?? ""
        );
        return {
          item,
          id: String(item.id ?? ""),
          customerId,
          customerName:
            item.customer?.name ??
            customerNames.get(customerId) ??
            "Cliente não identificado",
          responsibleId,
          responsibleName: peopleNames.get(responsibleId) ?? "Sem responsável",
          status: String(item.status ?? "SCHEDULED").toUpperCase(),
          order: orderByAppointment.get(String(item.id ?? "")) ?? null,
        };
      }),
    [appointments, customerNames, orderByAppointment, peopleNames]
  );

  // Filtros selecionam somente fatos persistidos; a ordem original do contrato é preservada.
  const filteredRows = useMemo(() => {
    const search = queryText.trim().toLocaleLowerCase("pt-BR");
    return rows.filter(row => {
      if (routeCustomerId && row.customerId !== routeCustomerId) return false;
      if (dateFilter) {
        const day = dateValue(row.item.startsAt);
        if (!selectedPeriod || day < selectedPeriod.firstDay || day > selectedPeriod.lastDay) return false;
      }
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (
        search &&
        !`${row.customerName} ${row.item.title ?? ""} ${row.item.notes ?? ""}`
          .toLocaleLowerCase("pt-BR")
          .includes(search)
      )
        return false;
      return true;
    });
  }, [dateFilter, selectedPeriod?.firstDay, selectedPeriod?.lastDay, queryText, routeCustomerId, rows, statusFilter, timezone]);
  const paginatedRows = filteredRows;
  const selected = filteredRows.find(row => row.id === selectedId) ?? null;
  const detailOrderQuery = trpc.serviceOrders.page.useQuery(
    { appointmentId: selected?.id || undefined, page: 1, limit: 2 },
    { ...transientReadOptions, enabled: premiumSkin && isAuthenticated && premiumDetailOpen && Boolean(selected?.id), staleTime: 0, refetchOnMount: "always" }
  );
  const detailOrder = appointmentOrderState(
    detailOrderQuery.isError || detailOrderQuery.isFetching ? undefined : detailOrderQuery.data,
    selected?.id ?? ""
  );

  useEffect(
    () => setPage(1),
    [dateFilter, agendaView, queryText, responsibleFilter, statusFilter]
  );
  useEffect(() => {
    if (routeAppointmentId) setSelectedId(routeAppointmentId);
  }, [routeAppointmentId]);
  useEffect(() => {
    const key = `${routeAppointmentId ?? ""}:${routeAction ?? ""}`;
    if (
      !canEditAppointment ||
      routeAction !== "reschedule" ||
      !selected ||
      openedRouteAction.current === key
    )
      return;
    openedRouteAction.current = key;
    setEditing(selected.item);
    setOpenModal(true);
  }, [routeAction, routeAppointmentId, selected, canEditAppointment]);

  const timelineQuery = trpc.timeline.listByCustomer.useQuery(
    { customerId: selected?.customerId ?? "", limit: 25 },
    { enabled: isAuthenticated && Boolean(selected?.customerId) && (!premiumSkin || premiumDetailOpen), ...transientReadOptions }
  );
  const timeline = useMemo(
    () => normalizeArrayPayload<any>(timelineQuery.data),
    [timelineQuery.data]
  );
  const savingAppointment = useRef(false);
  const createMutation = trpc.appointments.create.useMutation();
  const updateMutation = trpc.appointments.update.useMutation();
  const previewSeries = trpc.appointments.previewSeries.useMutation();
  const createSeries = trpc.appointments.createSeries.useMutation();
  const cancelSeries = trpc.appointments.cancelSeries.useMutation();
  const rescheduleSeries = trpc.appointments.rescheduleSeries.useMutation();
  const seriesAttempts = useRef(new Map<string, string>());
  const [reviewedSeries, setReviewedSeries] = useState<{
    fingerprint: string;
    visits: { startsAt: string; endsAt: string; conflict: boolean; availability?: string | null }[];
  } | null>(null);
  const assigneeWarningTelemetry = useAssigneeWarningTelemetry("APPOINTMENT");
  const [form, setForm] = useState({
    customerId: "",
    date: "",
    time: "",
    status: "SCHEDULED" as AppointmentStatus,
    notes: "",
    assignedToPersonId: "unassigned",
    durationMinutes: "60",
    cadence: "SINGLE" as "SINGLE" | "WEEKLY" | "BIWEEKLY",
    visitCount: "2",
    editScope: "SINGLE" as "SINGLE" | "FOLLOWING",
  });

  const initialForm = useRef(form);
  const openDraft = useRef<{ open: boolean; editing: typeof editing }>({ open: false, editing: null });
  const { confirm: confirmTimezone, checking } = useConfirmedTimezone(openModal, form);
  useEffect(() => {
    if (!openModal) {
      openDraft.current = { open: false, editing: null };
      assigneeWarningTelemetry.reset();
      return;
    }
    setReviewedSeries(null);
    const start = parseDate(editing?.startsAt);
    const end = parseDate(editing?.endsAt);
    const initial = {
      customerId: String(
        editing?.customerId ?? editing?.customer?.id ?? routeCustomerId ?? ""
      ),
      date: toLocalDateTimeInput(start, timezone).slice(0, 10),
      time: toLocalDateTimeInput(start, timezone).slice(11, 16),
      status: String(
        editing?.status ?? "SCHEDULED"
      ).toUpperCase() as AppointmentStatus,
      notes: String(editing?.notes ?? ""),
      assignedToPersonId: String(
        editing?.assignedToPersonId ?? editing?.personId ?? "unassigned"
      ),
      durationMinutes:
        start && end
          ? String(
              Math.max(
                15,
                Math.round((end.getTime() - start.getTime()) / 60000)
              )
            )
          : "60",
      cadence: "SINGLE" as const,
      visitCount: "2",
      editScope: "SINGLE" as const,
    };
    const before = initialForm.current, sameDraft = openDraft.current.open && openDraft.current.editing === editing;
    openDraft.current = { open: true, editing };
    initialForm.current = initial;
    // Só o fuso mudou com o formulário aberto: o que foi digitado fica.
    setForm(current => sameDraft ? { ...current, ...reprojectDraft(current, before, { ...current, date: initial.date, time: initial.time }) } : initial);
  }, [assigneeWarningTelemetry.reset, editing, openModal, routeCustomerId, timezone]);

  const recurring = !editing && form.cadence !== "SINGLE";
  const canRescheduleFollowing = Boolean(editing?.seriesId && editing.updatedAt &&
    ["SCHEDULED", "CONFIRMED"].includes(editing.status ?? ""));
  const reschedulingFollowing = Boolean(editing) && form.editScope === "FOLLOWING";
  const saving = createMutation.isPending || updateMutation.isPending || createSeries.isPending || rescheduleSeries.isPending || checking;
  const seriesStart = recurring && localeReady
    ? parseLocalDateTimeInput(`${form.date}T${form.time}`, undefined, timezone)
    : null;
  const seriesDuration = Number(form.durationMinutes);
  const visitCount = Number(form.visitCount);
  const seriesInput = form.cadence !== "SINGLE" && seriesStart &&
    Number.isInteger(seriesDuration) && seriesDuration >= 15 && seriesDuration < 10080 &&
    Number.isInteger(visitCount) && visitCount >= 2 && visitCount <= 12
    ? {
        startsAt: seriesStart.toISOString(),
        endsAt: new Date(seriesStart.getTime() + seriesDuration * 60000).toISOString(),
        assignedToPersonId: form.assignedToPersonId === "unassigned" ? undefined : form.assignedToPersonId,
        cadence: form.cadence,
        count: visitCount,
      }
    : null;
  const previewFingerprint = seriesInput ? JSON.stringify(seriesInput) : "";
  const currentPreview = reviewedSeries?.fingerprint === previewFingerprint ? reviewedSeries : null;
  const seriesReady = Boolean(currentPreview && !currentPreview.visits.some(visit => visit.conflict));

  async function reviewSeries() {
    if (!seriesInput || previewSeries.isPending || savingAppointment.current) return;
    setReviewedSeries(null);
    try {
      const visits = await previewSeries.mutateAsync(seriesInput);
      setReviewedSeries({ fingerprint: previewFingerprint, visits });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível consultar a série.");
    }
  }

  const discardGuard = useFormDiscardGuard({
    open: openModal,
    guardNavigation: true,
    dirty: JSON.stringify(form) !== JSON.stringify(initialForm.current),
    blocked: savingAppointment.current || saving || previewSeries.isPending,
    onDiscard: () => { setOpenModal(false); setEditing(null); },
  });

  async function saveAppointment(event: React.FormEvent, allowOutsideAvailability = false) {
    event.preventDefault();
    setAvailabilityBlock(null);
    if (savingAppointment.current || previewSeries.isPending) return;
    if (recurring && (!seriesInput || !seriesReady)) {
      toast.error("Confira a prévia da série antes de salvar.");
      return;
    }
    if (reschedulingFollowing && !canRescheduleFollowing) {
      toast.error("Não foi possível confirmar a série. Reabra o agendamento para tentar novamente.");
      return;
    }
    if (!localeReady) { toast.error("Aguarde a confirmação do fuso da empresa."); return; }
    const startsAt = parseLocalDateTimeInput(
      `${form.date}T${form.time}`,
      editing?.startsAt,
      timezone
    );
    if (!form.customerId || !startsAt) {
      toast.error("Informe cliente, data e hora válidos no fuso da empresa. Horários ambíguos não são aceitos.");
      return;
    }
    const endsAt = new Date(
      startsAt.getTime() +
        Math.max(15, Number(form.durationMinutes) || 60) * 60000
    );
    savingAppointment.current = true;
    try {
      await confirmTimezone();
      const assignedToPersonId =
        form.assignedToPersonId === "unassigned"
          ? undefined
          : form.assignedToPersonId;
      assigneeWarningTelemetry.trackConfirmed(assignedToPersonId, editing?.id);
      if (editing?.id && reschedulingFollowing && editing.updatedAt) {
        await rescheduleSeries.mutateAsync({
          id: editing.id, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(),
          expectedUpdatedAt: editing.updatedAt,
          ...(allowOutsideAvailability ? { allowOutsideAvailability: true } : {}),
        });
      } else if (editing?.id) {
        await updateMutation.mutateAsync({
          id: editing.id,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          status: form.status,
          notes: form.notes.trim() || undefined,
          assignedToPersonId:
            form.assignedToPersonId === "unassigned"
              ? null
              : form.assignedToPersonId,
          expectedUpdatedAt: editing.updatedAt ?? undefined,
          ...(allowOutsideAvailability ? { allowOutsideAvailability: true } : {}),
        });
      } else if (recurring && seriesInput) {
        const payload = { ...seriesInput, customerId: form.customerId, notes: form.notes.trim() || undefined };
        const fingerprint = JSON.stringify(payload);
        const entryKey = seriesAttempts.current.get(fingerprint) ?? crypto.randomUUID();
        seriesAttempts.current.set(fingerprint, entryKey);
        await createSeries.mutateAsync({ ...payload, entryKey, ...(allowOutsideAvailability ? { allowOutsideAvailability: true } : {}) });
        seriesAttempts.current.delete(fingerprint);
      } else {
        await createMutation.mutateAsync({
          customerId: form.customerId,
          assignedToPersonId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          status: form.status,
          notes: form.notes.trim() || undefined,
          ...(allowOutsideAvailability ? { allowOutsideAvailability: true } : {}),
        });
      }
      setSuccessMessage(
        editing
          ? reschedulingFollowing ? "Próximas visitas reagendadas." : "Agendamento atualizado."
          : recurring ? "Série de agendamentos criada." : "Agendamento criado."
      );
      setOpenModal(false);
      setEditing(null);
      refreshTeamSummary();
      void Promise.all([
        utils.appointments.list.invalidate(),
        utils.appointments.page.invalidate(),
        utils.timeline.listByCustomer.invalidate(),
      ]).catch(() => toast.warning("Agendamento salvo. Atualize a consulta para conferir os dados."));
    } catch (error: any) {
      // F2 · Lote 8: recusa por jornada, ausência ou capacidade fica visível no formulário;
      // gestores podem confirmar a exceção (registrada na auditoria).
      if (error instanceof InterruptedConfirmation) return;
      const blocked = availabilityRefusal(error);
      if (blocked) setAvailabilityBlock({ message: blocked, canOverride: role === "ADMIN" || role === "MANAGER" });
      else toast.error(error?.message ?? "Não foi possível salvar o agendamento.");
    } finally {
      savingAppointment.current = false;
    }
  }

  async function updateStatus(id: string, status: AppointmentStatus) {
    if (!canEditAppointment) return;
    const appointment = appointments.find(item => String(item.id) === id);
    if (premiumSkin && !appointment?.updatedAt) { toast.error("Atualize a agenda antes de alterar o status."); return; }
    try {
      await updateMutation.mutateAsync({
        id,
        status,
        expectedUpdatedAt: appointment?.updatedAt ?? undefined,
      });
      refreshTeamSummary();
      await utils.appointments.list.invalidate();
      await utils.appointments.page.invalidate();
      if (premiumSkin) { if (premiumDetailOpen && !cancelSingleId) detailClosingRef.current = true; setPremiumDetailOpen(false); setCancelSingleId(null); }
      void utils.timeline.listByCustomer.invalidate().catch(() => {});
      setSuccessMessage(
        status === "CONFIRMED"
          ? "Agendamento confirmado."
          : "Agendamento cancelado."
      );
    } catch (error: any) {
      toast.error(error?.message ?? "Não foi possível atualizar a situação.");
    }
  }

  async function confirmCancelFollowing() {
    if (!canEditAppointment || !cancelFollowing?.updatedAt || cancelSeries.isPending) return;
    try {
      const result = await cancelSeries.mutateAsync({
        id: String(cancelFollowing.id),
        expectedUpdatedAt: cancelFollowing.updatedAt,
      });
      setCancelFollowing(null);
      setSuccessMessage(result.visitIds.length === 1
        ? "Uma visita cancelada."
        : `${result.visitIds.length} visitas canceladas.`);
      refreshTeamSummary();
      void Promise.all([
        utils.appointments.list.invalidate(),
        utils.appointments.page.invalidate(),
        utils.timeline.listByCustomer.invalidate(),
      ]).catch(() => toast.warning("Cancelamento salvo. Atualize a consulta para conferir os dados."));
    } catch (error: any) {
      toast.error(error?.message ?? "Não foi possível cancelar as visitas da série.");
    }
  }

  const factualCounts = {
    total: appointments.length,
    scheduled: appointments.filter(
      item => String(item.status).toUpperCase() === "SCHEDULED"
    ).length,
    confirmed: appointments.filter(
      item => String(item.status).toUpperCase() === "CONFIRMED"
    ).length,
    done: appointments.filter(
      item => String(item.status).toUpperCase() === "DONE"
    ).length,
  };

  const detailContent = (
    <>
      {!selected ? (
              <AppPageEmptyState
                title="Nenhum agendamento em foco"
                description="Abra um item para consultar contexto, execução relacionada e evidências."
              />
            ) : (
              <div className="grid min-w-0 gap-4 lg:grid-cols-2">
                <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 break-words font-semibold text-[var(--text-primary)]">
                      {selected.customerName}
                    </h3>
                    <AppStatusBadge
                      {...statusPresentation(selected.item.status)}
                    />
                  </div>
                  <dl className="mt-3 grid min-w-0 gap-3 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-[var(--text-muted)]">Data e hora</dt>
                      <dd className="break-words text-[var(--text-primary)]">
                        {formatDateTime(selected.item.startsAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">Duração</dt>
                      <dd className="text-[var(--text-primary)]">
                        {durationLabel(
                          selected.item.startsAt,
                          selected.item.endsAt
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">Responsável</dt>
                      <dd className="break-words text-[var(--text-primary)]">
                        {selected.responsibleName}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-muted)]">
                        Execução relacionada
                      </dt>
                      <dd className="break-words text-[var(--text-primary)]">
                        {serviceOrdersQuery.isError
                          ? "Vínculo indisponível"
                          : selected.order?.id
                            ? String(selected.order.title ?? "O.S. vinculada")
                            : "Nenhuma O.S. vinculada"}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-[var(--text-muted)]">
                        Contexto / observação
                      </dt>
                      <dd className="break-words whitespace-pre-wrap text-[var(--text-primary)]">
                        {selected.item.notes ||
                          selected.item.title ||
                          "Não informado"}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      disabled={!canEditAppointment}
                      onClick={() => {
                        setEditing(selected.item);
                        setOpenModal(true);
                      }}
                    >
                      Editar/Remarcar
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        navigate(`/customers?customerId=${selected.customerId}`)
                      }
                      disabled={!selected.customerId}
                    >
                      Abrir cliente
                    </Button>
                  </div>
                </div>
                <ResponsiveDetails title="Histórico do agendamento">
                <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
                  <h3 className="font-semibold text-[var(--text-primary)]">
                    Evidências
                  </h3>
                  {timelineQuery.isLoading ? (
                    <AppPageLoadingState description="Carregando evidências..." />
                  ) : timelineQuery.isError ? (
                    <AppPageErrorState
                      description="Evidências indisponíveis; os fatos do agendamento permanecem visíveis."
                      actionLabel="Tentar novamente"
                      onAction={() => void timelineQuery.refetch()}
                    />
                  ) : timeline.length === 0 ? (
                    <AppPageEmptyState
                      title="Sem evidências"
                      description="Nenhum acontecimento registrado para este cliente."
                    />
                  ) : (
                    <ul className="mt-3 grid min-w-0 gap-2">
                      {timeline.slice(0, 5).map((event, index) => (
                        <li
                          key={String(event.id ?? index)}
                          className="min-w-0 break-words border-l-2 border-[var(--border-subtle)] pl-3 text-sm text-[var(--text-secondary)]"
                        >
                          {String(
                            event.description ??
                              event.summary ??
                              event.action ??
                              "Evento registrado"
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </ResponsiveDetails>
              </div>
            )}
    </>
  );

  return (
    <AppPageShell ref={mobile.anchorRef} data-agenda={premiumSkin ? "premium" : undefined} className={cn("operational-mobile-page mobile-module-page", premiumSkin && "nexo-dash min-w-0 gap-3")}>
      <MobileDetailBack visible={mobile.isOpen} onBack={mobile.back} label="Voltar aos agendamentos" />
      <MobileDetailState visible={mobile.isOpen && !selected} loading={appointmentsQuery.isLoading} failed={appointmentsQuery.isError} onRetry={() => void appointmentsQuery.refetch()} />
      <div data-testid="appointments-operational-page" className="contents">
        <div className={`${mobile.listClass} space-y-3`}>
        {premiumSkin ? (
          <section aria-label="Agenda" className="nexo-dash-hero relative isolate overflow-hidden rounded-xl border border-[var(--border-subtle)] p-3 sm:px-4">
            <svg aria-hidden="true" viewBox="0 0 200 120" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-[45%]" fill="none">
              <path d="M60 120 C120 110 150 80 200 20" stroke="var(--accent-primary)" strokeOpacity="0.35" strokeWidth="1.2" />
              <path d="M100 120 C150 105 175 80 200 55" stroke="var(--accent-primary)" strokeOpacity="0.22" strokeWidth="1.2" />
            </svg>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><CalendarDays className="size-5" /></span>
              <div className="min-w-0 flex-1"><h1 className="text-xl font-bold leading-tight tracking-tight sm:text-2xl">Agenda</h1><p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">Atendimentos, horários e responsáveis.</p></div>
              {canCreateAppointment && <button type="button" data-create-focus="appointment" onClick={event => { createTriggerRef.current = event.currentTarget; setEditing(null); setOpenModal(true); }} className="nexo-brand-action flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)] min-[480px]:w-auto"><CalendarPlus className="size-[18px]" />Novo agendamento</button>}
            </div>
          </section>
        ) : <>
        <MobileModuleHeader title="Agenda" description="Atendimentos, horários e responsáveis."
          context={appointmentsQuery.isSuccess ? `${appointments.length} ${appointments.length === 1 ? "agendamento" : "agendamentos"} nesta página` : undefined}
          primaryAction={canCreateAppointment ? <Button className="min-h-11" data-create-focus="appointment" onClick={event => {createTriggerRef.current = event.currentTarget;setEditing(null);setOpenModal(true);}}>Novo agendamento</Button> : undefined}
        />
        <div className="hidden md:block">
        <AppOperationalHeader
          title={premiumSkin ? "Agenda" : "Agendamentos"}
          description="Organize o que vai acontecer, quando, com quem e o que precisa ser preparado."
          density="compact"
          contextChips={
            appointmentsQuery.isSuccess ? (
              <span className="text-sm text-[var(--text-secondary)]">
                {appointments.length}{" "}
                {appointments.length === 1
                  ? "agendamento carregado"
                  : "agendamentos carregados"}
                {routeCustomerId
                  ? " para o cliente selecionado"
                  : " no escopo atual"}
              </span>
            ) : null
          }
          primaryAction={
            <Button
              disabled={!canCreateAppointment}
              data-create-focus="appointment"
              onClick={event => {
                createTriggerRef.current = event.currentTarget;
                setEditing(null);
                setOpenModal(true);
              }}
            >
              Novo agendamento
            </Button>
          }
        />
        </div>
        </>}
        <AgendaViewSwitch current="/appointments" day={dateFilter || undefined} />
        </div>
        <div className={cn("grid min-w-0", premiumSkin ? "gap-3" : "gap-4")}>
          {premiumSkin ? (
            <section aria-label="Indicadores de hoje" className="agenda-metrics grid min-w-0 grid-cols-2 gap-2">
              {([
                { label: "Agendamentos de hoje", short: "Hoje", query: todayTotal, status: "all", tone: "orange", icon: <CalendarDays /> },
                { label: "Confirmados", short: "Confirm.", query: todayConfirmed, status: "CONFIRMED", tone: "green", icon: <CalendarCheck /> },
                { label: "A confirmar", short: "A confirmar", query: todayScheduled, status: "SCHEDULED", tone: "purple", icon: <CalendarClock /> },
                { label: "Concluídos", short: "Concluídos", query: todayDone, status: "DONE", tone: "blue", icon: <CheckCircle2 /> },
              ] as const).map(metric => {
                const value = metric.query.isError ? "Indisponível" : !localeReady || !metric.query.isSuccess || metric.query.isFetching ? "…" : String(metric.query.data.meta.total);
                const active = Boolean(today && dateFilter === today && agendaView === "day" && statusFilter === metric.status && responsibleFilter === "all" && !queryText);
                return <button key={metric.status} type="button" aria-pressed={active}
                  aria-label={`${metric.label}: ${value}. Filtrar agenda de hoje`} disabled={!todayRange}
                  className={cn("agenda-metric flex min-h-[76px] min-w-0 items-center gap-2 rounded-xl border bg-[var(--surface-primary)] p-2.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:opacity-60 sm:p-3", active ? "border-[var(--accent-primary)]" : "border-[var(--border-subtle)]")}
                  onClick={() => { if (!todayRange) return; selectAgendaDay(today); setStatusFilter(metric.status); setQueryText(""); setResponsibleFilter("all"); setPage(1); }}>
                  <span aria-hidden="true" className="agenda-metric-icon grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--surface-elevated)] [&_svg]:size-4" style={{color: metricToneColor[metric.tone]}}>{metric.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="agenda-metric-label block text-xs leading-tight text-[var(--text-secondary)] [overflow-wrap:anywhere]">{metric.label}</span>
                    <span aria-hidden="true" className="agenda-metric-short hidden text-[11px] leading-tight text-[var(--text-secondary)]">{metric.short}</span>
                    <strong className={cn("mt-1 block break-words font-bold leading-tight tabular-nums", value === "Indisponível" ? "text-xs" : "text-xl")}>{value}</strong>
                    <span className="agenda-metric-sub block text-[10px] text-[var(--text-muted)]">{routeCustomerId || routeAppointmentId ? "Hoje · filtrado" : "Hoje"}</span>
                  </span>
                </button>;
              })}
            </section>
          ) : appointmentsQuery.isSuccess ? (
            <AppSectionBlock
              className={`${mobile.listClass} mobile-flat-section mobile-summary [&>div:first-child]:hidden md:[&>div:first-child]:flex`}
              title="Contexto da agenda"
              compact
            >
              <div className={cn("grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 lg:grid-cols-4", premiumSkin && "md:gap-3")}>
                {[
                  [premiumSkin ? "Nesta página" : "Total no escopo", factualCounts.total],
                  ["Agendados", factualCounts.scheduled],
                  ["Confirmados", factualCounts.confirmed],
                  ["Concluídos", factualCounts.done],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className={cn("min-w-0 border-l border-[var(--border-subtle)] pl-3", premiumSkin && "md:rounded-lg md:border md:bg-[var(--surface-elevated)] md:p-4")}
                  >
                    <p className="text-xs text-[var(--text-muted)]">{label}</p>
                    <p className={cn("break-words text-lg font-semibold tabular-nums text-[var(--text-primary)]", premiumSkin && "md:mt-2 md:text-2xl")}>
                      {premiumSkin && (appointmentsQuery.isFetching || appointmentsQuery.isError) ? "—" : value}
                    </p>
                    {premiumSkin ? <p className="mt-1 hidden text-xs text-[var(--text-muted)] md:block">Registros carregados na página</p> : null}
                  </div>
                ))}
              </div>
            </AppSectionBlock>
          ) : null}

          <div className={premiumSkin ? cn("agenda-workspace", showTeamPanel && canReadTeamSummary && "agenda-workspace-with-team") : "contents"}>
          <div className={premiumSkin ? "agenda-controls" : "contents"}>
          {premiumSkin && (
            <AgendaDateStrip today={today} selected={dateFilter} timezone={timezone} view={agendaView}
              onView={view => { setAgendaView(view); setDateFilter(dateFilter || today); setPage(1); }}
              onSelect={selectAgendaDay}
              hasTodayAppointments={todayTotal.isSuccess && !todayTotal.isError && !todayTotal.isFetching && todayTotal.data.meta.total > 0}
              onMove={day => { setDateFilter(day); setPage(1); }}
              onCalendar={() => navigate(dateFilter ? `/calendar?date=${encodeURIComponent(dateFilter)}` : "/calendar")} />
          )}
          <AppSectionBlock
            className={cn(mobile.listClass, premiumSkin ? "agenda-filter-panel nexo-dash-card rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] [&>div:first-child]:sr-only" : "mobile-flat-section [&>div:first-child]:sr-only")}
            title="Filtros"
            compact
          >
            <div role="group" aria-label="Filtros de apresentação">
              <AppFiltersBar className="gap-3 border-0 bg-transparent !p-0">
                <div className="min-w-0 flex-1 basis-full sm:basis-64">
                  <label
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                    htmlFor="appointment-search"
                  >
                    Busca
                  </label>
                  <AppInput
                    id="appointment-search"
                    aria-label="Filtrar por texto"
                    placeholder="Cliente, serviço ou observação"
                    value={queryText}
                    onChange={event => setQueryText(event.target.value)}
                  />
                </div>
<ResponsiveDetails title={premiumSkin ? `Mais filtros${statusFilter !== "all" || responsibleFilter !== "all" || dateFilter ? " · ativos" : ""}` : "Mais filtros"} controls>

                <div className="min-w-0 flex-1 basis-36 sm:max-w-48">
                  <label
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                    htmlFor="appointment-date"
                  >
                    Data
                  </label>
                  <AppInput
                    id="appointment-date"
                    aria-label="Filtrar por data"
                    type="date"
                    value={dateFilter}
                    onChange={event => selectAgendaDay(event.target.value)}
                  />
                </div>
                <div className="min-w-0 flex-1 basis-40 sm:max-w-52">
                  <label
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                    htmlFor="appointment-status"
                  >
                    Status
                  </label>
                  <select
                    id="appointment-status"
                    className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-sm text-[var(--text-primary)]"
                    value={statusFilter}
                    onChange={event => setStatusFilter(event.target.value)}
                  >
                    <option value="all">Todos os status</option>
                    <option value="SCHEDULED">Agendado</option>
                    <option value="CONFIRMED">Confirmado</option>
                    <option value="DONE">Concluído</option>
                    <option value="CANCELED">Cancelado</option>
                    <option value="NO_SHOW">Não compareceu</option>
                  </select>
                </div>
                <div className="min-w-0 flex-1 basis-44 sm:max-w-56">
                  <label
                    className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
                    htmlFor="appointment-responsible"
                  >
                    Responsável
                  </label>
                  <select
                    id="appointment-responsible"
                    aria-label="Filtrar por responsável"
                    className="h-10 w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-sm text-[var(--text-primary)] disabled:opacity-60"
                    value={responsibleFilter}
                    onChange={event => setResponsibleFilter(event.target.value)}
                    disabled={peopleQuery.isError}
                  >
                    <option value="all">
                      {peopleQuery.isError
                        ? "Responsáveis indisponíveis"
                        : "Todos os responsáveis"}
                    </option>
                    {people.map(person => (
                      <option key={String(person.id)} value={String(person.id)}>
                        {String(person.name ?? "Responsável")}
                      </option>
                    ))}
                  </select>
                </div>
                {queryText ||
                dateFilter ||
                statusFilter !== "all" ||
                responsibleFilter !== "all" ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="self-end"
                    onClick={() => {
                      setQueryText("");
                      setAgendaView("day"); setDateFilter("");
                      setStatusFilter("all");
                      setResponsibleFilter("all");
                    }}
                  >
                    Limpar filtros
                  </Button>
                ) : null}

</ResponsiveDetails>
</AppFiltersBar>
            </div>
          </AppSectionBlock>

          </div>
          <div className={premiumSkin ? "agenda-main" : "contents"}>
          {successMessage ? (
            <p role="status" className="text-sm text-[var(--success)]">
              {successMessage}
            </p>
          ) : null}

          <AppSectionBlock
            className={cn(mobile.listClass, premiumSkin ? "agenda-timeline-panel nexo-dash-card rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]" : "mobile-flat-section")}
            title="Agenda operacional"
            subtitle={premiumSkin ? selectedPeriod ? `${selectedPeriod.firstDay.split("-").reverse().join("/")}${selectedPeriod.firstDay === selectedPeriod.lastDay ? "" : " – " + selectedPeriod.lastDay.split("-").reverse().join("/")} · Em ordem de horário` : "Todas as datas · Em ordem de horário" : "Horário, cliente, serviço, responsável e execução em uma única leitura."}
            compact
          >
            {isAuthenticated && showTeamPanel && canReadTeamSummary && <AgendaDayAvailability
              day={dateFilter} isDayView={agendaView === "day"} today={today} responsibleId={responsibleFilter}
              people={availabilityPeople} peopleUnavailable={peopleQuery.isLoading || peopleQuery.isError}
              onSelectDay={selectAgendaDay} onSelectPerson={id => { setResponsibleFilter(id); setPage(1); }}
              data={availabilityEnabled ? availabilityQuery.data : undefined}
              loading={availabilityEnabled && (availabilityQuery.isLoading || availabilityQuery.isFetching)}
              failed={availabilityEnabled && availabilityQuery.isError}
              onRetry={() => { if (availabilityEnabled) void availabilityQuery.refetch(); }}
              onConfigure={setSchedulePersonId} />}
            {serviceOrdersQuery.isError ? (
              <p
                role="status"
                className="mb-3 text-sm text-[var(--text-secondary)]"
              >
                Vínculos com O.S. indisponíveis. A agenda e suas demais ações
                continuam utilizáveis.
              </p>
            ) : null}
            {customersQuery.isError ? (
              <p
                role="status"
                className="mb-3 text-sm text-[var(--text-secondary)]"
              >
                Cadastro de clientes indisponível. Nomes incorporados aos
                agendamentos permanecem visíveis.
              </p>
            ) : null}
            {awaitingClock ? (
              <AppPageLoadingState description="Aguardando o fuso da empresa para filtrar por data." />
            ) : (appointmentsQuery.isLoading || (appointmentsQuery.isFetching && !appointmentsQuery.data)) ? (
              <AppPageLoadingState description="Carregando agendamentos..." />
            ) : appointmentsQuery.isError && !appointmentsQuery.isFetching ? (
              <AppPageErrorState
                description="Não foi possível carregar os agendamentos."
                actionLabel="Tentar novamente"
                onAction={() => void appointmentsQuery.refetch()}
              />
            ) : appointments.length === 0 && !queryText && !dateFilter && statusFilter === "all" && responsibleFilter === "all" && !routeCustomerId ? (
              <AppPageEmptyState
                title="Sem agendamentos"
                description="Crie o primeiro agendamento para organizar os atendimentos."
                action={canCreateAppointment ? <Button onClick={event => { createTriggerRef.current = event.currentTarget; setEditing(null); setOpenModal(true); }}>Novo agendamento</Button> : undefined}
              />
            ) : filteredRows.length === 0 ? (
              <AppPageEmptyState
                title="Nenhum resultado para os filtros"
                description="Limpe os filtros para ver a agenda."
                action={<Button variant="outline" onClick={() => { setQueryText(""); setAgendaView("day"); setDateFilter(""); setStatusFilter("all"); setResponsibleFilter("all"); setPage(1); }}>Limpar filtros</Button>}
              />
            ) : (
              <>
                <div className="grid min-w-0 gap-2">
                  {paginatedRows.map((row, index) => {
                    const day = dateValue(row.item.startsAt);
                    const previousDay = index > 0 ? dateValue(paginatedRows[index - 1].item.startsAt) : null;
                    const showDay = premiumSkin && (index === 0 || day !== previousDay);
                    const time = premiumSkin ? agendaTimelineTime(row.item.startsAt, row.item.endsAt, timezone) : null;
                    const status = statusPresentation(row.item.status);
                    const canConfirm =
                      Boolean(row.id) &&
                      (premiumSkin ? row.status === "SCHEDULED" && canEditAppointment : !["CONFIRMED", "CANCELED", "DONE"].includes(row.status));
                    return (
                      <Fragment key={row.id}>
                      {showDay && <h3 className="flex min-w-0 items-center gap-2 px-1 pt-2 text-sm font-semibold text-[var(--text-secondary)]"><CalendarDays aria-hidden="true" className="size-4 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />{agendaTimelineDay(day)}</h3>}
                      <article
                        id={premiumSkin ? `appointment-row-${row.id}` : undefined} tabIndex={premiumSkin ? -1 : undefined}
                        className={cn("module-list-item module-appointment-row grid min-w-0 gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3 sm:p-4", premiumSkin ? "agenda-appointment-card grid-cols-1 gap-2 bg-[var(--surface-elevated)]" : "lg:grid-cols-[minmax(130px,160px)_minmax(0,1fr)_minmax(120px,160px)_auto] lg:items-center", premiumSkin && "relative before:pointer-events-none before:absolute before:inset-y-3 before:left-0 before:w-1 before:rounded-r-full", premiumSkin && agendaTimelineAccent(row.status))}
                      >
                        <div className={cn("min-w-0", premiumSkin && "agenda-appointment-time flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1")}>
                          <p className="break-words font-semibold text-[var(--text-primary)]">
                            {time ?? formatDateTime(row.item.startsAt)}
                          </p>
                          <p className="text-xs text-[var(--text-muted)]">
                            {durationLabel(row.item.startsAt, row.item.endsAt)}
                          </p>
                          {premiumSkin && <span className="ml-auto agenda-appointment-inline-status"><AppStatusBadge label={status.label} tone={status.tone} /></span>}
                        </div>
                        <div className={cn("min-w-0", premiumSkin && "agenda-appointment-context")}>
                          {premiumSkin ? <button type="button" className="min-h-11 w-full break-words text-left font-semibold text-[var(--text-primary)] hover:text-[var(--nx-brand-text,var(--accent-primary))] focus-visible:outline-2 focus-visible:outline-[var(--ring)]" onClick={event => openAppointmentDetail(row.id, event.currentTarget)}>{row.customerName}</button> : <p className="break-words font-semibold text-[var(--text-primary)]">{row.customerName}</p>}
                          <p className={cn("break-words text-sm text-[var(--text-secondary)]", premiumSkin ? "line-clamp-1" : "line-clamp-2")}>
                            {row.item.title ||
                              row.item.notes ||
                              "Sem serviço ou observação informados"}
                          </p>
                          <p className="mt-1 break-words text-xs text-[var(--text-muted)]">
                            {row.responsibleName}
                          </p>
                        </div>
                        <div className={cn("min-w-0", premiumSkin && "agenda-appointment-status hidden")}>
                          <AppStatusBadge
                            label={status.label}
                            tone={status.tone}
                          />
                        </div>
                        <div className={cn("flex min-w-0 flex-wrap items-center gap-2", premiumSkin ? "agenda-appointment-actions" : "lg:justify-end")}>
                          {canConfirm ? (
                            <Button
                              size="sm"
                              onClick={() =>
                                void updateStatus(row.id, "CONFIRMED")
                              }
                              disabled={
                                !canEditAppointment || updateMutation.isPending
                              }
                            >
                              Confirmar
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={event => openAppointmentDetail(row.id, event.currentTarget)}
                            >
                              Abrir detalhe
                            </Button>
                          )}
                          {canConfirm ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={event => openAppointmentDetail(row.id, event.currentTarget)}
                            >
                              Abrir
                            </Button>
                          ) : null}
                          <AppRowActionsDropdown
                            triggerLabel={`Ações de ${row.customerName}`}
                            items={[
                              {
                                label: "Editar/Remarcar",
                                onSelect: () => {
                                  setEditing(row.item);
                                  setOpenModal(true);
                                },
                                disabled: !canEditAppointment || !row.id,
                              },
                              {
                                label: "Cancelar",
                                onSelect: () => premiumSkin ? setCancelSingleId(row.id) : void updateStatus(row.id, "CANCELED"),
                                disabled:
                                  !canEditAppointment ||
                                  !row.id ||
                                  (premiumSkin ? !["SCHEDULED", "CONFIRMED"].includes(row.status) : row.status === "CANCELED"),
                              },
                              ...(row.item.seriesId && row.item.updatedAt &&
                                ["SCHEDULED", "CONFIRMED"].includes(row.status) ? [{
                                  label: "Cancelar esta e as próximas visitas",
                                  onSelect: () => setCancelFollowing(row.item),
                                  disabled: !canEditAppointment,
                                }] : []),
                              {
                                label: row.order?.id
                                  ? "Abrir O.S."
                                  : premiumSkin ? "Consultar O.S." : "Criar O.S.",
                                onSelect: () =>
                                  row.order?.id
                                    ? navigate(
                                        `/service-orders?customerId=${row.customerId}&appointmentId=${row.id}`
                                      )
                                    : premiumSkin ? openAppointmentDetail(row.id) : (setSelectedId(row.id),
                                      setOpenServiceOrderModal(true)),
                                disabled:
                                  !row.id ||
                                  serviceOrdersQuery.isError ||
                                  (!premiumSkin && !row.order?.id && !canCreateOrder),
                              },
                              { type: "separator" },
                              {
                                label: "Abrir cliente",
                                onSelect: () =>
                                  navigate(
                                    `/customers?customerId=${row.customerId}`
                                  ),
                                disabled: !row.customerId,
                              },
                              {
                                label: "WhatsApp",
                                onSelect: () =>
                                  navigate(
                                    `/whatsapp?customerId=${row.customerId}&appointmentId=${row.id}`
                                  ),
                                disabled: !row.customerId,
                              },
                            ]}
                          />
                        </div>
                      </article>
                      </Fragment>
                    );
                  })}
                </div>
                <AppPagination
                  currentPage={page}
                  totalItems={appointmentsQuery.data?.meta.total ?? 0}
                  pageSize={pageSize}
                  onPageChange={setPage}
                />
              </>
            )}
          </AppSectionBlock>

          {!premiumSkin && filteredRows.length > 0 && !appointmentsQuery.isLoading && !appointmentsQuery.isError ? (          <AppSectionBlock
            className={`${mobile.detailClass} mobile-flat-section`}
            title="Detalhe e evidências"
            subtitle="Fatos do agendamento em foco e histórico relacionado."
            compact
          >
            {detailContent}
          </AppSectionBlock>) : null}

          </div>
          {showTeamPanel && canReadTeamSummary && (
            <aside className="agenda-team" aria-label="Equipe e capacidade"><AgendaTeamCapacity people={teamSummaryQuery.data?.people ?? []}
              dayReference={teamSummaryQuery.data?.dayReference}
              loading={teamSummaryQuery.isLoading || teamSummaryQuery.isFetching}
              failed={teamSummaryQuery.isError}
              onRetry={() => void teamSummaryQuery.refetch()}
              onSelectPerson={personId => { setResponsibleFilter(personId); setPage(1); }}
              onConfigureSchedule={setSchedulePersonId} selectedPersonId={responsibleFilter} /></aside>
          )}
          </div>
          {!premiumSkin && <nav
            aria-label="Navegação contextual de agendamentos"
            className="flex flex-wrap items-center gap-2 text-sm"
          >
            <span className="text-[var(--text-muted)]">
              Visão macro do tempo:
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate("/calendar")}
            >
              Abrir Calendário
            </Button>
          </nav>}
        </div>

        {premiumSkin && (
          <DetailModal open={premiumDetailOpen && !openModal && !openServiceOrderModal && !cancelFollowing && !cancelSingleId} onOpenChange={open => { if (!open) detailClosingRef.current = true; setPremiumDetailOpen(open); }} onCloseAutoFocus={restoreAppointmentDetailFocus} title="Detalhes do agendamento" description="Horários, ações, ordem vinculada e histórico recente" icon={<CalendarDays />} size="lg">
            {appointmentsQuery.isLoading ? <AppPageLoadingState description="Carregando agendamento..." /> : appointmentsQuery.isError ? <AppPageErrorState description="Não foi possível consultar o agendamento." actionLabel="Tentar novamente" onAction={() => void appointmentsQuery.refetch()} /> : !selected ? <AppPageEmptyState title="Agendamento indisponível agora" description="O registro não está no resultado atual. Feche a janela e consulte novamente." /> :
              <AppointmentPremiumDetail key={selected.id} id={selected.id} customerName={selected.customerName} status={statusPresentation(selected.item.status)}
                date={agendaTimelineDay(dateValue(selected.item.startsAt))} time={agendaTimelineTime(selected.item.startsAt, selected.item.endsAt, timezone) ?? (localeReady ? "Horário não informado" : UNAVAILABLE_TIME)}
                duration={durationLabel(selected.item.startsAt, selected.item.endsAt)} responsible={selected.responsibleName} title={selected.item.title} notes={selected.item.notes}
                history={timelineQuery.data ?? []} historyState={timelineQuery.isError ? "error" : timelineQuery.isLoading || timelineQuery.isFetching ? "loading" : "ready"}
                onRetryHistory={() => void timelineQuery.refetch()} formatDate={formatDateTime}
                actions={<div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                  {canEditAppointment && selected.id && selected.status === "SCHEDULED" && <Button className="min-h-11 w-full" disabled={updateMutation.isPending || !selected.item.updatedAt} onClick={() => void updateStatus(selected.id, "CONFIRMED")}>Confirmar agendamento</Button>}
                  {canEditAppointment && <Button variant="outline" className="min-h-11 w-full whitespace-normal" disabled={!selected.id || !selected.item.updatedAt} onClick={() => { setEditing(selected.item); setOpenModal(true); }}>Editar / Remarcar</Button>}
                  <Button variant="outline" className="min-h-11 w-full" disabled={!selected.customerId} onClick={() => navigate(`/customers?customerId=${selected.customerId}`)}>Abrir cliente</Button>
                  {canEditAppointment && selected.id && ["SCHEDULED", "CONFIRMED"].includes(selected.status) && <Button variant="outline" className="min-h-11 w-full" disabled={updateMutation.isPending || !selected.item.updatedAt} onClick={() => setCancelSingleId(selected.id)}>Cancelar agendamento</Button>}
                  {canEditAppointment && selected.item.seriesId && selected.item.updatedAt && ["SCHEDULED", "CONFIRMED"].includes(selected.status) && <Button variant="outline" className="min-h-11 h-auto whitespace-normal py-2 sm:col-span-2" onClick={() => setCancelFollowing(selected.item)}>Cancelar esta e as próximas visitas</Button>}
                </div>}
                orderContent={detailOrderQuery.isFetching || detailOrderQuery.isLoading ? <p role="status" className="text-sm text-[var(--text-secondary)]">Consultando vínculo...</p> :
                  detailOrder.state === "linked" ? <><p className="break-words text-sm">{detailOrder.order.title || "O.S. vinculada"}</p><Button variant="outline" className="min-h-11 w-full" onClick={() => navigate(`/service-orders?customerId=${selected.customerId}&appointmentId=${selected.id}`)}>Abrir O.S.</Button></> :
                  detailOrder.state === "none" ? <><p className="text-sm text-[var(--text-secondary)]">Nenhuma O.S. vinculada.</p>{detailOrder.state === "none" && canCreateOrder && <Button variant="outline" className="min-h-11 w-full" onClick={() => setOpenServiceOrderModal(true)}>Criar O.S.</Button>}</> :
                  <><p role="status" className="text-sm text-[var(--text-secondary)]">Não foi possível confirmar o vínculo. Nenhuma nova O.S. será criada por esta janela sem confirmar a consulta.</p><Button variant="outline" onClick={() => void detailOrderQuery.refetch()}>Tentar novamente</Button></>}
              />}
          </DetailModal>
        )}
        <FormModal
          returnFocusRef={editing ? undefined : createTriggerRef}
          returnFocusFallback={editing ? undefined : '[data-create-focus="appointment"]'}
          open={
            openModal && (editing ? canEditAppointment : canCreateAppointment)
          }
          onOpenChange={next => { if (!next) discardGuard.requestClose(); }}
          title={editing ? "Editar agendamento" : "Novo agendamento"}
          description={localeReady ? undefined : "Aguarde a confirmação do fuso da empresa para salvar."}
          closeBlocked={saving || previewSeries.isPending}
          footer={
            <>
              <Button
                type="button"
                variant="outline"
                disabled={saving || previewSeries.isPending}
                onClick={discardGuard.requestClose}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                form="appointment-form"
                className="h-auto min-h-9 whitespace-normal"
                disabled={
                  !localeReady ||
                  saving || previewSeries.isPending ||
                  (recurring && !seriesReady) ||
                  (reschedulingFollowing && !canRescheduleFollowing) ||
                  (!editing && customersQuery.isError)
                }
              >
                {saving
                  ? "Salvando..."
                  : reschedulingFollowing
                    ? "Reagendar esta e as próximas visitas"
                    : canRescheduleFollowing
                      ? "Salvar só esta visita"
                      : recurring
                        ? "Criar série de agendamentos"
                        : "Salvar"}
              </Button>
            </>
          }
        >
          <AppForm id="appointment-form" onSubmit={saveAppointment}>
            {availabilityBlock ? (
              <div role="alert" data-availability-block className="grid gap-2 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 p-3 text-sm">
                <p className="font-medium text-[var(--text-primary)]">{availabilityBlock.message}</p>
                {availabilityBlock.canOverride ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={saving} onClick={event => void saveAppointment(event as unknown as React.FormEvent, true)}>
                      Marcar mesmo assim
                    </Button>
                    <span className="text-xs text-[var(--text-secondary)]">A exceção fica registrada no histórico.</span>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--text-secondary)]">Escolha outro horário ou responsável, ou peça a um gestor.</p>
                )}
              </div>
            ) : null}
            {!editing && customersQuery.isError ? (
              <p role="status" className="text-sm text-[var(--danger)]">
                Clientes indisponíveis. A criação fica bloqueada até a fonte
                voltar; nenhum cliente substituto será assumido.
              </p>
            ) : null}
            {peopleQuery.isError ? (
              <p role="status" className="text-sm text-[var(--text-secondary)]">
                Responsáveis indisponíveis. O agendamento ainda pode ser salvo
                sem atribuição.
              </p>
            ) : null}
            {canRescheduleFollowing && (
              <AppField label="Aplicar mudança a" htmlFor={`${fieldId}-edit-scope`}>
                <AppSelect id={`${fieldId}-edit-scope`} value={form.editScope}
                  onValueChange={scope => setForm(value => ({ ...value, editScope: scope === "FOLLOWING" ? "FOLLOWING" : "SINGLE" }))}
                  options={[
                    { value: "SINGLE", label: "Só esta visita" },
                    { value: "FOLLOWING", label: "Esta e as próximas visitas" },
                  ]}
                />
              </AppField>
            )}
            {reschedulingFollowing && (
              <p className="text-sm text-[var(--text-muted)]">
                O novo horário e a duração serão aplicados a esta visita e às próximas visitas em aberto da série.
              </p>
            )}
            {!reschedulingFollowing && (
            <AppField label="Cliente" htmlFor={`${fieldId}-field-0`}>
              <AppSelect
                id={`${fieldId}-field-0`}
                value={form.customerId}
                onValueChange={customerId =>
                  setForm(value => ({ ...value, customerId }))
                }
                placeholder="Selecione"
                options={customers.map(item => ({
                  value: String(item.id),
                  label: String(item.name ?? "Cliente"),
                }))}
              />
            </AppField>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              <AppField label="Data" htmlFor={`${fieldId}-field-1`}>
                <AppInput
                  id={`${fieldId}-field-1`}
                  type="date"
                  value={form.date}
                  onChange={event =>
                    setForm(value => ({ ...value, date: event.target.value }))
                  }
                />
              </AppField>
              <AppField label="Hora" htmlFor={`${fieldId}-field-2`}>
                <AppInput
                  id={`${fieldId}-field-2`}
                  type="time"
                  value={form.time}
                  onChange={event =>
                    setForm(value => ({ ...value, time: event.target.value }))
                  }
                />
              </AppField>
            </div>
            {!editing && (
              <AppField label="Repetição" htmlFor={`${fieldId}-cadence`}>
                <AppSelect id={`${fieldId}-cadence`} value={form.cadence}
                  onValueChange={cadence => setForm(value => ({
                    ...value, cadence: cadence as typeof value.cadence,
                  }))}
                  options={[
                    { value: "SINGLE", label: "Uma visita" },
                    { value: "WEEKLY", label: "Semanal" },
                    { value: "BIWEEKLY", label: "Quinzenal" },
                  ]}
                />
              </AppField>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {recurring ? (
                <AppField label="Número de visitas" htmlFor={`${fieldId}-visit-count`}>
                  <AppInput id={`${fieldId}-visit-count`} type="number" min={2} max={12} step={1}
                    value={form.visitCount}
                    onChange={event => setForm(value => ({ ...value, visitCount: event.target.value }))}
                  />
                </AppField>
              ) : !reschedulingFollowing && (
                <AppField label="Status" htmlFor={`${fieldId}-field-3`}>
                  <AppSelect
                    id={`${fieldId}-field-3`}
                    value={form.status}
                    onValueChange={status =>
                      setForm(value => ({
                        ...value,
                        status: status as AppointmentStatus,
                      }))
                    }
                    options={[
                      { value: "SCHEDULED", label: "Agendado" },
                      { value: "CONFIRMED", label: "Confirmado" },
                      { value: "DONE", label: "Concluído" },
                      { value: "CANCELED", label: "Cancelado" },
                      { value: "NO_SHOW", label: "Não compareceu" },
                    ]}
                  />
                </AppField>
              )}
              <AppField label="Duração (min)" htmlFor={`${fieldId}-field-4`}>
                <AppInput
                  id={`${fieldId}-field-4`}
                  type="number"
                  min={15}
                  value={form.durationMinutes}
                  onChange={event =>
                    setForm(value => ({
                      ...value,
                      durationMinutes: event.target.value,
                    }))
                  }
                />
              </AppField>
            </div>
            {!reschedulingFollowing && (
            <AppField label="Responsável" htmlFor={`${fieldId}-field-5`}>
              <AppSelect
                id={`${fieldId}-field-5`}
                value={form.assignedToPersonId}
                onValueChange={assignedToPersonId =>
                  setForm(value => ({ ...value, assignedToPersonId }))
                }
                options={[
                  { value: "unassigned", label: "Sem responsável" },
                  ...people.map(item => ({
                    value: String(item.id),
                    label: String(item.name ?? "Responsável"),
                  })),
                ]}
              />
              <PersonAssignmentWarning
                personId={
                  form.assignedToPersonId === "unassigned"
                    ? null
                    : form.assignedToPersonId
                }
                onWarningShown={assigneeWarningTelemetry.trackShown}
              />
            </AppField>
            )}
            {recurring && (
              <section aria-label="Prévia da série" className="grid gap-2 rounded-xl border p-3">
                <Button type="button" variant="outline" className="justify-self-start"
                  disabled={!seriesInput || previewSeries.isPending || saving}
                  onClick={() => void reviewSeries()}
                >
                  {previewSeries.isPending ? "Consultando..." : "Conferir datas da série"}
                </Button>
                {currentPreview && (
                  <ol className="grid gap-1 text-sm">
                    {currentPreview.visits.map(visit => (
                      <li key={visit.startsAt}>
                        {formatOrganizationDate(visit.startsAt, timezone)}
                        {visit.conflict ? " · Conflito de horário" : ""}
                        {visit.availability ? <span className="text-[var(--accent-text)]" data-series-availability>{` · ${SERIES_AVAILABILITY_LABEL[visit.availability] ?? "Indisponível"}`}</span> : null}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}

            {!reschedulingFollowing && (
            <AppField label="Observação" htmlFor={`${fieldId}-field-6`}>
              <AppTextarea
                id={`${fieldId}-field-6`}
                value={form.notes}
                onChange={event =>
                  setForm(value => ({ ...value, notes: event.target.value }))
                }
                rows={4}
              />
            </AppField>
            )}
          </AppForm>
        </FormModal>
        {discardGuard.confirmation}
      </div>
      {premiumSkin && <ConfirmModal
        open={cancelSingleId !== null && canEditAppointment}
        onOpenChange={open => { if (!open && !updateMutation.isPending) setCancelSingleId(null); }}
        title="Cancelar agendamento?"
        description="Esta ação cancela somente o atendimento selecionado."
        confirmLabel="Cancelar agendamento"
        cancelLabel="Voltar"
        onConfirm={async () => { if (cancelSingleId) await updateStatus(cancelSingleId, "CANCELED"); }}
        isPending={updateMutation.isPending}
      />}
      <ConfirmModal
        open={cancelFollowing !== null && canEditAppointment}
        onOpenChange={open => { if (!open && !cancelSeries.isPending) setCancelFollowing(null); }}
        title="Cancelar esta e as próximas visitas?"
        description="O cancelamento afeta apenas as visitas futuras em aberto desta série. Visitas anteriores, visitas encerradas e ordens de serviço vinculadas serão preservadas."
        confirmLabel="Cancelar visitas"
        cancelLabel="Voltar"
        onConfirm={confirmCancelFollowing}
        isPending={cancelSeries.isPending}
      />

      {isAuthenticated && showTeamPanel && canReadTeamSummary && schedulePersonId && <EditPersonModal
        open={true} personId={schedulePersonId} scheduleOnly
        onClose={() => setSchedulePersonId(null)} onSaved={refreshTeamSummary} />}
      <CreateServiceOrderModal
        isOpen={openServiceOrderModal && canCreateOrder}
        onClose={() => setOpenServiceOrderModal(false)}
        onSuccess={() => {
          setSuccessMessage("O.S. criada.");
          void Promise.allSettled([utils.serviceOrders.list.invalidate(), utils.serviceOrders.page.invalidate(), utils.timeline.listByCustomer.invalidate()]);
        }}
        customers={customers.map(item => ({
          id: String(item.id),
          name: String(item.name ?? "Cliente"),
        }))}
        people={people.map(item => ({
          id: String(item.id),
          name: String(item.name ?? "Pessoa"),
        }))}
        initialCustomerId={selected?.customerId ?? routeCustomerId}
        appointmentId={selected?.id || undefined}
      />
    </AppPageShell>
  );
}
