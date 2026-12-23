import { ServiceOrderMaterials } from "@/components/ServiceOrderMaterials";
import {ServiceOrderQuoteOrigin} from "@/components/ServiceOrderQuoteOrigin";
import { transientReadOptions } from "@/lib/read-query-retry";
import { ServiceOrderEvidence } from '@/components/ServiceOrderEvidence';
import { ServiceOrderChecklist } from '@/components/ServiceOrderChecklist';
import { ServiceOrderAcceptance } from '@/components/ServiceOrderAcceptance';
import { ServiceOrderReturns } from '@/components/ServiceOrderReturns';
import { ClipboardList, CircleCheck, Clock, TriangleAlert, Plus } from "lucide-react";
import { DetailModal, MetricCard, SegmentedTabs, useSegmentedTabsIds } from "@/components/nexo-ui";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { OrderTrail } from "@/components/service-orders/OrderTrail";
import { checklistProgress, type OrderTrailInput } from "@/lib/service-order-trail";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { orderFilterFromRoute, personIdFromRoute, unassignedFromRoute } from "@/lib/route-filters";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, type Instant } from "@/lib/organization-locale";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import { useMobileDetailNavigation } from "@/hooks/useMobileDetailNavigation";
import { MobileDetailBack, MobileDetailState } from "@/components/MobileDetailBack";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/rbac";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useSearch } from "wouter";
import { toast } from "sonner";

import { trpc } from "@/lib/trpc";
import type { OperationalSeverity } from "@/lib/operations/operational-intelligence";
import {
  normalizeArrayPayload,
  normalizeObjectPayload,
} from "@/lib/query-helpers";
import { useOperationalMemoryState } from "@/hooks/useOperationalMemory";
import { usePageDiagnostics } from "@/hooks/usePageDiagnostics";
import { Button } from "@/components/ui/button";
import {
  AppDropdown,
  AppDropdownContent,
  AppDropdownItem,
  AppDropdownTrigger,
  AppInfoCard,
  AppInput,
  AppOperationalStatusBadge,
  AppPageShell,
  AppPriorityBadge,
  AppRowActionsDropdown,
  AppSelect,
  AppStatusBadge,
  type AppOperationalStatus,
  type AppPriorityLevel,
} from "@/components/app-system";
import {
  AppFiltersBar,
  AppActionBar,
  AppOperationalHeader,
  AppPageLoadingState,
  AppPageErrorState,
  AppPageEmptyState,
  AppPagination,
  AppSectionBlock,
} from "@/components/internal-page-system";
import CreateServiceOrderModal from "@/components/CreateServiceOrderModal";
import EditServiceOrderModal from "@/components/EditServiceOrderModal";
import { EntityTimelineCard } from "@/components/app/OperationalCommandLayer";
import { cn } from "@/lib/utils";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { isChargeSettleable, pickServiceOrderCharge, useChargeSettlement } from "@/components/ChargeSettlementDialogs";

// Contract guard: Alertas compactos: atraso, parada, responsável e cobrança.
// Contract guard: Número, cliente, serviço, status, responsável, prazo, atraso, valor.
type ServiceOrdersFilter =
  | "all"
  | "open"
  | "in_progress"
  | "overdue"
  | "done"
  | "without_charge";

type BenchView = "execution" | "delivery" | "context";
const benchViews: readonly { key: BenchView; label: string }[] = [
  { key: "execution", label: "Execução" },
  { key: "delivery", label: "Aceite e garantia" },
  { key: "context", label: "Histórico" },
];

type DeadlineFilter = "all" | "overdue" | "no_deadline";
type PriorityFilter = "all" | "P0" | "P1" | "P2" | "P3";

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatCurrency(cents?: number | null, currency?: string | null, loading = false) {
  if (cents === null || cents === undefined || !Number.isFinite(Number(cents))) return "—";
  if (!currency) return loading ? "Consultando moeda..." : "Moeda indisponível";
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(Number(cents) / 100);
  } catch {
    return "Moeda indisponível";
  }
}

function getStatusLabel(status: string) {
  if (["OPEN", "ASSIGNED"].includes(status)) return "Aberta";
  if (status === "IN_PROGRESS") return "Em andamento";
  if (status === "DONE") return "Concluída";
  if (status === "CANCELED") return "Cancelada";
  return "Sem status";
}

function getStatusTone(status: string, isOverdue: boolean) {
  if (isOverdue) return "Em risco";
  if (status === "DONE") return "Concluído";
  if (status === "IN_PROGRESS") return "Atenção";
  if (["OPEN", "ASSIGNED"].includes(status)) return "Pendente";
  if (status === "CANCELED") return "Bloqueado";
  return "Pendente";
}

function getChargeStatusLabel(charge: any, hasCharge: boolean) {
  if (!hasCharge) return "Sem cobrança";
  const status = String(charge?.status ?? "").toUpperCase();
  if (status === "PAID") return "Cobrança paga";
  if (status === "OVERDUE") return "Cobrança vencida";
  if (status === "PENDING") return "Cobrança pendente";
  return "Cobrança vinculada";
}

function getChargeStatus(charge: any) {
  return String(charge?.status ?? "")
    .trim()
    .toUpperCase();
}

function hasPaymentEvidence(charge: any) {
  return (
    getChargeStatus(charge) === "PAID" ||
    (Array.isArray(charge?.payments) && charge.payments.length > 0)
  );
}

function isRawTechnicalId(value: unknown) {
  const text = String(value ?? "").trim();
  if (!text) return false;
  if (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      text
    )
  )
    return true;
  if (/^[0-9a-f]{24,}$/i.test(text)) return true;
  if (
    /^[A-Za-z0-9_-]{28,}$/.test(text) &&
    /\d/.test(text) &&
    /[A-Za-z]/.test(text)
  )
    return true;
  return false;
}

function safeHumanCode(value: unknown, fallback = "O.S. selecionada") {
  const text = String(value ?? "").trim();
  if (!text || isRawTechnicalId(text)) return fallback;
  return text;
}

function sanitizeOperationalText(value: unknown, fallback = "—") {
  const text = String(value ?? "").trim();
  if (!text) return fallback;
  return text
    .replace(/SERVICE_ORDER_CHARGE_CREATED/g, "Cobrança criada")
    .replace(/CHARGE_CREATED/g, "Cobrança vinculada")
    .replace(/EXECUTION_DONE/g, "Execução concluída")
    .replace(/SERVICE_ORDER_COMPLETED/g, "O.S. concluída")
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi,
      "registro operacional"
    )
    .replace(/\b[0-9a-f]{24,}\b/gi, "registro operacional");
}

function getTimelineBusinessLabel(value: unknown) {
  const type = String(value ?? "").toUpperCase();
  if (type.includes("SERVICE_ORDER_CHARGE_CREATED")) return "Cobrança criada";
  if (type.includes("CHARGE_CREATED")) return "Cobrança vinculada";
  if (type.includes("EXECUTION_DONE")) return "Execução concluída";
  if (type.includes("SERVICE_ORDER_COMPLETED")) return "O.S. concluída";
  if (type.includes("CREATED") && type.includes("SERVICE_ORDER"))
    return "O.S. criada";
  if (type.includes("START")) return "Execução iniciada";
  return "Evento operacional registrado";
}

function getHumanEntity(
  event: any,
  target?: { customerName: string; hasCharge: boolean } | null
) {
  const raw = String(
    event?.entity ?? event?.entityType ?? event?.module ?? ""
  ).toUpperCase();
  if (raw.includes("CHARGE") || raw.includes("COBRAN")) return "Cobrança";
  if (raw.includes("CUSTOMER") || raw.includes("CLIENT"))
    return target?.customerName ?? "Cliente";
  return "O.S.";
}

function safeText(value: unknown, fallback = "—") {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : fallback;
}

/** Na bancada a aba já separa o contexto; no tema legado ele continua recolhível no celular. */
function OrderContext({ premium, children }: { premium: boolean; children: ReactNode }) {
  return premium ? <div className="grid min-w-0 gap-3">{children}</div> : <ResponsiveDetails title="Contexto e histórico da O.S.">{children}</ResponsiveDetails>;
}

export default function ServiceOrdersPage() {
  const premiumSkin = isPremiumSkinEnabled();
  const { timezone } = useOrganizationLocale();
  const formatDate = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback);
  const getOperationalDateLabel = (value: unknown) => formatDate(value, "Sem data definida");

  const { role } = useAuth();
  const canCreateOrder = Boolean(role && can(role, "orders:create"));
  const canEditOrder = Boolean(role && can(role, "orders:update"));
  const canManageFinance = Boolean(role && can(role, "finance:update"));
  const canReadFinance = Boolean(role && can(role, "finance:read"));
  const pageSize = 8;
  const _operationalSeverityContract: OperationalSeverity = "healthy";
  void _operationalSeverityContract;
  const [, navigate] = useLocation();
  const routeSearch = useSearch();
  const params = useMemo(() => new URLSearchParams(routeSearch), [routeSearch]);

  const urlServiceOrderId =
    params.get("id") ?? params.get("serviceOrderId") ?? params.get("os");
  const urlCustomerId = params.get("customerId");
  const mobile = useMobileDetailNavigation(premiumSkin ? null : urlServiceOrderId);
  const [detailId, setDetailId] = useState<string | null>(urlServiceOrderId);
  const openedAppointmentRouteRef = useRef<string | null>(null);
  const [metricFilter, setMetricFilter] = useState<ServiceOrdersFilter | null>(null);
  useEffect(() => { if (premiumSkin && urlServiceOrderId) setDetailId(urlServiceOrderId); }, [premiumSkin, urlServiceOrderId]);
  const urlAppointmentId = params.get("appointmentId");

  const [openCreate, setOpenCreate] = useState(false);
  useCreateFromRoute("orders:create", setOpenCreate);
  const createTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] =
    useOperationalMemoryState<ServiceOrdersFilter>(
      "nexo.service-orders.filter.v5",
      "all"
    );
  const [searchTerm, setSearchTerm] = useOperationalMemoryState(
    "nexo.service-orders.search.v5",
    ""
  );
  const [customerFilter, setCustomerFilter] = useState("all");
  const [responsibleFilter, setResponsibleFilter] = useState("all");
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilter>("all");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  // Dashboard e Pessoas chegam com o filtro na URL (?status=, ?personId=). Uma busca lembrada de antes
  // esconderia registros do que foi pedido, então ela é limpa.
  const routeFilter = orderFilterFromRoute(params);
  const routePersonId = personIdFromRoute(params);
  const routeUnassigned = unassignedFromRoute(params);
  useEffect(() => {
    if (!routeFilter && !routePersonId && !routeUnassigned) return;
    setActiveFilter(routeFilter ?? "all");
    setResponsibleFilter(routePersonId ?? (routeUnassigned ? "unassigned" : "all"));
    setSearchTerm("");
  }, [routeFilter, routePersonId, routeUnassigned, routeSearch, setActiveFilter, setSearchTerm]);
  const [selectedOrderId, setSelectedOrderId] = useOperationalMemoryState<
    string | null
  >("nexo.service-orders.selected-id.v5", null);
  const orderDetailOriginRef = useRef<HTMLElement | null>(null);
  const orderDetailClosingRef = useRef(false);
  const openOrderDetail = (id: string, trigger?: HTMLElement) => {
    setSelectedOrderId(id);
    if (premiumSkin) {
      orderDetailClosingRef.current = false;
      // Menu items unmount on selection, so their stable row is the fallback.
      orderDetailOriginRef.current = trigger ?? document.getElementById(`service-order-row-${id}`);
      setDetailId(id);
    } else mobile.open();
  };
  const restoreOrderDetailFocus = (event: Event) => {
    // Closing temporarily for a child form must not steal its focus.
    if (!orderDetailClosingRef.current) return;
    event.preventDefault();
    orderDetailClosingRef.current = false;
    const origin = orderDetailOriginRef.current;
    orderDetailOriginRef.current = null;
    if (origin?.isConnected && !origin.matches(":disabled")) {
      origin.focus({ preventScroll: true });
      if (document.activeElement === origin) return;
    }
    document.getElementById("service-order-search")?.focus({ preventScroll: true });
  };
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [benchView, setBenchView] = useState<BenchView>("execution");
  const benchIds = useSegmentedTabsIds("order-bench");
  const benchPanel = (key: BenchView) =>
    premiumSkin
      ? { role: "tabpanel", id: benchIds.panelId(key), "aria-labelledby": benchIds.tabId(key), hidden: benchView !== key, className: "min-w-0 space-y-3" }
      : { className: "contents" };
  // Cada O.S. abre na execução; a mensagem da anterior não vale para ela.
  useEffect(() => { if (!premiumSkin) return; setBenchView("execution"); setActionFeedback(null); }, [detailId, premiumSkin]);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pendingAction, setPendingAction] = useState<{
    orderId: string;
    type: "start" | "complete" | "charge";
  } | null>(null);

  const utils = trpc.useUtils();

  const debouncedSearch = useDebouncedValue(searchTerm);

  const serviceOrdersQuery = trpc.serviceOrders.page.useQuery(
    { page: currentPage, limit: pageSize, id: urlServiceOrderId || undefined, appointmentId: urlAppointmentId || undefined, search: debouncedSearch || undefined, customerId: urlCustomerId || (customerFilter === 'all' ? undefined : customerFilter), assignedToPersonId: ['all', 'unassigned'].includes(responsibleFilter) ? undefined : responsibleFilter, unassigned: responsibleFilter === 'unassigned' ? 'true' : undefined, operationalFilter: activeFilter, priorityFilter, deadlineFilter },
    { ...transientReadOptions }
  );
  // Server totals use the entire route scope, independent of presentation filters and pagination.
  const metricScope = { page: 1, limit: 1, id: urlServiceOrderId || undefined, appointmentId: urlAppointmentId || undefined, customerId: urlCustomerId || undefined };
  const metricOptions = { ...transientReadOptions, enabled: premiumSkin && Boolean(role && can(role, "orders:read")) };
  const openTotal = trpc.serviceOrders.page.useQuery({ ...metricScope, operationalFilter: "open" }, metricOptions);
  const progressTotal = trpc.serviceOrders.page.useQuery({ ...metricScope, operationalFilter: "in_progress" }, metricOptions);
  const overdueTotal = trpc.serviceOrders.page.useQuery({ ...metricScope, operationalFilter: "overdue" }, metricOptions);
  const doneTotal = trpc.serviceOrders.page.useQuery({ ...metricScope, operationalFilter: "done" }, metricOptions);
  const customersQuery = trpc.customers.list.useQuery(
    { page: 1, limit: 500 },
    { ...transientReadOptions }
  );
  const appointmentsQuery = trpc.appointments.list.useQuery(
    { page: 1, limit: 500 },
    { ...transientReadOptions }
  );
  const chargesQuery = trpc.finance.charges.list.useQuery(
    { page: 1, limit: 500 },
    { enabled: canReadFinance, ...transientReadOptions }
  );
  // Cobranças da OS selecionada, independentes da primeira página global:
  // a lista acima traz só as 500 mais recentes da organização.
  const selectedOrderChargesQuery = trpc.finance.charges.list.useQuery(
    { serviceOrderId: String(selectedOrderId ?? ""), page: 1, limit: 20 },
    {
      enabled: canManageFinance && Boolean(selectedOrderId),
      ...transientReadOptions,
    }
  );
  const peopleQuery = trpc.people.assignees.useQuery(undefined, {
    ...transientReadOptions,
  });
  const timelineQuery = trpc.timeline.listByServiceOrder.useQuery(
    { serviceOrderId: String(selectedOrderId ?? ""), limit: 20 },
    { enabled: Boolean(selectedOrderId), ...transientReadOptions }
  );
  const executionsQuery = trpc.executions.listByServiceOrder.useQuery(
    { serviceOrderId: String(selectedOrderId ?? ""), limit: 20 },
    { enabled: Boolean(selectedOrderId), ...transientReadOptions }
  );

  // Mesma leitura da seção Checklist (cache compartilhado): progresso na bancada e aviso ao concluir.
  const benchChecklistId = completingId ?? (premiumSkin ? detailId : null);
  const benchChecklistQuery = trpc.serviceOrders.checklist.useQuery(
    { serviceOrderId: String(benchChecklistId ?? "") },
    { enabled: Boolean(benchChecklistId), ...transientReadOptions }
  );
  const benchProgress = checklistProgress(benchChecklistQuery.data);

  const startExecutionMutation = trpc.executions.start.useMutation();
  const completeExecutionMutation = trpc.executions.complete.useMutation();
  const generateChargeMutation =
    trpc.serviceOrders.generateCharge.useMutation();

  const capabilities = {
    start: canEditOrder && Boolean(startExecutionMutation),
    complete: canEditOrder && Boolean(completeExecutionMutation),
    generateCharge: canManageFinance && Boolean(generateChargeMutation),
    edit: canEditOrder,
  };

  const serviceOrders = useMemo(
    () => normalizeArrayPayload<any>(serviceOrdersQuery.data?.items),
    [serviceOrdersQuery.data]
  );
  const currencyIds = useMemo(() => serviceOrders.map(item => String(item.id)).sort(), [serviceOrders]);
  // Refreshed order/charge data must not reuse a previous monetary classification.
  const currenciesQuery = trpc.serviceQuotes.currencyContext.useQuery(
    { serviceOrderIds: currencyIds, contextKey: String(serviceOrdersQuery.dataUpdatedAt) + ":" + String(chargesQuery.dataUpdatedAt) },
    { ...transientReadOptions, enabled: currencyIds.length > 0 }
  );
  const currencyById = useMemo(
    () => new Map((currenciesQuery.data?.items ?? []).map(item => [item.serviceOrderId, item.currency])),
    [currenciesQuery.data]
  );
  const customers = useMemo(
    () => normalizeArrayPayload<any>(customersQuery.data),
    [customersQuery.data]
  );
  const appointments = useMemo(
    () => normalizeArrayPayload<any>(appointmentsQuery.data),
    [appointmentsQuery.data]
  );
  const charges = useMemo(
    () => normalizeArrayPayload<any>(chargesQuery.data),
    [chargesQuery.data]
  );
  const people = useMemo(
    () => normalizeArrayPayload<any>(peopleQuery.data),
    [peopleQuery.data]
  );
  const timeline = useMemo(
    () => normalizeArrayPayload<any>(timelineQuery.data),
    [timelineQuery.data]
  );

  const customerById = useMemo(
    () => new Map(customers.map(item => [String(item?.id ?? ""), item])),
    [customers]
  );
  const appointmentById = useMemo(
    () => new Map(appointments.map(item => [String(item?.id ?? ""), item])),
    [appointments]
  );
  const peopleById = useMemo(
    () => new Map(people.map(item => [String(item?.id ?? ""), item])),
    [people]
  );

  const chargeByServiceOrderId = useMemo(() => {
    const map = new Map<string, any>();
    for (const item of charges) {
      const serviceOrderId = String(
        item?.serviceOrderId ?? item?.serviceOrder?.id ?? ""
      ).trim();
      if (!serviceOrderId) continue;
      const current = map.get(serviceOrderId);
      if (!current) {
        map.set(serviceOrderId, item);
        continue;
      }
      const currentUpdated =
        toDate(current?.updatedAt ?? current?.createdAt)?.getTime() ?? 0;
      const nextUpdated =
        toDate(item?.updatedAt ?? item?.createdAt)?.getTime() ?? 0;
      if (nextUpdated >= currentUpdated) map.set(serviceOrderId, item);
    }
    return map;
  }, [charges]);

  const enrichedOrders = useMemo(() => {
    return serviceOrders.map(order => {
      const id = String(order?.id ?? "");
      const status = String(order?.status ?? "").toUpperCase();
      const dueDate = toDate(order?.dueDate ?? order?.scheduledFor);
      const operationalDecision = order?.operationalDecision;
      const isOverdue = Boolean(operationalDecision?.isOverdue);
      const isStalled = Boolean(operationalDecision?.isStalled);
      const linkedCharge =
        chargeByServiceOrderId.get(id) ??
        (order?.financialSummary?.hasCharge
          ? {
              id: order.financialSummary.chargeId,
              status: order.financialSummary.chargeStatus,
              amountCents: order.financialSummary.chargeAmountCents,
              dueDate: order.financialSummary.chargeDueDate,
              paidAt: order.financialSummary.paidAt,
            }
          : null);
      const confirmedHasCharge =
        Boolean(order?.financialSummary?.hasCharge) ||
        Boolean(linkedCharge?.id);
      const financialUnavailable =
        Boolean(chargesQuery.error) && !order?.financialSummary;
      // Unknown is intentionally not treated as "no charge": an auxiliary
      // finance outage must never create a false healthy/attention signal.
      const hasCharge = confirmedHasCharge || financialUnavailable;
      const chargeStatus = getChargeStatus(linkedCharge);
      const chargeOverdue = Boolean(operationalDecision?.chargeOverdue);
      const chargePending = chargeStatus === "PENDING";
      const paymentConfirmed = hasPaymentEvidence(linkedCharge);
      const customerId = String(order?.customerId ?? order?.customer?.id ?? "");
      const appointmentId = String(order?.appointmentId ?? "");
      const assignedToPersonId = String(
        order?.assignedToPersonId ?? order?.assignedTo?.id ?? ""
      );

      const enriched = {
        raw: order,
        id,
        code: safeHumanCode(order?.number ?? order?.code),
        title: safeText(order?.title ?? order?.serviceName, "Sem descrição"),
        description: safeText(order?.description, "Sem descrição detalhada"),
        customerId,
        customerName: safeText(
          order?.customer?.name ??
            order?.customerName ??
            order?.clientName ??
            order?.client?.name ??
            customerById.get(customerId)?.name,
          "Cliente não identificado"
        ),
        status,
        statusLabel: getStatusLabel(status),
        dueDate,
        dueDateLabel: formatDate(
          order?.dueDate ?? order?.scheduledFor,
          "Sem prazo"
        ),
        amountCents:
          order?.amountCents !== null && order?.amountCents !== undefined
            ? Number(order.amountCents)
            : linkedCharge?.amountCents !== null &&
                linkedCharge?.amountCents !== undefined
              ? Number(linkedCharge.amountCents)
              : null,
        currency:currencyById.get(id)??null,
        hasCharge,
        financialStatusLabel: financialUnavailable
          ? "Cobrança indisponível"
          : getChargeStatusLabel(linkedCharge, hasCharge),
        financialUnavailable,
        linkedCharge,
        chargeStatus,
        chargeOverdue,
        chargePending,
        paymentConfirmed,
        isOverdue,
        isStalled,
        overdueLabel: isOverdue
          ? `${Number(operationalDecision?.overdueDays ?? 0)} dia${Number(operationalDecision?.overdueDays ?? 0) === 1 ? "" : "s"}`
          : dueDate
            ? "No prazo"
            : "Sem prazo",
        appointmentId,
        linkedAppointment: appointmentById.get(appointmentId) ?? null,
        assignedToPersonId,
        responsibleName: safeText(
          order?.assignedTo?.name ?? peopleById.get(assignedToPersonId)?.name,
          "Sem responsável"
        ),
        startedAt: order?.startedAt ?? order?.executionStartedAt ?? null,
        finishedAt: order?.endedAt ?? order?.finishedAt ?? null,
      };

      return {
        ...enriched,
        riskLabel: String(
          operationalDecision?.riskLabel ?? "Contrato operacional indisponível"
        ),
        decisionAvailable: Boolean(operationalDecision),
        operationalStatus: operationalDecision?.operationalStatus ?? null,
        priority: operationalDecision?.priority ?? null,
        nextAction: operationalDecision?.nextAction ?? null,
      };
    });
  }, [
    appointmentById,
    chargeByServiceOrderId,
    currencyById,
    customerById,
    peopleById,
    serviceOrders,
    timezone,
  ]);

  const hasListFilters = Boolean(searchTerm.trim() || activeFilter !== 'all' || customerFilter !== 'all' || responsibleFilter !== 'all' || deadlineFilter !== 'all' || priorityFilter !== 'all' || urlCustomerId || urlServiceOrderId || urlAppointmentId);

  // Filtering never changes the relative order returned by the API.
  const filteredOrders = useMemo(() => {
    const normalizedTerm = searchTerm.trim().toLowerCase();
    return enrichedOrders.filter(item => {
      if (urlCustomerId && item.customerId !== String(urlCustomerId))
        return false;
      if (customerFilter !== "all" && item.customerId !== customerFilter)
        return false;
      if (
        responsibleFilter !== "all" &&
        (responsibleFilter === "unassigned"
          ? Boolean(item.assignedToPersonId)
          : item.assignedToPersonId !== responsibleFilter)
      )
        return false;
      if (priorityFilter !== "all" && item.priority !== priorityFilter)
        return false;
      if (deadlineFilter !== "all") {
        if (deadlineFilter === "overdue" && !item.isOverdue) return false;
        if (deadlineFilter === "no_deadline" && item.dueDate) return false;
      }

      if (
        activeFilter === "open" &&
        !["OPEN", "ASSIGNED"].includes(item.status)
      )
        return false;
      if (activeFilter === "in_progress" && item.status !== "IN_PROGRESS")
        return false;
      if (activeFilter === "overdue" && !item.isOverdue) return false;
      if (activeFilter === "done" && item.status !== "DONE") return false;
      if (
        activeFilter === "without_charge" &&
        item.nextAction?.type !== "charge"
      )
        return false;

      if (normalizedTerm) {
        const hay =
          `${item.code} ${item.customerName} ${item.title} ${item.description}`.toLowerCase();
        if (!hay.includes(normalizedTerm)) return false;
      }

      return true;
    });
  }, [
    activeFilter,
    customerFilter,
    deadlineFilter,
    enrichedOrders,
    priorityFilter,
    responsibleFilter,
    searchTerm,
    urlCustomerId,
  ]);
  const paginatedOrders = filteredOrders;


  useEffect(() => {
    setCurrentPage(1);
  }, [
    activeFilter,
    customerFilter,
    deadlineFilter,
    priorityFilter,
    responsibleFilter,
    searchTerm,
    urlCustomerId,
  ]);

  useEffect(() => {
    if (!urlAppointmentId) return;
    const linkedOrder = enrichedOrders.find(
      item => item.appointmentId === urlAppointmentId
    );
    if (linkedOrder) {
      setSelectedOrderId(linkedOrder.id);
      if (premiumSkin && openedAppointmentRouteRef.current !== urlAppointmentId) {
        openedAppointmentRouteRef.current = urlAppointmentId;
        setDetailId(linkedOrder.id);
      }
    } else if (canCreateOrder && !serviceOrdersQuery.isLoading) {
      setOpenCreate(true);
    }
  }, [
    enrichedOrders,
    serviceOrdersQuery.isLoading,
    setSelectedOrderId,
    urlAppointmentId,
    canCreateOrder,
    premiumSkin,
  ]);

  useEffect(() => {
    if (!serviceOrdersQuery.data) return;
    const totalPages = Math.max(1, serviceOrdersQuery.data.meta.pages);
    if (currentPage > totalPages) setCurrentPage(1);
  }, [currentPage, serviceOrdersQuery.data?.meta.pages, pageSize]);

  useEffect(() => {
    if (
      urlServiceOrderId &&
      enrichedOrders.some(item => item.id === urlServiceOrderId)
    ) {
      setSelectedOrderId(urlServiceOrderId);
      return;
    }
    if (!filteredOrders.length) {
      setSelectedOrderId(null);
      return;
    }
    const exists = filteredOrders.some(item => item.id === selectedOrderId);
    if (!exists) setSelectedOrderId(filteredOrders[0]?.id ?? null);
  }, [
    enrichedOrders,
    filteredOrders,
    selectedOrderId,
    setSelectedOrderId,
    urlServiceOrderId,
  ]);

  const selectedOrder = useMemo(
    () =>
      filteredOrders.find(item => item.id === selectedOrderId) ??
      filteredOrders[0] ??
      null,
    [filteredOrders, selectedOrderId]
  );

  const isLoading = (serviceOrdersQuery.isLoading || serviceOrdersQuery.isFetching) && enrichedOrders.length === 0;
  const hasBlockingError =
    !serviceOrdersQuery.isFetching && Boolean(serviceOrdersQuery.error) && enrichedOrders.length === 0;

  usePageDiagnostics({
    page: "service-orders",
    isLoading,
    hasError: hasBlockingError,
    isEmpty: !isLoading && !hasBlockingError && filteredOrders.length === 0,
    dataCount: filteredOrders.length,
  });

  const counts = useMemo(
    () => ({
      all: enrichedOrders.length,
      open: enrichedOrders.filter(item =>
        ["OPEN", "ASSIGNED"].includes(item.status)
      ).length,
      progress: enrichedOrders.filter(item => item.status === "IN_PROGRESS")
        .length,
      overdue: enrichedOrders.filter(item => item.isOverdue).length,
      done: enrichedOrders.filter(item => item.status === "DONE").length,
      doneWithoutCharge: enrichedOrders.filter(
        item => item.nextAction?.type === "charge"
      ).length,
    }),
    [enrichedOrders]
  );

  const commandTarget = selectedOrder;

  const serviceOrderTimelineEvents = useMemo(() => {
    if (timeline.length > 0) {
      return timeline.slice(0, 4).map((event, index) => ({
        id: `timeline-${index}-${String(event?.createdAt ?? index)}`,
        type: getTimelineBusinessLabel(
          event?.action ?? event?.type ?? event?.category
        ),
        occurredAt: getOperationalDateLabel(
          event?.createdAt ?? event?.occurredAt
        ),
        entity: getHumanEntity(event, commandTarget),
        actor: event?.actor?.name ?? event?.user?.name ?? undefined,
        summary: sanitizeOperationalText(
          event?.description ?? event?.summary,
          "Evento operacional registrado."
        ),
      }));
    }
    return [];
  }, [commandTarget, timeline, timezone]);

  // FI-1 (decisão 5.4): recebimento e cancelamento da cobrança da OS sem depender da tela Finanças.
  // Reaproveita o BFF (`finance.charges.pay`/`cancel`) e o fluxo oficial de pagamento manual.
  const settlement = useChargeSettlement({
    refresh: async () => {
      try {
        await refreshEverything(selectedOrder?.id ? String(selectedOrder.id) : undefined, true);
        return true;
      } catch {
        return false;
      }
    },
  });
  // Só a cobrança completa da lista oficial (com saldo, moeda e versão) abre os diálogos.
  const selectedSettlementCharge = selectedOrder?.id
    ? pickServiceOrderCharge(
        String(selectedOrder.id),
        selectedOrderChargesQuery.data
          ? normalizeArrayPayload<any>(selectedOrderChargesQuery.data)
          : null,
        chargeByServiceOrderId.get(String(selectedOrder.id))
      )
    : null;
  const canSettleSelectedCharge =
    canManageFinance && isChargeSettleable(selectedSettlementCharge);

  const anyActionPending =
    startExecutionMutation.isPending ||
    completeExecutionMutation.isPending ||
    generateChargeMutation.isPending ||
    settlement.busy;
  const isPendingAction = (
    orderId: string,
    type: "start" | "complete" | "charge"
  ) => pendingAction?.orderId === orderId && pendingAction.type === type;

  // Contract guard: utils.executions.listByServiceOrder.invalidate({ serviceOrderId: orderId })
  // Contract guard: utils.timeline.listByServiceOrder.invalidate({ serviceOrderId: orderId })
  async function refreshEverything(orderId?: string, throwOnError = false) {
    await Promise.all([
      utils.serviceOrders.list.invalidate(),
      utils.serviceOrders.page.invalidate(),
      ...(orderId
        ? [
            utils.serviceOrders.getById.invalidate({ id: orderId }),
            utils.executions.listByServiceOrder.invalidate({
              serviceOrderId: orderId,
            }),
            utils.timeline.listByServiceOrder.invalidate({
              serviceOrderId: orderId,
            }),
          ]
        : []),
      utils.timeline.listByOrg.invalidate(),
      utils.finance.charges.list.invalidate(),
      utils.finance.charges.stats.invalidate(),
    ]);
    await Promise.all([
      serviceOrdersQuery.refetch({ throwOnError }),
      ...(canReadFinance ? [chargesQuery.refetch({ throwOnError })] : []),
      ...(canManageFinance && selectedOrderId
        ? [selectedOrderChargesQuery.refetch({ throwOnError })]
        : []),
      appointmentsQuery.refetch({ throwOnError }),
      timelineQuery.refetch({ throwOnError }),
    ]);
  }

  async function handleStart(orderId: string) {
    if (!capabilities.start) {
      setActionFeedback(
        "Não foi possível iniciar a O.S. agora. Atualize a página e tente novamente."
      );
      return;
    }
    let actionConfirmed = false;
    try {
      setPendingAction({ orderId, type: "start" });
      setActionFeedback("Iniciando O.S...");
      await startExecutionMutation.mutateAsync({ serviceOrderId: orderId });
      actionConfirmed = true;
      setActionFeedback("O.S. iniciada.");
      toast.success("O.S. iniciada.");
      await refreshEverything(orderId, true);
    } catch (error) {
      if (actionConfirmed) {
        const message = "O.S. iniciada. Atualize a tela para conferir os dados.";
        setActionFeedback(message);
        toast.warning(message);
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível iniciar a O.S.";
      setActionFeedback(`Ação indisponível: ${message}`);
      toast.error(message);
    } finally {
      setPendingAction(null);
    }
  }

  async function handleComplete(orderId: string) {
    if (!capabilities.complete) {
      setActionFeedback(
        "Não foi possível concluir a O.S. agora. Atualize a página e tente novamente."
      );
      return;
    }
    let actionConfirmed = false;
    try {
      setPendingAction({ orderId, type: "complete" });
      setActionFeedback("Concluindo O.S...");
      const outcomeSummary = String(
        enrichedOrders.find(item => item.id === orderId)?.raw?.outcomeSummary ??
          ""
      ).trim();
      const cachedExecutions =
        orderId === selectedOrderId
          ? normalizeArrayPayload<any>(executionsQuery.data)
          : [];
      const executionPayload = cachedExecutions.length
        ? cachedExecutions
        : normalizeArrayPayload<any>(
            await utils.executions.listByServiceOrder.fetch({
              serviceOrderId: orderId,
              limit: 20,
            })
          );
      const execution = executionPayload.find(item =>
        ["IN_PROGRESS", "STARTED"].includes(
          String(item?.status ?? "").toUpperCase()
        )
      );
      if (!execution?.id) {
        throw new Error(
          "Execução ativa não encontrada. Atualize e tente novamente."
        );
      }
      await completeExecutionMutation.mutateAsync({
        executionId: String(execution.id),
        ...(outcomeSummary ? { notes: outcomeSummary } : {}),
      });
      actionConfirmed = true;
      toast.success("O.S. concluída.");
      await refreshEverything(orderId, true);
      const updated = normalizeObjectPayload<any>(
        await utils.serviceOrders.getById.fetch({ id: orderId })
      );
      const autoHasCharge =
        Boolean(updated?.financialSummary?.hasCharge) ||
        chargeByServiceOrderId.has(orderId);
      setActionFeedback(
        autoHasCharge
          ? "O.S. concluída e cobrança já vinculada automaticamente."
          : "O.S. concluída. Cobrança não foi gerada automaticamente."
      );
    } catch (error) {
      if (actionConfirmed) {
        const message = "O.S. concluída. Atualize a tela para conferir os dados.";
        setActionFeedback(message);
        toast.warning(message);
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível concluir a O.S.";
      setActionFeedback(`Ação indisponível: ${message}`);
      toast.error(message);
    } finally {
      setPendingAction(null);
    }
  }

  function runPrimaryAction(item: NonNullable<typeof selectedOrder>, trigger?: HTMLElement) {
    if (!item.nextAction) {
      setActionFeedback(
        "Não foi possível consultar a próxima ação desta O.S."
      );
      return;
    }
    if (item.nextAction.type === "start") {
      void handleStart(item.id);
      return;
    }
    if (item.nextAction.type === "complete") {
      setCompletingId(item.id);
      return;
    }
    if (item.nextAction.type === "charge") {
      void handleGenerateCharge(item.id);
      return;
    }
    if (item.nextAction.type === "edit") {
      if (!capabilities.edit) return;
      setEditingId(item.id);
      return;
    }
    if (item.nextAction.type === 'select' && (premiumSkin || item.status === 'DONE')) {
      openOrderDetail(item.id, trigger);
    } else {
      setSelectedOrderId(item.id);
    }
    if (item.nextAction.type === 'select' && item.status === 'DONE') {
      void utils.serviceOrders.returns.fetch({serviceOrderId:item.id,page:1}).then(data => {
        if(data.origin?.child.billingTreatment !== 'RETURN_PENDING') return;
        setBenchView('delivery');
        requestAnimationFrame(() => {
          const target = document.getElementById('return-coverage-'+item.id);
          target?.scrollIntoView({block:'start'});
          target?.focus({preventScroll:true});
        });
      }).catch(() => { /* The return section presents its own read recovery. */ });
    }
  }

  async function handleGenerateCharge(orderId: string) {
    if (!capabilities.generateCharge) {
      setActionFeedback(
        "Não foi possível gerar a cobrança agora. Atualize a página e tente novamente."
      );
      return;
    }
    let actionConfirmed = false;
    try {
      setPendingAction({ orderId, type: "charge" });
      setActionFeedback("Gerando cobrança...");
      await generateChargeMutation.mutateAsync({ id: orderId });
      actionConfirmed = true;
      setActionFeedback("Cobrança gerada.");
      toast.success("Cobrança gerada.");
      await refreshEverything(orderId, true);
    } catch (error) {
      if (actionConfirmed) {
        const message = "Cobrança gerada. Atualize a tela para conferir os dados.";
        setActionFeedback(message);
        toast.warning(message);
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "Não foi possível gerar cobrança.";
      setActionFeedback(`Ação indisponível: ${message}`);
      toast.error(message);
    } finally {
      setPendingAction(null);
    }
  }

  function goToWhatsAppServiceOrder(
    customerId: string,
    serviceOrderId: string
  ) {
    if (!String(customerId ?? "").trim()) {
      toast.error("O.S. sem cliente válido para WhatsApp.");
      return;
    }
    if (!String(serviceOrderId ?? "").trim()) {
      toast.error("O.S. inválida para abrir WhatsApp.");
      return;
    }
    navigate(
      `/whatsapp?customerId=${customerId}&serviceOrderId=${serviceOrderId}&template=SERVICE_UPDATE`
    );
  }
  function getStartUnavailableReason(order: NonNullable<typeof selectedOrder>) {
    if (!capabilities.start) return "Iniciar indisponível: ação não disponível";
    if (anyActionPending)
      return "Iniciar indisponível: outra ação está em andamento";
    if (order.status === "DONE")
      return "Iniciar indisponível: O.S. já concluída";
    if (order.status === "CANCELED")
      return "Iniciar indisponível: O.S. cancelada";
    if (!["OPEN", "ASSIGNED"].includes(order.status))
      return "Iniciar indisponível: execução já iniciada";
    return "Iniciar execução";
  }

  function getCompleteUnavailableReason(
    order: NonNullable<typeof selectedOrder>
  ) {
    if (!capabilities.complete)
      return "Concluir indisponível: ação não disponível";
    if (anyActionPending)
      return "Concluir indisponível: outra ação está em andamento";
    if (order.status === "DONE")
      return "Concluir indisponível: O.S. já concluída";
    if (order.status !== "IN_PROGRESS")
      return "Concluir indisponível: O.S. não está em execução";
    return "Concluir execução";
  }

  function getChargeUnavailableReason(
    order: NonNullable<typeof selectedOrder>
  ) {
    if (!capabilities.generateCharge)
      return "Cobrar indisponível: ação não disponível";
    if (anyActionPending)
      return "Cobrar indisponível: outra ação está em andamento";
    if (order.hasCharge) return "Cobrar indisponível: cobrança já vinculada";
    if (order.nextAction?.type !== "charge")
      return "Ainda não é possível gerar a cobrança desta O.S.";
    return "Gerar cobrança";
  }

  const pageMetrics = [
    { label: "Abertas", filter: "open", tone: "orange", icon: <ClipboardList />, query: openTotal },
    { label: "Em andamento", filter: "in_progress", tone: "purple", icon: <Clock />, query: progressTotal },
    { label: "Atrasadas", filter: "overdue", tone: "red", icon: <TriangleAlert />, query: overdueTotal },
    { label: "Concluídas", filter: "done", tone: "green", icon: <CircleCheck />, query: doneTotal },
  ] as const;
  const chosenMetric = pageMetrics.find(metric => metric.filter === metricFilter);
  const metricValue = (query: typeof openTotal) => query.isError ? "Indisponível" : !query.isSuccess || query.isFetching ? "…" : String(query.data.meta.total);
  const applyMetric = (filter: ServiceOrdersFilter) => {
    setSearchTerm(""); setCustomerFilter("all"); setResponsibleFilter("all"); setDeadlineFilter("all"); setPriorityFilter("all");
    setActiveFilter(filter); setCurrentPage(1); setMetricFilter(null);
  };
  const clearListFilters = () => {
    setSearchTerm(""); setActiveFilter("all"); setCustomerFilter("all"); setResponsibleFilter("all"); setDeadlineFilter("all"); setPriorityFilter("all"); setCurrentPage(1);
  };
  const filterLabels: Record<ServiceOrdersFilter, string | null> = { all: null, open: "Abertas", in_progress: "Em andamento", overdue: "Atrasadas", done: "Concluídas", without_charge: "Concluídas sem cobrança" };
  // No celular os filtros ficam recolhidos: o que está valendo precisa aparecer fora deles.
  const activeFilters = [
    filterLabels[activeFilter],
    responsibleFilter === "all" ? null : responsibleFilter === "unassigned" ? "Sem responsável" : safeText(peopleById.get(String(responsibleFilter))?.name, "Responsável escolhido"),
    customerFilter === "all" ? null : safeText(customerById.get(String(customerFilter))?.name, "Cliente escolhido"),
    deadlineFilter === "overdue" ? "Prazo vencido" : deadlineFilter === "no_deadline" ? "Sem prazo" : null,
    priorityFilter === "all" ? null : `Prioridade ${priorityFilter}`,
  ].filter((label): label is string => Boolean(label));
  const trailCharge = (order: NonNullable<typeof selectedOrder>): OrderTrailInput["charge"] =>
    !canReadFinance || order.financialUnavailable ? null
      // Retorno e garantia podem não gerar cobrança; só a decisão oficial diz que há algo a cobrar.
      : !order.hasCharge ? (order.nextAction?.type === "charge" ? "none" : null)
      : order.paymentConfirmed && order.chargeStatus === "PAID" ? "paid"
      : order.chargeOverdue ? "overdue"
      : order.chargePending ? "pending"
      // Cancelada ou sem confirmação: não há valor a receber para mostrar.
      : null;
  // Ações que não cabem no estado atual: o tema legado as mostra desabilitadas no desktop.
  const inactiveAction = premiumSkin ? "hidden" : "hidden md:inline-flex";
  const mainAction = premiumSkin ? "col-span-full" : undefined;
  const completingOrder = enrichedOrders.find(item => item.id === completingId) ?? null;
  const completionProgress = completingId ? benchProgress : null;
  const completionChecklistReady = benchChecklistQuery.isSuccess && !benchChecklistQuery.isFetching && !benchChecklistQuery.isError;
  const detailMatches = Boolean(detailId && selectedOrder?.id === detailId && selectedOrderId === detailId);

  const orderDetail = (
    <>
      {!selectedOrder ? (
              <AppPageEmptyState
                title="Selecione uma O.S."
                description="Ao selecionar, o painel mostra execução, cliente, agenda, cobrança e histórico."
              />
            ) : (
              <div className="space-y-3">
                {premiumSkin ? (
                  <section aria-label="Resumo da O.S." className="min-w-0">
                    <h2 className="break-words text-xl font-bold leading-tight tracking-tight">{selectedOrder.title}</h2>
                    <button type="button" onClick={() => navigate(`/customers?customerId=${selectedOrder.customerId}`)} disabled={!selectedOrder.customerId} className="inline-flex min-h-11 max-w-full items-center break-words text-left text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline disabled:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">{selectedOrder.customerName}</button>
                    {selectedOrder.status === "CANCELED" ? <p className="text-sm font-semibold text-[var(--danger)]">O.S. cancelada</p> : <OrderTrail className="mt-2" status={selectedOrder.status} charge={trailCharge(selectedOrder)} />}
                    <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 rounded-2xl bg-[var(--surface-elevated)] p-4 sm:grid-cols-3">
                      {[
                        { label: "Responsável", value: selectedOrder.responsibleName },
                        { label: "Prazo", value: selectedOrder.dueDateLabel, alert: selectedOrder.isOverdue ? `Atrasada há ${selectedOrder.overdueLabel}` : null },
                        ...(canReadFinance || selectedOrder.amountCents !== null ? [{ label: "Valor", value: formatCurrency(selectedOrder.amountCents, selectedOrder.currency, currenciesQuery.isLoading) }] : []),
                        { label: "Situação", value: selectedOrder.riskLabel },
                        { label: "Checklist", value: benchChecklistQuery.isError ? "Indisponível" : benchChecklistQuery.isLoading ? "…" : benchProgress ? `${benchProgress.done} de ${benchProgress.total}` : "Sem tarefas" },
                        { label: "Agendamento", value: selectedOrder.linkedAppointment ? formatDate(selectedOrder.linkedAppointment.startsAt) : selectedOrder.appointmentId ? "Vinculado" : "Sem vínculo" },
                      ].map(({ label, value, alert }: { label: string; value: string; alert?: string | null }) => (
                        <div key={label} className="min-w-0"><dt className="text-xs text-[var(--text-secondary)]">{label}</dt><dd className="mt-0.5 break-words text-sm font-semibold">{value}{alert ? <span className="block text-xs font-semibold text-[var(--danger)]">{alert}</span> : null}</dd></div>
                      ))}
                    </dl>
                    {selectedOrder.raw?.description ? <p className="mt-3 whitespace-pre-wrap break-words text-sm text-[var(--text-secondary)]">{selectedOrder.description}</p> : null}
                  </section>
                ) : <AppInfoCard className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/35 p-3">
                  <p className="text-xs uppercase tracking-wide text-[var(--text-muted)]">
                    Resumo
                  </p>
                  <h2 className="break-words text-lg font-semibold text-[var(--text-primary)]">
                    {selectedOrder.code} · {selectedOrder.title}
                  </h2>
                  <p className="mt-1 break-words text-sm text-[var(--text-secondary)]">
                    {selectedOrder.description}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                    {selectedOrder.decisionAvailable ? (
                      <AppOperationalStatusBadge
                        status={selectedOrder.operationalStatus!}
                        label={getStatusTone(
                          selectedOrder.status,
                          selectedOrder.isOverdue
                        )}
                      />
                    ) : (
                      <AppStatusBadge
                        label="Decisão indisponível"
                        tone="neutral"
                      />
                    )}
                    <span>Responsável: {selectedOrder.responsibleName}</span>
                    <span>Prazo: {selectedOrder.dueDateLabel}</span>
                  </div>
                </AppInfoCard>}

                <AppActionBar className={premiumSkin ? "grid grid-cols-1 gap-2 border-0 bg-transparent p-0 min-[360px]:grid-cols-2 sm:flex sm:flex-wrap sm:justify-start [&>button]:min-w-0" : "gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] px-2 py-2"}>
                  <Button
                    type="button"
                    className={["OPEN", "ASSIGNED"].includes(selectedOrder.status) ? mainAction : inactiveAction}
                    title={getStartUnavailableReason(selectedOrder)}
                    aria-label={getStartUnavailableReason(selectedOrder)}
                    onClick={() => void handleStart(selectedOrder.id)}
                    isLoading={isPendingAction(selectedOrder.id, "start")}
                    loadingLabel="Iniciando..."
                    disabled={
                      !capabilities.start ||
                      !["OPEN", "ASSIGNED"].includes(selectedOrder.status) ||
                      anyActionPending
                    }
                  >
                    {capabilities.start ? "Iniciar" : "Iniciar (indisponível)"}
                  </Button>
                  <Button
                    type="button"
                    className={selectedOrder.status === "IN_PROGRESS" ? mainAction : inactiveAction}
                    title={getCompleteUnavailableReason(selectedOrder)}
                    aria-label={getCompleteUnavailableReason(selectedOrder)}
                    onClick={() => setCompletingId(selectedOrder.id)}
                    isLoading={isPendingAction(selectedOrder.id, "complete")}
                    loadingLabel="Concluindo..."
                    disabled={
                      !capabilities.complete ||
                      selectedOrder.status !== "IN_PROGRESS" ||
                      anyActionPending
                    }
                  >
                    {capabilities.complete
                      ? "Concluir"
                      : "Concluir (indisponível)"}
                  </Button>
                  <Button
                    type="button"
                    className={selectedOrder.nextAction?.type === "charge" ? mainAction : inactiveAction}
                    title={getChargeUnavailableReason(selectedOrder)}
                    aria-label={getChargeUnavailableReason(selectedOrder)}
                    onClick={() => void handleGenerateCharge(selectedOrder.id)}
                    isLoading={isPendingAction(selectedOrder.id, "charge")}
                    loadingLabel="Gerando..."
                    disabled={
                      !capabilities.generateCharge ||
                      selectedOrder.nextAction?.type !== "charge" ||
                      anyActionPending
                    }
                  >
                    {capabilities.generateCharge
                      ? "Cobrar / Gerar cobrança"
                      : "Cobrança (indisponível)"}
                  </Button>
                  {canSettleSelectedCharge ? (
                    <>
                      <Button
                        type="button"
                        onClick={() => settlement.openPayment(selectedSettlementCharge!)}
                        disabled={anyActionPending}
                      >
                        Registrar recebimento
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => settlement.openCancellation(selectedSettlementCharge!)}
                        disabled={anyActionPending}
                      >
                        Cancelar cobrança
                      </Button>
                    </>
                  ) : null}
                  {premiumSkin && capabilities.edit ? (
                    <Button type="button" variant="outline" disabled={anyActionPending} onClick={() => setEditingId(selectedOrder.id)}>Editar O.S.</Button>
                  ) : null}
                  {premiumSkin && selectedOrder.appointmentId ? (
                    <Button type="button" variant="outline" onClick={() => navigate(`/appointments?appointmentId=${selectedOrder.appointmentId}`)}>Abrir agendamento</Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      goToWhatsAppServiceOrder(
                        String(selectedOrder.customerId ?? ""),
                        String(selectedOrder.id ?? "")
                      )
                    }
                  >
                    Enviar WhatsApp
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className={premiumSkin ? "hidden" : undefined}
                    onClick={() =>
                      navigate(
                        `/customers?customerId=${selectedOrder.customerId}`
                      )
                    }
                  >
                    Abrir cliente
                  </Button>
                </AppActionBar>

                {actionFeedback ? (
                  <p role="status" className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    {actionFeedback}
                  </p>
                ) : null}

                {premiumSkin ? <SegmentedTabs tabs={benchViews} value={benchView} onChange={setBenchView} label="Áreas da O.S." ids={benchIds} /> : null}
                {/* As áreas ficam montadas e só se escondem: trocar de aba não perde o que está sendo preenchido. */}
                <div {...benchPanel("execution")}>
                <ServiceOrderQuoteOrigin key={"quote-origin-"+selectedOrder.id} serviceOrderId={selectedOrder.id} />
                <ServiceOrderChecklist key={`checklist-${selectedOrder.id}`} serviceOrderId={selectedOrder.id} status={selectedOrder.status} canWrite={canEditOrder} />
                {role === "ADMIN" && (
                  <ServiceOrderMaterials key={`materials-${selectedOrder.id}`} serviceOrderId={selectedOrder.id} status={selectedOrder.status} />
                )}
                <ServiceOrderEvidence key={selectedOrder.id} serviceOrderId={selectedOrder.id} status={selectedOrder.status} canWrite={canEditOrder} />
                </div>
                <div {...benchPanel("delivery")}>
                <ServiceOrderAcceptance key={`acceptance-${selectedOrder.id}`} serviceOrderId={selectedOrder.id} title={selectedOrder.title} status={selectedOrder.status} canWrite={canEditOrder} />
                <ServiceOrderReturns key={`returns-${selectedOrder.id}`} serviceOrderId={selectedOrder.id} title={selectedOrder.title} status={selectedOrder.status} canCreate={canCreateOrder} />
                </div>

                <div {...benchPanel("context")}>
                <OrderContext premium={premiumSkin}>
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-5">
                  {[
                    {
                      label: "Cliente",
                      value: selectedOrder.customerName,
                      detail: selectedOrder.customerId
                        ? "Cliente vinculado"
                        : "Sem cliente nos dados",
                    },
                    {
                      label: "Execução",
                      value: selectedOrder.statusLabel,
                      detail: selectedOrder.finishedAt
                        ? `Concluída em ${formatDate(selectedOrder.finishedAt)}`
                        : selectedOrder.startedAt
                          ? `Iniciada em ${formatDate(selectedOrder.startedAt)}`
                          : "Não iniciada",
                    },
                    {
                      label: "Financeiro",
                      value: selectedOrder.hasCharge
                        ? selectedOrder.financialStatusLabel
                        : "Sem cobrança",
                      detail: `Valor: ${formatCurrency(selectedOrder.amountCents,selectedOrder.currency,currenciesQuery.isLoading)}`,
                    },
                    {
                      label: "Agendamento",
                      value: selectedOrder.linkedAppointment
                        ? "Agendamento vinculado"
                        : "Sem agendamento vinculado",
                      detail: selectedOrder.linkedAppointment
                        ? formatDate(selectedOrder.linkedAppointment?.startsAt)
                        : "Sem data de agenda",
                    },
                    {
                      label: "Governança/Timeline",
                      value:
                        serviceOrderTimelineEvents.length > 0
                          ? `${serviceOrderTimelineEvents.length} evento(s)`
                          : "Sem prova carregada",
                      detail: selectedOrder.riskLabel,
                    },
                  ].map(card => (
                    <AppInfoCard
                      key={card.label}
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)]/70 p-3 text-sm"
                    >
                      <p className="text-xs uppercase text-[var(--text-muted)]">
                        {card.label}
                      </p>
                      <p className="mt-1 font-semibold text-[var(--text-primary)]">
                        {card.value}
                      </p>
                      <p className="mt-1 text-xs text-[var(--text-secondary)]">
                        {card.detail}
                      </p>
                    </AppInfoCard>
                  ))}
                </div>

                <div className="grid gap-2 md:grid-cols-2">
                  <AppInfoCard className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3">
                    <p className="text-xs uppercase text-[var(--text-muted)]">
                      Registros de execução
                    </p>
                    {executionsQuery.isLoading ? (
                      <p className="mt-2 text-sm text-[var(--text-secondary)]">
                        Carregando registros...
                      </p>
                    ) : executionsQuery.error ? (
                      <div className="mt-2 text-sm text-[var(--text-secondary)]">
                        <p>Registros temporariamente indisponíveis.</p>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void executionsQuery.refetch()}
                        >
                          Tentar novamente
                        </Button>
                      </div>
                    ) : normalizeArrayPayload<any>(executionsQuery.data)
                        .length ? (
                      <ul className="mt-2 space-y-2">
                        {normalizeArrayPayload<any>(executionsQuery.data)
                          .slice(0, 3)
                          .map((execution, index) => (
                            <li
                              key={`${String(execution?.id ?? "execution")}-${index}`}
                              className="rounded-md bg-[var(--surface-subtle)] p-2 text-xs text-[var(--text-secondary)]"
                            >
                              <span className="font-medium text-[var(--text-primary)]">
                                {getStatusLabel(
                                  String(execution?.status ?? "").toUpperCase()
                                )}
                              </span>{" "}
                              · início {formatDate(execution?.startedAt)} · fim{" "}
                              {formatDate(execution?.endedAt)}
                              {execution?.notes ? (
                                <p className="mt-1">
                                  {sanitizeOperationalText(execution.notes)}
                                </p>
                              ) : null}
                            </li>
                          ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-sm text-[var(--text-secondary)]">
                        Nenhum registro de execução.
                      </p>
                    )}
                  </AppInfoCard>
                  <AppInfoCard className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3">
                    <p className="text-xs uppercase text-[var(--text-muted)]">
                      Comunicação
                    </p>
                    <p className="mt-2 text-sm text-[var(--text-secondary)]">
                      Abra a conversa contextual da O.S. para enviar a
                      atualização pelo fluxo canônico de WhatsApp.
                    </p>
                    <Button
                      className="mt-3"
                      size="sm"
                      variant="outline"
                      disabled={!selectedOrder.customerId}
                      onClick={() =>
                        goToWhatsAppServiceOrder(
                          selectedOrder.customerId,
                          selectedOrder.id
                        )
                      }
                    >
                      Abrir WhatsApp
                    </Button>
                  </AppInfoCard>
                </div>

                <section aria-labelledby="service-order-timeline-title">
                  <h3
                    id="service-order-timeline-title"
                    className="mb-2 font-semibold text-[var(--text-primary)]"
                  >
                    Timeline
                  </h3>
                  {timelineQuery.isLoading ? (
                    <AppPageLoadingState description="Carregando histórico..." />
                  ) : timelineQuery.error ? (
                    <AppPageErrorState
                      description="Timeline indisponível. Os fatos e ações da O.S. permanecem disponíveis."
                      actionLabel="Tentar novamente"
                      onAction={() => void timelineQuery.refetch()}
                    />
                  ) : serviceOrderTimelineEvents.length === 0 ? (
                    <AppPageEmptyState
                      title="Sem eventos na Timeline"
                      description="Nenhum acontecimento registrado para esta O.S."
                    />
                  ) : (
                    <EntityTimelineCard
                      title="Histórico da O.S."
                      subtitle="Evidências cronológicas retornadas pela Timeline."
                      events={serviceOrderTimelineEvents}
                      fullTimelineLabel="Abrir Timeline da O.S."
                      onFullTimeline={() =>
                        navigate(`/timeline?serviceOrderId=${selectedOrder.id}`)
                      }
                    />
                  )}
                </section>
                </OrderContext>
                </div>


              </div>
            )}
    </>
  );

  return (
    <AppPageShell ref={mobile.anchorRef} data-orders={premiumSkin ? "premium" : undefined} className={cn("operational-mobile-page mobile-module-page gap-3", premiumSkin && "nexo-dash min-w-0")}>
      {currenciesQuery.isError&&<div role="status" className="rounded-xl border border-[var(--border-subtle)] p-3 text-sm">Não foi possível confirmar a moeda dos valores. As ordens continuam disponíveis.<Button variant="outline" className="ml-2" onClick={()=>void currenciesQuery.refetch()}>Consultar moedas novamente</Button></div>}
      <MobileDetailBack visible={mobile.isOpen} onBack={mobile.back} label="Voltar às ordens de serviço" />
      <MobileDetailState visible={mobile.isOpen && !selectedOrder} loading={serviceOrdersQuery.isLoading} failed={serviceOrdersQuery.isError} onRetry={() => void serviceOrdersQuery.refetch()} />
      <div className={`${mobile.listClass} space-y-3`}>
      {premiumSkin ? (
        <section aria-label="Ordens de Serviço" className="nexo-dash-hero relative isolate overflow-hidden rounded-2xl border border-[var(--border-subtle)] p-4 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><ClipboardList className="size-5" /></span>
            <div className="min-w-0 flex-1"><h1 className="text-[22px] font-bold leading-tight tracking-tight sm:text-2xl">Ordens de Serviço</h1><p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">Acompanhe a execução, os prazos e as cobranças.</p></div>
            {canCreateOrder && <button type="button" disabled={customersQuery.isError} data-create-focus="order" onClick={event => { createTriggerRef.current = event.currentTarget; setOpenCreate(true); }} className="nexo-brand-action flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)] sm:w-auto"><Plus className="size-[18px]" />Nova O.S.</button>}
          </div>
        </section>
      ) : <>
      <MobileModuleHeader title="Serviços" description="Acompanhe suas ordens de serviço."
        context={serviceOrdersQuery.isSuccess ? `${serviceOrders.length} ${serviceOrders.length === 1 ? "ordem" : "ordens"} nesta página` : undefined}
        primaryAction={canCreateOrder ? <Button className="min-h-11" disabled={customersQuery.isError} data-create-focus="order" onClick={event => { createTriggerRef.current = event.currentTarget; setOpenCreate(true); }}>Nova O.S.</Button> : undefined}
      />
      <div className="hidden md:block">
      <AppOperationalHeader
        title="Ordens de Serviço"
        description="Execute e acompanhe cada O.S. com cliente, responsável e cobrança."
        density="compact"
        primaryAction={
          <Button
            type="button"
            data-create-focus="order" onClick={event => { createTriggerRef.current = event.currentTarget; setOpenCreate(true); }}
            disabled={!canCreateOrder || customersQuery.isError}
            title={
              customersQuery.isError
                ? "Nova O.S. indisponível enquanto clientes não puderem ser carregados"
                : "Criar nova ordem de serviço"
            }
          >
            Nova O.S.
          </Button>
        }
      />
      </div>
      </>}

      {premiumSkin ? (
        <section aria-label="Indicadores das ordens de serviço" className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
          {pageMetrics.map(metric => <MetricCard key={metric.filter} label={metric.label} value={metricValue(metric.query)} tone={metric.tone} icon={metric.icon}
            note={urlCustomerId || urlServiceOrderId || urlAppointmentId ? "Filtrado" : undefined} onOpen={() => setMetricFilter(metric.filter)} />)}
        </section>
      ) : null}

      {[customersQuery, appointmentsQuery, chargesQuery, peopleQuery].some(
        query => Boolean(query.error)
      ) ? (
        <AppInfoCard
          role="status"
          className="flex flex-col gap-3 rounded-xl border border-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_9%,var(--surface-base))] p-4 text-sm text-[var(--text-secondary)] sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p className="font-semibold text-[var(--text-primary)]">
              Dados auxiliares parcialmente indisponíveis
            </p>
            <p>
              A lista principal continua disponível. Cliente, responsável,
              agenda ou cobrança podem aparecer sem confirmação; isso não
              significa ausência saudável de pendências.
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() =>
              void Promise.all([
                customersQuery.refetch(),
                appointmentsQuery.refetch(),
                ...(canReadFinance ? [chargesQuery.refetch()] : []),
                peopleQuery.refetch(),
              ])
            }
          >
            Tentar novamente
          </Button>
        </AppInfoCard>
      ) : null}

      {premiumSkin && activeFilters.length > 0 ? (
        <div role="status" className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 rounded-xl bg-[var(--accent-soft)] px-3 py-1 text-sm">
          <span className="min-w-0 break-words">Filtro: <strong className="font-semibold">{activeFilters.join(" · ")}</strong></span>
          <button type="button" onClick={clearListFilters} className="min-h-11 shrink-0 font-semibold text-[var(--nx-brand-text,var(--accent-primary))] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Limpar</button>
        </div>
      ) : null}

      <AppFiltersBar className="min-w-0 shrink-0 flex-col items-stretch gap-2 border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2 md:flex-row md:items-center">
        <div className="min-w-0 flex-1 md:min-w-[16rem]">
          <label className="sr-only" htmlFor="service-order-search">
            Buscar ordens de serviço
          </label>
          <AppInput
            id="service-order-search"
            value={searchTerm}
            onChange={event => setSearchTerm(event.target.value)}
            placeholder="Buscar por código, cliente ou descrição"
            className="h-11 w-full md:h-9"
          />
        </div>
<ResponsiveDetails title="Mais filtros" controls>

        <div className="w-full md:max-w-[190px]">
          <AppSelect
            value={customerFilter}
            onValueChange={setCustomerFilter}
            ariaLabel="Filtrar por cliente"
            options={[
              { value: "all", label: "Todos os clientes" },
              ...customers.map(customer => ({
                value: String(customer.id),
                label: safeText(customer.name, "Cliente"),
              })),
            ]}
          />
        </div>
        <div className="w-full md:max-w-[220px]">
          <AppSelect
            value={responsibleFilter}
            onValueChange={setResponsibleFilter}
            ariaLabel="Filtrar por responsável"
            options={[
              { value: "all", label: "Todos os responsáveis" },
              { value: "unassigned", label: "Sem responsável" },
              ...people.map(person => ({
                value: String(person.id),
                label: safeText(person.name, "Pessoa"),
              })),
            ]}
          />
        </div>
        <div className="w-full md:w-auto md:min-w-[150px]">
          <AppSelect
            value={deadlineFilter}
            onValueChange={value => setDeadlineFilter(value as DeadlineFilter)}
            ariaLabel="Filtrar por prazo"
            options={[
              { value: "all", label: "Todos os prazos" },
              { value: "overdue", label: "Atrasadas" },
              { value: "no_deadline", label: "Sem prazo" },
            ]}
          />
        </div>
        <div className="w-full md:w-auto md:min-w-[170px]">
          <AppSelect
            value={priorityFilter}
            onValueChange={value => setPriorityFilter(value as PriorityFilter)}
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
        <div className="flex flex-wrap items-center gap-2">
          {[
            { key: "all", label: "Todas" },
            { key: "open", label: "Abertas" },
            { key: "in_progress", label: "Em andamento" },
            { key: "overdue", label: "Atrasadas" },
            { key: "done", label: "Concluídas" },
          ].map(filter => (
            <button
              key={filter.key}
              type="button"
              aria-pressed={activeFilter === filter.key}
              className={cn(
                "min-h-11 rounded-md border px-3 text-sm font-medium transition-colors md:h-8 md:min-h-0 md:text-xs",
                activeFilter === filter.key
                  ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              )}
              onClick={() => setActiveFilter(filter.key as ServiceOrdersFilter)}
            >
              {filter.label}
            </button>
          ))}
          <AppDropdown>
            <AppDropdownTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-8">
                Mais filtros
              </Button>
            </AppDropdownTrigger>
            <AppDropdownContent
              align="end"
              sideOffset={8}
              collisionPadding={12}
              className="min-w-[240px] p-2"
            >
              <AppDropdownItem
                onSelect={() => setActiveFilter("without_charge")}
                className={cn(
                  activeFilter === "without_charge" &&
                    "font-semibold text-[var(--nx-brand-text,var(--accent-primary))]"
                )}
              >
                Concluídas sem cobrança
              </AppDropdownItem>
            </AppDropdownContent>
          </AppDropdown>
        </div>
        <span className="rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-muted)]">
          {filteredOrders.length} exibidas de {serviceOrdersQuery.data?.meta.total ?? 0} O.S.
        </span>

</ResponsiveDetails>
</AppFiltersBar>

      </div>
      <div className="space-y-3">
        <div className="flex flex-col gap-3">
          <AppSectionBlock
            title="Carteira operacional de O.S."
            subtitle="Cliente, serviço, status, responsável, prazo e ação principal em linhas operacionais selecionáveis."
            className={`mobile-flat-section flex flex-col ${mobile.listClass}`}
            compact
          >
            {isLoading ? (
              <AppPageLoadingState description="Carregando ordens de serviço..." />
            ) : hasBlockingError ? (
              <AppPageErrorState
                description={
                  serviceOrdersQuery.error?.message ??
                  "Não foi possível carregar as ordens de serviço."
                }
                actionLabel="Tentar novamente"
                onAction={() => void refreshEverything()}
              />
            ) : filteredOrders.length === 0 ? (
              // F2 · Lote 3: primeira utilização ≠ filtro sem resultado; a ação só aparece para quem pode criar.
              <AppPageEmptyState
                title={enrichedOrders.length === 0 && !hasListFilters ? "Nenhuma ordem de serviço" : "Nenhum resultado para os filtros"}
                description={enrichedOrders.length === 0 && !hasListFilters
                  ? canCreateOrder ? "Crie a primeira O.S. para iniciar o atendimento." : "Ainda não há ordens de serviço. Seu perfil consulta as O.S., mas a criação fica com quem tem permissão de abrir atendimentos."
                  : "Limpe os filtros para ver as ordens."}
                action={hasListFilters
                  ? <Button variant="outline" onClick={clearListFilters}>Limpar filtros</Button>
                  : canCreateOrder && enrichedOrders.length === 0
                    ? <Button className="min-h-11" data-empty-cta="order" disabled={customersQuery.isError} onClick={event => { createTriggerRef.current = event.currentTarget; setOpenCreate(true); }}><Plus className="size-4" />Nova O.S.</Button>
                    : undefined}
              />
            ) : (
              <div className="space-y-3">
                <div className={cn("grid gap-2 md:max-h-[560px] md:overflow-auto md:pr-1", premiumSkin && "md:gap-3")}>
                  {paginatedOrders.map(item => {
                    const isSelected = selectedOrder?.id === item.id;
                    return (
                      <AppInfoCard
                        key={item.id}
                        id={`service-order-row-${item.id}`}
                        role="button"
                        aria-label={`Abrir ordem de serviço de ${item.customerName}`}
                        tabIndex={0}
                        className={cn(
                          "module-list-item rounded-xl border p-3 transition-colors hover:border-[var(--accent-primary)]/45",
                          premiumSkin && "md:p-4",
                          isSelected
                            ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]/35"
                            : "border-[var(--border-subtle)] bg-[var(--surface-subtle)]"
                        )}
                        onClick={event => { openOrderDetail(item.id, event.currentTarget); }}
                        onKeyDown={event => {
                          if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                            event.preventDefault();
                            openOrderDetail(item.id, event.currentTarget);
                          }
                        }}
                      >
                        <div className={cn("grid gap-3 md:grid-cols-2", premiumSkin ? "md:gap-4 2xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.75fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_auto] 2xl:items-center" : "lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.75fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_auto] lg:items-center")}>
                          <div className="min-w-0">
                            <p className="break-words text-sm font-semibold text-[var(--text-primary)]">
                              {item.customerName}
                            </p>
                            <p className="mt-1 break-words text-xs text-[var(--text-secondary)]">
                              Serviço: {item.title}
                            </p>
                            {premiumSkin ? <OrderTrail compact className="mt-3" status={item.status} charge={trailCharge(item)} /> : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {item.decisionAvailable ? (
                              <>
                                <AppOperationalStatusBadge
                                  status={item.operationalStatus!}
                                  label={getStatusTone(
                                    item.status,
                                    item.isOverdue
                                  )}
                                />
                                <AppPriorityBadge
                                  priority={item.priority!}
                                  label={item.riskLabel}
                                />
                              </>
                            ) : (
                              <AppStatusBadge
                                label="Decisão indisponível"
                                tone="neutral"
                              />
                            )}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            <p className="font-medium text-[var(--text-primary)]">
                              {item.responsibleName}
                            </p>
                            <p>{item.dueDate ? `Prazo: ${item.dueDateLabel}` : "Sem prazo"}</p>
                            {item.isOverdue ? (
                              <p className="font-semibold text-[var(--danger)]">Atrasada há {item.overdueLabel}</p>
                            ) : null}
                          </div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            <p data-testid={"order-amount-"+item.id} className="font-medium text-[var(--text-primary)]">
                              {formatCurrency(item.amountCents,item.currency,currenciesQuery.isLoading)}
                            </p>
                            <p>{item.financialStatusLabel}</p>
                          </div>
                          <div
                            className="flex items-center justify-end gap-2"
                            onClick={event => event.stopPropagation()}
                          >
                            <Button
                              size="sm"
                              disabled={
                                anyActionPending ||
                                !item.nextAction ||
                                (item.nextAction.type === "charge"
                                  ? !capabilities.generateCharge
                                  : ["start", "complete", "edit"].includes(
                                      item.nextAction.type
                                    ) && !canEditOrder)
                              }
                              onClick={event => runPrimaryAction(item, event.currentTarget)}
                            >
                              {item.nextAction?.label ?? "Decisão indisponível"}
                            </Button>
                            <AppRowActionsDropdown
                              triggerLabel="Ações da O.S."
                              items={[
                                {
                                  label: capabilities.start
                                    ? "Iniciar execução"
                                    : "Iniciar (indisponível)",
                                  tone: "primary",
                                  onSelect: () => void handleStart(item.id),
                                  disabled:
                                    !capabilities.start ||
                                    !["OPEN", "ASSIGNED"].includes(
                                      item.status
                                    ) ||
                                    anyActionPending,
                                },
                                {
                                  label: capabilities.complete
                                    ? "Concluir execução"
                                    : "Concluir (indisponível)",
                                  tone: "primary",
                                  onSelect: () => setCompletingId(item.id),
                                  disabled:
                                    !capabilities.complete ||
                                    item.status !== "IN_PROGRESS" ||
                                    anyActionPending,
                                },
                                {
                                  label: capabilities.generateCharge
                                    ? "Cobrar cliente"
                                    : "Cobrança (indisponível)",
                                  tone: "primary",
                                  onSelect: () =>
                                    void handleGenerateCharge(item.id),
                                  disabled:
                                    !capabilities.generateCharge ||
                                    item.nextAction?.type !== "charge" ||
                                    anyActionPending,
                                },
                                {
                                  label: "Editar O.S.",
                                  tone: "primary",
                                  onSelect: () => setEditingId(item.id),
                                  disabled: !capabilities.edit,
                                },
                                { type: "separator", label: "Navegação" },
                                {
                                  label: "Abrir O.S.",
                                  onSelect: () => { openOrderDetail(item.id); },
                                },
                                {
                                  label: "Enviar WhatsApp",
                                  onSelect: () =>
                                    goToWhatsAppServiceOrder(
                                      String(item.customerId ?? ""),
                                      String(item.id ?? "")
                                    ),
                                },
                                {
                                  label: "Abrir cliente",
                                  onSelect: () =>
                                    navigate(
                                      `/customers?customerId=${item.customerId}`
                                    ),
                                },
                              ]}
                            />
                          </div>
                        </div>
                      </AppInfoCard>
                    );
                  })}
                </div>
                <AppPagination
                  currentPage={currentPage}
                  totalItems={serviceOrdersQuery.data?.meta.total ?? 0}
                  pageSize={pageSize}
                  onPageChange={setCurrentPage}
                />
              </div>
            )}
          </AppSectionBlock>

          {!premiumSkin && filteredOrders.length > 0 && !isLoading && !hasBlockingError ? (          <AppSectionBlock
            title="Detalhe da O.S."
            subtitle="Status, cliente, serviço, responsável, prazo, ações, financeiro e timeline curta."
            className={`mobile-flat-section flex flex-col ${mobile.detailClass}`}
            compact
          >
            {orderDetail}
          </AppSectionBlock>) : null}
        </div>
      </div>

      {premiumSkin && (
        <>
          <DetailModal open={Boolean(chosenMetric)} onOpenChange={open => { if (!open) setMetricFilter(null); }} title={chosenMetric?.label ?? "Indicador"} description="Total de ordens de serviço" icon={chosenMetric?.icon}>
            {chosenMetric && <div className="space-y-3"><strong className="block text-3xl font-bold tabular-nums">{metricValue(chosenMetric.query)}</strong><p className="text-sm text-[var(--text-secondary)]">{urlCustomerId || urlServiceOrderId || urlAppointmentId ? "Total com os filtros atuais." : "Total da carteira, em todas as páginas."}</p>{chosenMetric.query.isError && <Button variant="outline" onClick={() => void chosenMetric.query.refetch()}>Tentar novamente</Button>}<Button className="w-full" onClick={() => applyMetric(chosenMetric.filter)}>Consultar ordens</Button></div>}
          </DetailModal>
          <DetailModal open={Boolean(detailId && !openCreate && !editingId)} onOpenChange={open => { if (!open) { orderDetailClosingRef.current = true; setDetailId(null); } }} onCloseAutoFocus={restoreOrderDetailFocus} title="Detalhes da O.S." description="Execução, materiais, evidências, cobrança e histórico" icon={<ClipboardList />} size="lg">
            {detailMatches ? orderDetail : isLoading ? <AppPageLoadingState description="Carregando ordem de serviço..." /> : hasBlockingError ? <AppPageErrorState description="Não foi possível consultar a O.S." actionLabel="Tentar novamente" onAction={() => void refreshEverything()} /> : <AppPageEmptyState title="O.S. indisponível agora" description="A ordem selecionada não está disponível no resultado atual. Feche esta janela e consulte novamente." />}
          </DetailModal>
        </>
      )}
      <CreateServiceOrderModal
          returnFocusRef={createTriggerRef}
          returnFocusFallback='[data-create-focus="order"]'
        open={openCreate && canCreateOrder}
        onClose={() => setOpenCreate(false)}
        onSuccess={() => void refreshEverything()}
        customers={customers.map(item => ({
          id: String(item?.id ?? ""),
          name: safeText(item?.name, "Cliente"),
        }))}
        people={people.map(item => ({
          id: String(item?.id ?? ""),
          name: safeText(item?.name, "Pessoa"),
        }))}
        appointmentId={urlAppointmentId || undefined}
        initialCustomerId={
          urlCustomerId || selectedOrder?.customerId || undefined
        }
      />

      <EditServiceOrderModal
        isOpen={Boolean(editingId) && canEditOrder}
        onClose={() => setEditingId(null)}
        onSuccess={() => {
          setEditingId(null);
          void refreshEverything();
        }}
        serviceOrderId={editingId}
        people={people.map(item => ({
          id: String(item?.id ?? ""),
          name: safeText(item?.name, "Pessoa"),
        }))}
      />
      <ConfirmDialog
        open={Boolean(completingId)}
        title="Concluir a O.S.?"
        description={benchChecklistQuery.isLoading || benchChecklistQuery.isFetching ? "Conferindo o checklist..." : [
          completingOrder ? `${completingOrder.title}, de ${completingOrder.customerName}.` : "",
          completionProgress && completionProgress.done < completionProgress.total
            ? `O checklist tem ${completionProgress.total - completionProgress.done} ${completionProgress.total - completionProgress.done === 1 ? "tarefa pendente" : "tarefas pendentes"}, que não ${completionProgress.total - completionProgress.done === 1 ? "poderá" : "poderão"} mais ser ${completionProgress.total - completionProgress.done === 1 ? "marcada" : "marcadas"}.`
            : "",
          benchChecklistQuery.isError ? "Não foi possível consultar o checklist. Volte e tente novamente antes de concluir a O.S." : "",
          "A execução será encerrada, e a cobrança pode ser criada automaticamente.",
        ].filter(Boolean).join(" ")}
        actionLabel="Concluir O.S."
        cancelLabel="Voltar"
        isLoading={completeExecutionMutation.isPending}
        confirmDisabled={!completionChecklistReady}
        onCancel={() => setCompletingId(null)}
        onConfirm={() => { if (!completionChecklistReady) return; const id = completingId; setCompletingId(null); if (id) void handleComplete(id); }}
      />
      {settlement.dialogs}
    </AppPageShell>
  );
}
