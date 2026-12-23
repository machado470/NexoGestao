import { presentationLabel } from "@/lib/presentation-labels";
import { ResponsiveDetails } from "@/components/ResponsiveDetails";
import { chargeBalance, upcomingAppointment } from "@/lib/customer-facts";
import { transientReadOptions } from "@/lib/read-query-retry";
import { MobileModuleHeader } from "@/components/MobileModuleHeader";
import { useCreateFromRoute } from "@/hooks/useCreateFromRoute";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate, type Instant } from "@/lib/organization-locale";
import { useIsMobile } from "@/hooks/useMobile";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Users,
  UserCheck,
  UserMinus,
  ShieldAlert as PortfolioRiskIcon,
  CalendarClock,
  CreditCard,
  MessageCircle,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { toast } from "sonner";
import { can } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useAuth } from "@/contexts/AuthContext";
import { CustomerDuplicatesDialog, CustomerDuplicatesTrigger } from "@/components/customers/CustomerDuplicatesDialog";
import { trpc } from "@/lib/trpc";
import { useModuleAvailable } from "@/lib/commercial-module-gate";
import CreateCustomerModal from "@/components/CreateCustomerModal";
import EditCustomerModal from "@/components/EditCustomerModal";
import { CreateAppointmentModal } from "@/components/CreateAppointmentModal";
import { CreateChargeModal } from "@/components/CreateChargeModal";
import {
  CustomerDetailWindow,
  CustomersPremiumHero,
  CustomerWallet,
  PortfolioIndicators,
  RiskCustomersWindow,
  type CustomerDetail,
  type CustomerOperations,
  type CustomerRow,
  type PortfolioIndicator,
} from "@/components/customers/CustomersPremium";
import CreateServiceOrderModal from "@/components/CreateServiceOrderModal";
import {
  normalizeArrayPayload,
  normalizeObjectPayload,
} from "@/lib/query-helpers";
import { usePageDiagnostics } from "@/hooks/usePageDiagnostics";
import { useOperationalMemoryState } from "@/hooks/useOperationalMemory";
import { presentationStatusLabel } from "@/lib/presentation-status";
import { Button } from "@/components/ui/button";
import { NexoEvidenceTimeline, NexoExecutiveMetric } from "@/components/app";
import {
  AppAlert,
  AppAlertDescription,
  AppAlertTitle,
  AppOperationalStatusBadge,
  AppPageShell,
  AppPriorityBadge,
  AppRowActionsDropdown,
  AppSectionCard,
  AppStatusBadge,
} from "@/components/app-system";
import {
  AppDataTable,
  AppFiltersBar,
  AppContextWorkspace,
  AppOperationalHeader,
  AppPageEmptyState,
  AppPageErrorState,
  AppPageLoadingState,
  AppPagination,
  AppSectionBlock,
} from "@/components/internal-page-system";
import { cn } from "@/lib/utils";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";

function sanitizeCustomerTimelineText(
  value: unknown,
  fallback = "Evento operacional registrado"
) {
  const text = String(value ?? "").trim();
  if (!text) return fallback;
  return text
    .replace(/\b[A-Z]+(?:_[A-Z0-9]+){1,}\b/g, fallback)
    .replace(/\b(?:payload|eventType|entityId|slug|uuid)\b:?/gi, "")
    .replace(/#[a-z0-9-]{8,}/gi, "referência operacional")
    .replace(/\b[a-f0-9]{12,}\b/gi, "referência operacional")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function humanizeCustomerTimelineEvent(event: Record<string, any>) {
  const normalizedType = String(
    event.eventType ?? event.type ?? event.action ?? ""
  ).toUpperCase();
  const known: Record<string, { type: string; summary: string }> = {
    CUSTOMER_APPOINTMENT_CREATED: {
      type: "Agendamento criado",
      summary: "Novo compromisso registrado para o cliente.",
    },
    APPOINTMENT_CREATED: {
      type: "Agendamento criado",
      summary: "Novo compromisso registrado para o cliente.",
    },
    APPOINTMENT_CONFIRMED: {
      type: "Agendamento confirmado",
      summary: "Cliente confirmado na agenda.",
    },
    CUSTOMER_SERVICE_ORDER_CREATED: {
      type: "O.S. criada",
      summary: "Ordem de serviço aberta para o cliente.",
    },
    SERVICE_ORDER_CREATED: {
      type: "O.S. criada",
      summary: "Ordem de serviço aberta para o cliente.",
    },
    SERVICE_ORDER_COMPLETED: {
      type: "O.S. concluída",
      summary: "Serviço finalizado para o cliente.",
    },
    CUSTOMER_WHATSAPP_MESSAGE_SENT: {
      type: "Mensagem enviada",
      summary: "Contato operacional registrado com o cliente.",
    },
    WHATSAPP_MESSAGE_SENT: {
      type: "Mensagem enviada",
      summary: "Contato operacional registrado com o cliente.",
    },
    MESSAGE_SENT: {
      type: "Mensagem enviada",
      summary: "Contato operacional registrado com o cliente.",
    },
    CUSTOMER_CHARGE_CONTEXT_UPDATED: {
      type: "Cobrança revisada",
      summary: "Contexto financeiro do cliente foi atualizado.",
    },
    PAYMENT_RECEIVED: {
      type: "Pagamento recebido",
      summary: "Pagamento registrado no histórico do cliente.",
    },
    CHARGE_CREATED: {
      type: "Cobrança criada",
      summary: "Cobrança registrada para o cliente.",
    },
  };
  const explicit = sanitizeCustomerTimelineText(
    event.summary ?? event.description ?? event.title,
    known[normalizedType]?.summary ?? "Evento operacional registrado"
  );
  return {
    type: known[normalizedType]?.type ?? "Evento operacional registrado",
    summary: explicit,
  };
}

type Customer = Record<string, any>;
type Appointment = Record<string, any>;
type ServiceOrder = Record<string, any>;
type Charge = Record<string, any>;

type Workspace = {
  customer?: Record<string, any>;
  appointments?: Appointment[];
  serviceOrders?: ServiceOrder[];
  charges?: Charge[];
  timeline?: Record<string, any>[];
  salesOrders?: Record<string, any>[];
  pending?: Record<string, unknown> | null;
  totalSpentCents?: number;
};

type CustomerFilter = "all" | "active" | "inactive";
type OfficialPriorityFilter = "all" | "P0" | "P1" | "P2" | "P3";
type OfficialRiskFilter =
  | "all"
  | "NORMAL"
  | "WARNING"
  | "RESTRICTED"
  | "SUSPENDED";

type CustomerProfile = {
  customer: Customer;
  customerId: string;
  appointments: Appointment[];
  serviceOrders: ServiceOrder[];
  charges: Charge[];
  overdue: number;
  pending: number;
  pendingCents: number;
  lastInteractionAt: Date | null;
  hasOpenServiceOrder: boolean;
  lastService?: ServiceOrder;
  activeServiceOrder?: ServiceOrder;
  nextAppointment?: Appointment;
  contact: string;
  pendingChargeId: string | null;
};

type CustomerOperationalEventType =
  | "CUSTOMER_APPOINTMENT_CREATED"
  | "CUSTOMER_SERVICE_ORDER_CREATED"
  | "CUSTOMER_WHATSAPP_MESSAGE_SENT"
  | "CUSTOMER_CHARGE_CONTEXT_UPDATED";

const pageSize = 8;
const openServiceOrderStatuses = ["OPEN", "ASSIGNED", "IN_PROGRESS"];
const pendingChargeStatuses = ["OVERDUE", "PENDING"];

function formatCurrency(cents?: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(Number(cents ?? 0) / 100);
}

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatMobileDate(value: unknown, fallback = "Não informado") {
  const date = toDate(value);
  return date ? date.toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : fallback;
}

function normalizeWorkspace(input: unknown): Workspace {
  const raw = normalizeObjectPayload<any>(input) ?? {};
  return {
    customer: normalizeObjectPayload(raw.customer) ?? {},
    appointments: normalizeArrayPayload(
      raw.appointments ?? raw.customerAppointments
    ),
    serviceOrders: normalizeArrayPayload(raw.serviceOrders ?? raw.orders),
    charges: normalizeArrayPayload(raw.charges ?? raw.finance),
    timeline: normalizeArrayPayload(raw.timeline ?? raw.events),
    salesOrders: normalizeArrayPayload(raw.salesOrders),
    pending: normalizeObjectPayload<Record<string, unknown>>(raw.pending) ?? null,
    totalSpentCents:
      raw.totalSpentCents !== null &&
      raw.totalSpentCents !== undefined &&
      Number.isFinite(Number(raw.totalSpentCents))
        ? Math.max(0, Number(raw.totalSpentCents))
        : undefined,
  };
}

/** F2 · Lote 10: pendências do cliente (API) como frases acionáveis; itens zerados não aparecem. */
export function customerAttention(pending: Record<string, unknown> | null | undefined): string[] {
  if (!pending) return [];
  const n = (key: string) => (typeof pending[key] === "number" ? (pending[key] as number) : 0);
  return [
    n("overdueCharges") ? `${n("overdueCharges")} cobrança(s) vencida(s)` : null,
    n("serviceOrdersWithoutResponsible") ? `${n("serviceOrdersWithoutResponsible")} O.S. sem responsável` : null,
    n("salesAwaitingFulfillment") ? `${n("salesAwaitingFulfillment")} venda(s) aguardando entrega` : null,
    n("salesWithoutCharge") ? `${n("salesWithoutCharge")} venda(s) entregue(s) sem cobrança` : null,
  ].filter((item): item is string => Boolean(item));
}

/** F2 · Lote 10: telefone exibido com DDD e separadores (o cadastro guarda só dígitos). */
export function formatPhoneBr(value: string): string {
  const digits = value.replace(/\D/g, "");
  const local = digits.length >= 12 && digits.startsWith("55") ? digits.slice(2) : digits;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return value;
}

function getCustomerContact(customer: Customer) {
  const phone = formatPhoneBr(String(customer.phone ?? "").trim());
  const email = String(customer.email ?? "").trim();
  if (phone && email) return `${phone} · ${email}`;
  return phone || email || "Sem contato cadastrado";
}

function getCustomerActiveStatus(active: unknown) {
  if (active === true) {
    return { label: "Ativo", tone: "success" as const };
  }

  if (active === false) {
    return { label: "Inativo", tone: "neutral" as const };
  }

  return { label: "Status não informado", tone: "neutral" as const };
}

function isChargePending(charge: Charge) {
  return pendingChargeStatuses.includes(
    String(charge.status ?? "").toUpperCase()
  );
}

function isServiceOrderOpen(order: ServiceOrder) {
  return openServiceOrderStatuses.includes(
    String(order.status ?? "").toUpperCase()
  );
}

function isServiceOrderCompleted(order: ServiceOrder) {
  const status = String(order.status ?? "").toUpperCase();
  return status === "DONE" || status === "COMPLETED";
}

function isServiceOrderOverdue(order: ServiceOrder) {
  return order.operationalDecision?.isOverdue === true;
}

function getServiceOrderResponsibleName(
  order: ServiceOrder | undefined,
  people: Array<{ id: string; name: string }>
) {
  if (!order) return "Sem O.S. aberta";

  const embeddedName = String(order.assignedTo?.name ?? "").trim();
  if (embeddedName) return embeddedName;

  const assignedToPersonId = String(order.assignedToPersonId ?? "").trim();
  if (!assignedToPersonId) return "Sem responsável";

  return (
    people.find(person => person.id === assignedToPersonId)?.name ??
    "Responsável não identificado"
  );
}

function formatServiceOrderDelay(order: ServiceOrder | undefined) {
  if (!order) return "Sem O.S. aberta";

  const decision = order.operationalDecision;

  if (!decision) return "Prazo operacional indisponível";
  if (!decision.isOverdue) return "No prazo";

  const days = Number(decision.overdueDays ?? 0);

  if (!Number.isFinite(days) || days <= 0) {
    return "Em atraso";
  }

  return `${days} dia${days === 1 ? "" : "s"} de atraso`;
}

function buildCustomerProfiles(input: {
  customers: Customer[];
  appointments: Appointment[];
  serviceOrders: ServiceOrder[];
  charges: Charge[];
}) {
  const map = new Map<
    string,
    Omit<
      CustomerProfile,
      | "lastService"
      | "activeServiceOrder"
      | "nextAppointment"
      | "contact"
      | "pendingChargeId"
      | "hasOpenServiceOrder"
    >
  >();

  for (const customer of input.customers) {
    const customerId = String(customer.id ?? "");
    if (!customerId) continue;
    map.set(customerId, {
      customer,
      customerId,
      appointments: [],
      serviceOrders: [],
      charges: [],
      overdue: 0,
      pending: 0,
      pendingCents: 0,
      lastInteractionAt: toDate(customer.updatedAt ?? customer.createdAt),
    });
  }

  const updateInteraction = (
    current: { lastInteractionAt: Date | null },
    value: unknown
  ) => {
    const touchDate = toDate(value);
    if (
      touchDate &&
      (!current.lastInteractionAt || touchDate > current.lastInteractionAt)
    ) {
      current.lastInteractionAt = touchDate;
    }
  };

  for (const item of input.appointments) {
    const current = map.get(String(item.customerId ?? ""));
    if (!current) continue;
    current.appointments.push(item);
    updateInteraction(
      current,
      item.updatedAt ?? item.startsAt ?? item.createdAt
    );
  }

  for (const item of input.serviceOrders) {
    const current = map.get(String(item.customerId ?? ""));
    if (!current) continue;
    current.serviceOrders.push(item);
    updateInteraction(
      current,
      item.updatedAt ?? item.createdAt ?? item.scheduledFor
    );
  }

  for (const item of input.charges) {
    const current = map.get(String(item.customerId ?? ""));
    if (!current) continue;
    current.charges.push(item);
    const status = String(item.status ?? "").toUpperCase();
    const cents = chargeBalance(item);
    if (status === "OVERDUE") {
      current.overdue += 1;
      current.pendingCents += cents;
    }
    if (status === "PENDING") {
      current.pending += 1;
      current.pendingCents += cents;
    }
    updateInteraction(
      current,
      item.updatedAt ?? item.createdAt ?? item.dueDate
    );
  }

  return Array.from(map.values()).map(profile => {
    const appointments = [...profile.appointments].sort(
      (a, b) =>
        new Date(String(a.startsAt ?? a.createdAt ?? 0)).getTime() -
        new Date(String(b.startsAt ?? b.createdAt ?? 0)).getTime()
    );
    const serviceOrders = [...profile.serviceOrders].sort(
      (a, b) =>
        new Date(String(b.updatedAt ?? b.createdAt ?? 0)).getTime() -
        new Date(String(a.updatedAt ?? a.createdAt ?? 0)).getTime()
    );
    const charges = [...profile.charges].sort(
      (a, b) =>
        new Date(String(a.dueDate ?? a.createdAt ?? 0)).getTime() -
        new Date(String(b.dueDate ?? b.createdAt ?? 0)).getTime()
    );
    const activeServiceOrder =
      serviceOrders.find(isServiceOrderOverdue) ??
      serviceOrders.find(isServiceOrderOpen);
    const lastService = serviceOrders.find(isServiceOrderCompleted);
    const hasOpenServiceOrder = Boolean(activeServiceOrder);
    // Fato da agenda, não recomendação: o primeiro compromisso futuro ainda válido.
    const nextAppointment = upcomingAppointment(appointments);
    const pendingChargeId =
      String(charges.find(isChargePending)?.id ?? "").trim() || null;

    return {
      ...profile,
      appointments,
      serviceOrders,
      charges,
      hasOpenServiceOrder,
      lastService,
      activeServiceOrder,
      nextAppointment,
      contact: getCustomerContact(profile.customer),
      pendingChargeId,
    } satisfies CustomerProfile;
  });
}

export default function CustomersPage() {
  const { timezone } = useOrganizationLocale();
  const formatDateTime = (value: unknown, fallback = "Não informado") => formatOrganizationDate(value as Instant, timezone, fallback);

  const [, navigate] = useLocation();
  const routeSearch = useSearch();
  const isMobile = useIsMobile();
  const premiumSkin = isPremiumSkinEnabled();
  const desktopWorkspaceAnchorRef = useRef<HTMLDivElement | null>(null);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(() => Boolean(new URLSearchParams(routeSearch).get("customerId")));
  const pageAnchorRef = useRef<HTMLDivElement | null>(null);
  const openMobileCustomer = (id: string) => {
    setActiveCustomerId(id);
    setMobileDetailsOpen(true);
    pageAnchorRef.current?.scrollIntoView({ block: "start" });
  };
  const openDesktopCustomer = (id: string) => {
    setActiveCustomerId(id);
    desktopWorkspaceAnchorRef.current?.focus({ preventScroll: true });
    desktopWorkspaceAnchorRef.current?.scrollIntoView({ block: "start" });
  };
  const { isAuthenticated, role } = useAuth();
  const canCreateCustomer = Boolean(role && can(role, "customers:create"));
  const canEditCustomer = Boolean(role && can(role, "customers:update"));
  // F2 · Lote 10: duplicados para gestores e administradores; unificar só o administrador.
  const canReviewDuplicates = role === "ADMIN" || role === "MANAGER";
  const [duplicatesOpen, setDuplicatesOpen] = useState(false);
  // Lote G: clientes são Core; agendamentos, OS e cobranças do cliente são da Gestão de serviços.
  // Sem o módulo, o cadastro e a ficha do cliente continuam e essas seções ficam indisponíveis.
  const servicesAvailable = useModuleAvailable("gestao_servicos");
  const canCreateAppointment = Boolean(
    role && can(role, "appointments:create")
  ) && servicesAvailable;
  const canCreateOrder = Boolean(role && can(role, "orders:create")) && servicesAvailable;
  const canReadFinance = Boolean(role && can(role, "finance:read"));
  const canReadCharges = canReadFinance && servicesAvailable;
  const [searchTerm, setSearchTerm] = useOperationalMemoryState(
    "nexo.customers.search.v2",
    ""
  );
  const [activeFilter, setActiveFilter] =
    useOperationalMemoryState<CustomerFilter>(
      "nexo.customers.filter.v2",
      "all"
    );
  const [priorityFilter, setPriorityFilter] =
    useOperationalMemoryState<OfficialPriorityFilter>(
      "nexo.customers.priority.v1",
      "all"
    );
  const [riskFilter, setRiskFilter] =
    useOperationalMemoryState<OfficialRiskFilter>(
      "nexo.customers.risk.v1",
      "all"
    );
  const [activeCustomerId, setActiveCustomerId] = useOperationalMemoryState<
    string | null
  >("nexo.customers.active-id.v2", null);
  const [createOpen, setCreateOpen] = useState(false);
  useCreateFromRoute("customers:create", setCreateOpen);
  const createTriggerRef = useRef<HTMLButtonElement | null>(null);

  function openCreateCustomer(event: MouseEvent<HTMLButtonElement>) {
    createTriggerRef.current = event.currentTarget;
    setCreateOpen(true);
  }
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(
    null
  );
  const [pendingEditCustomerId, setPendingEditCustomerId] = useState<
    string | null
  >(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [createAppointmentOpen, setCreateAppointmentOpen] = useState(false);
  const [createServiceOrderOpen, setCreateServiceOrderOpen] = useState(false);
  const [showInlineCharges, setShowInlineCharges] = useState(false);
  const timelineAnchorRef = useRef<HTMLDivElement | null>(null);

  const debouncedSearch = useDebouncedValue(searchTerm);

  const customersQuery = trpc.customers.page.useQuery(
    { page: currentPage, focusId: currentPage === 1 && !searchTerm && activeFilter === "all" && priorityFilter === "all" && riskFilter === "all" ? new URLSearchParams(routeSearch).get("customerId") || undefined : undefined, limit: pageSize, search: debouncedSearch || undefined, active: activeFilter === "all" ? undefined : activeFilter, priority: priorityFilter === "all" ? undefined : priorityFilter, riskState: riskFilter === "all" ? undefined : riskFilter },
    { enabled: isAuthenticated, ...transientReadOptions }
  );
  const customersOperationalSummaryQuery =
    trpc.customers.operationalSummaryPage.useQuery({ customerIds: customersQuery.data?.items.map(customer => customer.id) ?? [] }, {
      enabled: isAuthenticated && Boolean(customersQuery.data),
      ...transientReadOptions,
    });
  // Clientes Premium V1: official portfolio counts for the whole organization (same list contract,
  // one row each — only meta.total is read) and the official at-risk list for the risk card.
  const portfolioTotalQuery = trpc.customers.page.useQuery({ page: 1, limit: 1 }, { enabled: isAuthenticated && premiumSkin, ...transientReadOptions });
  const portfolioActiveQuery = trpc.customers.page.useQuery({ page: 1, limit: 1, active: "active" }, { enabled: isAuthenticated && premiumSkin, ...transientReadOptions });
  const portfolioInactiveQuery = trpc.customers.page.useQuery({ page: 1, limit: 1, active: "inactive" }, { enabled: isAuthenticated && premiumSkin, ...transientReadOptions });
  const [premiumDetailOpen, setPremiumDetailOpen] = useState(false);
  const [riskWindowOpen, setRiskWindowOpen] = useState(false);
  const [detailFromPortfolio, setDetailFromPortfolio] = useState(false);
  const [chargeOpen, setChargeOpen] = useState(false);
  const portfolioSummaryQuery = trpc.customers.operationalSummary.useQuery(undefined, {
    enabled: isAuthenticated && premiumSkin && (riskWindowOpen || detailFromPortfolio),
    ...transientReadOptions,
  });
  const appointmentsQuery = trpc.appointments.page.useQuery(
    { page: 1, limit: 200 },
    { enabled: isAuthenticated && servicesAvailable, ...transientReadOptions }
  );
  const serviceOrdersQuery = trpc.serviceOrders.page.useQuery(
    { page: 1, limit: 100 },
    { enabled: isAuthenticated && servicesAvailable, ...transientReadOptions }
  );
  const chargesQuery = trpc.finance.charges.list.useQuery(
    { page: 1, limit: 500 },
    { enabled: isAuthenticated && canReadCharges, ...transientReadOptions }
  );
  const peopleQuery = trpc.people.assignees.useQuery(undefined, {
    enabled: isAuthenticated,
    ...transientReadOptions,
  });
  const trpcUtils = trpc.useUtils();
  const [isRefreshingWorkspace, setIsRefreshingWorkspace] = useState(false);

  const customers = useMemo(
    () => normalizeArrayPayload<Customer>(customersQuery.data?.items),
    [customersQuery.data]
  );
  const appointments = useMemo(
    () => normalizeArrayPayload<Appointment>(appointmentsQuery.data?.items),
    [appointmentsQuery.data]
  );
  const serviceOrders = useMemo(
    () => normalizeArrayPayload<ServiceOrder>(serviceOrdersQuery.data?.items),
    [serviceOrdersQuery.data]
  );
  const charges = useMemo(
    () => normalizeArrayPayload<Charge>(chargesQuery.data),
    [chargesQuery.data]
  );

  const profiles = useMemo(
    () =>
      buildCustomerProfiles({
        customers,
        appointments,
        serviceOrders,
        charges,
      }),
    [appointments, charges, customers, serviceOrders]
  );

  const customersOperationalSummary =
    customersOperationalSummaryQuery.data ?? null;

  const operationalSummaryByCustomerId = useMemo(
    () =>
      new Map(
        (customersOperationalSummary?.customers ?? []).map(summary => [
          summary.customerId,
          summary,
        ])
      ),
    [customersOperationalSummary]
  );

  const operationalProfiles = useMemo(
    () =>
      profiles.map(profile => ({
        ...profile,
        operationalSummary:
          operationalSummaryByCustomerId.get(profile.customerId) ?? null,
      })),
    [operationalSummaryByCustomerId, profiles]
  );

  const workspaceQuery = trpc.customers.workspace.useQuery(
    { id: activeCustomerId ?? "" },
    { enabled: isAuthenticated && Boolean(activeCustomerId), ...transientReadOptions }
  );
  const timelineQuery = trpc.timeline.listByCustomer.useQuery(
    { customerId: activeCustomerId ?? "", limit: 5 },
    { enabled: isAuthenticated && Boolean(activeCustomerId), ...transientReadOptions }
  );

  const workspace = useMemo(
    () => normalizeWorkspace(workspaceQuery.data),
    [workspaceQuery.data]
  );

  // Presentation-only transformation: the official decision attached to each
  // profile is never recalculated, ranked or changed by these controls.
  const filteredProfiles = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    return operationalProfiles.filter(profile => {
      if (activeFilter === "active" && profile.customer.active !== true)
        return false;
      if (activeFilter === "inactive" && profile.customer.active !== false)
        return false;
      if (
        priorityFilter !== "all" &&
        profile.operationalSummary?.priority !== priorityFilter
      )
        return false;
      if (
        riskFilter !== "all" &&
        profile.operationalSummary?.riskState !== riskFilter
      )
        return false;
      if (!query) return true;

      return [
        profile.customer.name,
        profile.customer.phone,
        profile.customer.email,
      ]
        .map(value => String(value ?? "").toLowerCase())
        .join(" ")
        .includes(query);
    });
  }, [
    activeFilter,
    operationalProfiles,
    priorityFilter,
    riskFilter,
    searchTerm,
  ]);

  const isLoading = (customersQuery.isLoading || customersQuery.isFetching) && customers.length === 0;
  const hasBlockingError =
    !customersQuery.isFetching && Boolean(customersQuery.error) && customers.length === 0;
  const auxiliaryDataSources = [
    { label: "cobranças", query: chargesQuery },
    { label: "ordens de serviço", query: serviceOrdersQuery },
    { label: "agendamentos", query: appointmentsQuery },
  ] as const;
  const unavailableAuxiliaryData = auxiliaryDataSources.filter(source =>
    Boolean(source.query.error)
  );
  const pendingAuxiliaryData = auxiliaryDataSources.filter(
    source => source.query.isLoading && !source.query.data
  );
  const hasIncompleteOperationalData =
    customers.length > 0 &&
    (unavailableAuxiliaryData.length > 0 || pendingAuxiliaryData.length > 0);
  const isChargesUnavailable = !canReadCharges || Boolean(chargesQuery.error) || (chargesQuery.data?.pagination.total ?? 0) > charges.length;
  const isServiceOrdersUnavailable = !servicesAvailable || Boolean(serviceOrdersQuery.error) || (serviceOrdersQuery.data?.meta.total ?? 0) > serviceOrders.length;
  const isAppointmentsUnavailable = !servicesAvailable || Boolean(appointmentsQuery.error) || (appointmentsQuery.data?.meta.total ?? 0) > appointments.length;
  const paginatedProfiles = filteredProfiles;

  const selectedProfile = filteredProfiles.find(
    profile => profile.customerId === activeCustomerId
  ) ?? null;

  const selectedCustomer = selectedProfile?.customer ?? null;

  const runAuthoritativeCustomerAction = (
    profile: (typeof operationalProfiles)[number]
  ) => {
    const summary = profile.operationalSummary;
    const target = summary?.recommendedActionTarget;

    switch (target) {
      case "FINANCES":
        if (!canReadFinance) {
          setActiveCustomerId(profile.customerId);
          return;
        }
        navigate(`/finances?customerId=${profile.customerId}`);
        return;
      case "SERVICE_ORDERS":
        navigate(`/service-orders?customerId=${profile.customerId}`);
        return;
      case "APPOINTMENTS":
        navigate(`/appointments?customerId=${profile.customerId}`);
        return;
      case "WHATSAPP":
        openCustomerWhatsApp(profile.customer, profile.pendingChargeId);
        return;
      default:
        setActiveCustomerId(profile.customerId);
    }
  };

  const getAuthoritativeCustomerActionLabel = (
    profile: (typeof operationalProfiles)[number]
  ) =>
    profile.operationalSummary?.recommendedActionTarget === "FINANCES" &&
    !canReadFinance
      ? "Abrir cliente"
      : (profile.operationalSummary?.recommendedActionLabel ?? "Abrir cliente");
  const people = useMemo(
    () =>
      normalizeArrayPayload<any>(peopleQuery.data).map(person => ({
        id: String(person.id ?? ""),
        name: String(person.name ?? "Colaborador"),
      })),
    [peopleQuery.data]
  );

  const workspaceCharges = (workspace.charges ?? selectedProfile?.charges ?? [])
    .slice()
    .sort(
      (a, b) =>
        new Date(String(a.dueDate ?? a.createdAt ?? 0)).getTime() -
        new Date(String(b.dueDate ?? b.createdAt ?? 0)).getTime()
    );
  const workspaceServiceOrders =
    workspace.serviceOrders ?? selectedProfile?.serviceOrders ?? [];
  const workspaceAppointments =
    workspace.appointments ?? selectedProfile?.appointments ?? [];
  // O detalhe não traz os pagamentos; o saldo vem da carteira já carregada.
  const knownBalances = new Map(
    charges.flatMap(charge => typeof charge.balanceCents === "number" ? [[String(charge.id), charge.balanceCents] as const] : [])
  );
  const workspacePendingCents = workspaceCharges.reduce((total, charge) => {
    if (!isChargePending(charge)) return total;
    return total + chargeBalance(charge, knownBalances);
  }, 0);
  const workspaceTotalSpentCents = workspace.totalSpentCents;
  const workspaceOverdueCharges = workspaceCharges.filter(
    charge => String(charge.status ?? "").toUpperCase() === "OVERDUE"
  );
  const workspaceLastPayment = workspaceCharges
    .filter(charge =>
      ["PAID", "SETTLED"].includes(String(charge.status ?? "").toUpperCase())
    )
    .sort(
      (a, b) =>
        new Date(
          String(b.paidAt ?? b.updatedAt ?? b.createdAt ?? 0)
        ).getTime() -
        new Date(String(a.paidAt ?? a.updatedAt ?? a.createdAt ?? 0)).getTime()
    )[0];
  const workspaceNextAppointment = upcomingAppointment(workspaceAppointments);
  const workspaceOpenServiceOrder = workspaceServiceOrders
    .filter(isServiceOrderOpen)
    .sort(
      (a, b) =>
        new Date(String(b.updatedAt ?? b.createdAt ?? 0)).getTime() -
        new Date(String(a.updatedAt ?? a.createdAt ?? 0)).getTime()
    )[0];
  const workspaceLastCompletedServiceOrder = workspaceServiceOrders
    .filter(isServiceOrderCompleted)
    .sort(
      (a, b) =>
        new Date(String(b.updatedAt ?? b.createdAt ?? 0)).getTime() -
        new Date(String(a.updatedAt ?? a.createdAt ?? 0)).getTime()
    )[0];

  const workspacePendingCharges = workspaceCharges.filter(isChargePending);
  const workspaceOpenServiceOrders =
    workspaceServiceOrders.filter(isServiceOrderOpen);
  const selectedCustomerName = String(selectedCustomer?.name ?? "Cliente");
  const customerOfficialTimelineEvents = normalizeArrayPayload<
    Record<string, any>
  >(timelineQuery.data)
    .slice(0, 5)
    .map((event, index) => ({
      id: String(event.id ?? `event-${index}`),
      type: humanizeCustomerTimelineEvent(event).type,
      occurredAt: formatDateTime(event.occurredAt ?? event.createdAt),
      entity: String(
        (typeof event.entity === "object" ? event.entity?.type : event.entity) ?? event.entityType ?? event.target ?? selectedCustomerName
      ),
      actor: String(
        (typeof event.actor === "object" ? event.actor?.name : event.actor) ?? event.author ?? event.createdBy ?? "Ator não informado"
      ),
      summary: humanizeCustomerTimelineEvent(event).summary,
    }));

  const selectedOperationalSummary =
    selectedProfile?.operationalSummary ?? null;

  const selectedRecommendedActionLabel =
    selectedOperationalSummary?.recommendedActionLabel ??
    "Ação recomendada indisponível";

  const selectedInterventionReason =
    selectedOperationalSummary?.interventionReason ??
    selectedOperationalSummary?.riskSignal ??
    "Justificativa operacional indisponível";

  const runSelectedRecommendedAction = () => {
    if (!selectedProfile || !selectedOperationalSummary) return;
    runAuthoritativeCustomerAction(selectedProfile);
  };

  async function refreshCustomerWorkspace(
    customerId: string,
    options?: { includeTimeline?: boolean }
  ) {
    if (!customerId) return;
    setIsRefreshingWorkspace(true);
    try {
      const includeTimeline = options?.includeTimeline ?? false;
      const operations: Promise<unknown>[] = [
        trpcUtils.customers.list.invalidate(),
      trpcUtils.customers.page.invalidate(),
        trpcUtils.customers.operationalSummary.invalidate(),
        trpcUtils.customers.operationalSummaryPage.invalidate(),
        trpcUtils.customers.workspace.invalidate({ id: customerId }),
        trpcUtils.appointments.list.invalidate(),
      trpcUtils.appointments.page.invalidate(),
        trpcUtils.serviceOrders.list.invalidate(),
      trpcUtils.serviceOrders.page.invalidate(),
        trpcUtils.finance.charges.list.invalidate(),
      ];
      if (includeTimeline) {
        operations.push(
          trpcUtils.customers.workspace.refetch({ id: customerId })
        );
      }
      await Promise.all(operations);
    } finally {
      setIsRefreshingWorkspace(false);
    }
  }

  async function propagateCustomerOperationalChange(
    customerId: string,
    eventType: CustomerOperationalEventType,
    options?: { includeTimeline?: boolean }
  ) {
    if (!customerId) return;
    setIsRefreshingWorkspace(true);
    try {
      const includeTimeline = options?.includeTimeline ?? false;
      const dashboardUtils = (trpcUtils as any).dashboard;
      const whatsappUtils = (trpcUtils as any).whatsapp;
      const peopleUtils = (trpcUtils as any).people;
      const timelineUtils = (trpcUtils as any).timeline;
      const operations: Promise<unknown>[] = [];
      const safePush = (candidate: unknown) => {
        if (
          candidate &&
          typeof (candidate as Promise<unknown>).then === "function"
        ) {
          operations.push(candidate as Promise<unknown>);
        }
      };

      safePush(trpcUtils.customers.list.invalidate());
      safePush(trpcUtils.customers.page.invalidate());
      safePush(trpcUtils.customers.operationalSummary.invalidate());
      safePush(trpcUtils.customers.operationalSummaryPage.invalidate());
      safePush(trpcUtils.customers.workspace.invalidate({ id: customerId }));

      switch (eventType) {
        case "CUSTOMER_APPOINTMENT_CREATED":
          safePush(trpcUtils.appointments.list.invalidate());
      safePush(trpcUtils.appointments.page.invalidate());
          safePush(dashboardUtils?.kpis?.invalidate?.());
          safePush(dashboardUtils?.alerts?.invalidate?.());
          safePush(timelineUtils?.listByCustomer?.invalidate?.({ customerId }));
          safePush(timelineUtils?.listByOrg?.invalidate?.());
          break;
        case "CUSTOMER_SERVICE_ORDER_CREATED":
          safePush(trpcUtils.serviceOrders.list.invalidate());
      safePush(trpcUtils.serviceOrders.page.invalidate());
          safePush(trpcUtils.appointments.list.invalidate());
      safePush(trpcUtils.appointments.page.invalidate());
          safePush(dashboardUtils?.kpis?.invalidate?.());
          safePush(dashboardUtils?.alerts?.invalidate?.());
          safePush(timelineUtils?.listByCustomer?.invalidate?.({ customerId }));
          safePush(timelineUtils?.listByOrg?.invalidate?.());
          safePush(peopleUtils?.stats?.invalidate?.());
          safePush(peopleUtils?.workload?.invalidate?.());
          break;
        case "CUSTOMER_WHATSAPP_MESSAGE_SENT":
          safePush(whatsappUtils?.conversations?.invalidate?.());
          safePush(whatsappUtils?.messages?.invalidate?.());
          safePush(whatsappUtils?.context?.invalidate?.({ customerId }));
          safePush(timelineUtils?.listByCustomer?.invalidate?.({ customerId }));
          safePush(timelineUtils?.listByOrg?.invalidate?.());
          safePush(dashboardUtils?.alerts?.invalidate?.());
          break;
        case "CUSTOMER_CHARGE_CONTEXT_UPDATED":
          safePush(trpcUtils.finance.charges.list.invalidate());
          break;
      }

      if (includeTimeline) {
        safePush(trpcUtils.customers.workspace.refetch({ id: customerId }));
      }
      await Promise.all(operations);
    } finally {
      setIsRefreshingWorkspace(false);
    }
  }

  function openCustomerWhatsApp(customer: Customer, chargeId?: string | null) {
    const customerId = String(customer?.id ?? "");
    if (!customerId) {
      return toast.error("Cliente sem identificador para abrir WhatsApp.");
    }
    if (!String(customer?.phone ?? "").trim()) {
      return toast.error("Cliente sem telefone/WhatsApp cadastrado.");
    }
    navigate(
      `/whatsapp?customerId=${customerId}${chargeId ? `&chargeId=${chargeId}` : ""}`
    );
  }

  useEffect(() => {
    setCurrentPage(1);
  }, [activeFilter, searchTerm, priorityFilter, riskFilter]);

  useEffect(() => { setCurrentPage(1); }, [routeSearch]);

  useEffect(() => {
    if (!customersQuery.data) return;
    if (customersQuery.data.meta.page !== currentPage) { setCurrentPage(customersQuery.data.meta.page); return; }
    const totalPages = Math.max(
      1,
      Math.ceil((customersQuery.data?.meta.total ?? 0) / pageSize)
    );
    if (currentPage > totalPages) {
      setCurrentPage(1);
    }
  }, [currentPage, customersQuery.data?.meta.total]);

  usePageDiagnostics({
    page: "customers",
    isLoading,
    hasError: hasBlockingError,
    isEmpty: !isLoading && !hasBlockingError && customers.length === 0,
    dataCount: customers.length,
  });

  useEffect(() => {
    const queryCustomerId = new URLSearchParams(routeSearch).get("customerId");
    if (queryCustomerId) {
      setActiveCustomerId(queryCustomerId);
      setMobileDetailsOpen(true);
      if (premiumSkin) setPremiumDetailOpen(true);
    }
  }, [routeSearch, setActiveCustomerId]);

  useEffect(() => {
    if (!activeCustomerId && filteredProfiles.length > 0) {
      setActiveCustomerId(filteredProfiles[0].customerId);
    }
  }, [activeCustomerId, filteredProfiles, setActiveCustomerId]);

  const customersOperationalStatus =
    customersOperationalSummary?.portfolio.operationalStatus ?? null;

  const portfolioOperationalStatusBadge = customersOperationalStatus ? (
    <AppOperationalStatusBadge status={customersOperationalStatus} />
  ) : (
    <AppStatusBadge
      label={
        customersOperationalSummaryQuery.isLoading
          ? "Estado operacional carregando"
          : "Estado operacional indisponível"
      }
      tone="warning"
    />
  );

  // Registration counts describe the loaded page, not the entire portfolio.
  const registrationCountsReady = customersQuery.isSuccess && !customersQuery.isFetching && !customersQuery.error;
  const portfolioRiskReady = registrationCountsReady && customersOperationalSummaryQuery.isSuccess && !customersOperationalSummaryQuery.isFetching && !customersOperationalSummaryQuery.error && customersOperationalSummary !== null;
  const portfolioMetrics = [
    { label: "Clientes encontrados", value: registrationCountsReady ? String(customersQuery.data?.meta.total ?? 0) : "—", context: "Total do resultado filtrado", Icon: Users },
    { label: "Ativos", value: registrationCountsReady ? String(customers.filter(customer => customer.active === true).length) : "—", context: "Nesta página", Icon: UserCheck },
    { label: "Inativos", value: registrationCountsReady ? String(customers.filter(customer => customer.active === false).length) : "—", context: "Nesta página", Icon: UserMinus },
    { label: "Em risco", value: portfolioRiskReady && customersOperationalSummary ? String(customersOperationalSummary.portfolio.riskCustomers + customersOperationalSummary.portfolio.criticalCustomers) : "—", context: "Resumo da carteira de clientes", Icon: PortfolioRiskIcon },
  ];

  const renderAuthoritativeCustomerStatus = (
    profile: (typeof operationalProfiles)[number],
    compact = false
  ) => {
    const summary = profile.operationalSummary;

    if (!summary) {
      return (
        <AppStatusBadge
          label={
            customersOperationalSummaryQuery.isLoading
              ? "Estado carregando"
              : "Estado indisponível"
          }
          tone="warning"
        />
      );
    }

    return (
      <AppOperationalStatusBadge
        status={summary.operationalStatus}
        label={compact ? undefined : summary.riskSignal}
      />
    );
  };

  const renderAuthoritativeCustomerPriority = (
    profile: (typeof operationalProfiles)[number]
  ) => {
    const priority = profile.operationalSummary?.priority;
    return priority ? <AppPriorityBadge priority={priority} /> : null;
  };

  const renderCustomerSecondaryActions = (
    profile: (typeof operationalProfiles)[number]
  ) => (
    <AppRowActionsDropdown
      triggerLabel="Mais ações"
      contentClassName="min-w-[220px]"
      items={[
        {
          label: "Abrir cliente",
          tone: "primary",
          onSelect: () => openMobileCustomer(profile.customerId),
        },
        {
          label: "Agendar",
          disabled: !canCreateAppointment,
          onSelect: () =>
            navigate(
              `/appointments?customerId=${profile.customerId}`
            ),
        },
        {
          label: "Nova O.S.",
          disabled: !canCreateOrder,
          onSelect: () =>
            navigate(
              `/service-orders?customerId=${profile.customerId}`
            ),
        },
        {
          label: "Cobrar",
          disabled: !canReadFinance,
          onSelect: () =>
            navigate(
              `/finances?customerId=${profile.customerId}`
            ),
        },
        {
          label: "WhatsApp",
          onSelect: () =>
            openCustomerWhatsApp(
              profile.customer,
              profile.pendingChargeId
            ),
        },
        {
          type: "separator",
          label: "Cadastro",
        },
        {
          label:
            pendingEditCustomerId === profile.customerId
              ? "Editando..."
              : "Editar dados",
          onSelect: () => {
            setActiveCustomerId(profile.customerId);
            setPendingEditCustomerId(
              profile.customerId
            );
            setEditingCustomerId(profile.customerId);
          },
          disabled:
            !canEditCustomer ||
            pendingEditCustomerId ===
              profile.customerId,
        },
      ]}
    />
  );

  const canChargeCustomer = Boolean(role && can(role, "finance:update")) && servicesAvailable;
  // Forms opened for a customer that is not on the current page (e.g. from the risk list) still get it preselected.
  const modalCustomers = customers.map(customer => ({ id: String(customer.id ?? ""), name: String(customer.name ?? "Cliente") }));
  if (activeCustomerId && !modalCustomers.some(customer => customer.id === activeCustomerId) && workspace.customer?.name) {
    modalCustomers.push({ id: activeCustomerId, name: String(workspace.customer.name) });
  }
  // Portfolio indicators use their own customers.page keys and the org-wide summary.
  const refreshPortfolioReads = () =>
    Promise.all([
      trpcUtils.customers.page.invalidate(),
      trpcUtils.customers.operationalSummary.invalidate(),
      trpcUtils.customers.operationalSummaryPage.invalidate(),
    ]);
  const sharedModals = (
    <>
      {canReviewDuplicates ? (
        <CustomerDuplicatesDialog
          open={duplicatesOpen}
          onOpenChange={setDuplicatesOpen}
          canMerge={role === "ADMIN"}
          onOpenCustomer={id => { setDuplicatesOpen(false); (isMobile ? openMobileCustomer : openDesktopCustomer)(id); }}
        />
      ) : null}
      <CreateCustomerModal
        open={createOpen && canCreateCustomer}
        onOpenChange={setCreateOpen}
        returnFocusRef={createTriggerRef}
        returnFocusFallback='[data-create-focus="customer"]'
        onCreated={async created => {
          setCreateOpen(false);
          await customersQuery.refetch();
          await refreshPortfolioReads();
          if (servicesAvailable) {
            await appointmentsQuery.refetch();
            await serviceOrdersQuery.refetch();
          }
          if (canReadCharges) await chargesQuery.refetch();
          if (created?.id) {
            setActiveCustomerId(created.id);
            setMobileDetailsOpen(true);
            if (premiumSkin) setPremiumDetailOpen(true);
            await refreshCustomerWorkspace(String(created.id));
          }
        }}
      />

      <EditCustomerModal
        open={Boolean(editingCustomerId) && canEditCustomer}
        customerId={editingCustomerId}
        onClose={() => {
          setEditingCustomerId(null);
          setPendingEditCustomerId(null);
        }}
        onSaved={async saved => {
          setEditingCustomerId(null);
          setPendingEditCustomerId(null);
          await customersQuery.refetch();
          // An edit can change the active status: refresh the portfolio counts and risk summaries too.
          await refreshPortfolioReads();
          if (saved?.id) setActiveCustomerId(String(saved.id));
        }}
      />
      <CreateAppointmentModal
        isOpen={createAppointmentOpen && canCreateAppointment}
        onClose={() => setCreateAppointmentOpen(false)}
        onSuccess={async () => {
          setCreateAppointmentOpen(false);
          if (!activeCustomerId) return;
          await propagateCustomerOperationalChange(
            activeCustomerId,
            "CUSTOMER_APPOINTMENT_CREATED",
            {
              includeTimeline: true,
            }
          );
          toast.success("Agendamento criado.");
        }}
        customers={modalCustomers}
        initialCustomerId={activeCustomerId}
      />
      <CreateServiceOrderModal
        isOpen={createServiceOrderOpen && canCreateOrder}
        onClose={() => setCreateServiceOrderOpen(false)}
        onSuccess={async () => {
          setCreateServiceOrderOpen(false);
          if (!activeCustomerId) return;
          await propagateCustomerOperationalChange(
            activeCustomerId,
            "CUSTOMER_SERVICE_ORDER_CREATED",
            {
              includeTimeline: true,
            }
          );
          toast.success("O.S. criada.");
        }}
        customers={modalCustomers}
        people={people}
        initialCustomerId={activeCustomerId}
      />
      <CreateChargeModal
        isOpen={chargeOpen && canChargeCustomer}
        onClose={() => setChargeOpen(false)}
        initialCustomerId={activeCustomerId}
        onSuccess={async () => {
          setChargeOpen(false);
          if (!activeCustomerId) return;
          await propagateCustomerOperationalChange(activeCustomerId, "CUSTOMER_CHARGE_CONTEXT_UPDATED", { includeTimeline: true });
        }}
      />
    </>
  );

  // ─── Clientes Premium V1 ──────────────────────────────────────────────────────────────
  // Relationship center in the Dashboard V5 language. Same data, filters, pagination, official
  // decision and modules' forms as the legacy layout; only the presentation changes.
  if (premiumSkin) {
    const hasFilters = Boolean(searchTerm) || activeFilter !== "all" || priorityFilter !== "all" || riskFilter !== "all";
    const clearFilters = () => { setSearchTerm(""); setActiveFilter("all"); setPriorityFilter("all"); setRiskFilter("all"); setCurrentPage(1); };
    const totalOf = (query: { isSuccess: boolean; isFetching: boolean; error: unknown; data?: { meta: { total: number } } }) =>
      query.isSuccess && !query.error && query.data ? query.data.meta.total.toLocaleString("pt-BR") : query.error ? "Indisponível" : "…";
    const portfolioRiskValue = customersOperationalSummary
      ? String(customersOperationalSummary.portfolio.riskCustomers + customersOperationalSummary.portfolio.criticalCustomers)
      : customersOperationalSummaryQuery.error ? "Indisponível" : "…";
    const indicators: PortfolioIndicator[] = [
      { key: "registered", label: "Clientes cadastrados", value: totalOf(portfolioTotalQuery) },
      { key: "active", label: "Clientes ativos", value: totalOf(portfolioActiveQuery) },
      { key: "inactive", label: "Clientes inativos", value: totalOf(portfolioInactiveQuery) },
      { key: "risk", label: "Clientes em risco", value: portfolioRiskValue, note: "risco ou crítico" },
    ];
    const statusBadges = (profile: (typeof operationalProfiles)[number]) => (
      <>
        {renderAuthoritativeCustomerStatus(profile, true)}
        <AppStatusBadge {...getCustomerActiveStatus(profile.customer.active)} />
        {renderAuthoritativeCustomerPriority(profile)}
      </>
    );
    const rows: CustomerRow[] = paginatedProfiles.map(profile => ({
      id: profile.customerId,
      name: String(profile.customer.name ?? "Sem nome"),
      contact: profile.contact,
      statusBadges: statusBadges(profile),
      signal: profile.operationalSummary?.riskSignal ?? "Sinal operacional indisponível",
      nextAction: getAuthoritativeCustomerActionLabel(profile),
      nextAppointment: profile.nextAppointment ? formatDateTime(profile.nextAppointment.startsAt) : isAppointmentsUnavailable ? "Agenda indisponível" : "Sem agenda futura",
      lastService: profile.lastService ? formatDateTime(profile.lastService.updatedAt ?? profile.lastService.createdAt) : isServiceOrdersUnavailable ? "O.S. indisponíveis" : "Sem serviço concluído",
      finance: isChargesUnavailable ? "Consulte o financeiro" : formatCurrency(profile.pendingCents),
    }));
    const resultTotal = customersQuery.data?.meta.total ?? 0;
    const resultLabel = registrationCountsReady
      ? `${resultTotal.toLocaleString("pt-BR")} ${resultTotal === 1 ? "cliente" : "clientes"} ${hasFilters ? "no resultado filtrado" : "na carteira"}`
      : "";
    const portfolioItems = portfolioSummaryQuery.data?.customers ?? [];
    const portfolioItem = portfolioItems.find(item => item.customerId === activeCustomerId) ?? null;
    const detailSummary = selectedOperationalSummary ?? portfolioItem;
    const workspaceCustomer = workspace.customer ?? {};
    const detailCustomer: Customer = selectedCustomer ?? (Object.keys(workspaceCustomer).length ? workspaceCustomer : { id: activeCustomerId, name: portfolioItem?.customerName ?? "Cliente", active: portfolioItem?.active });
    const detailName = String(detailCustomer.name ?? portfolioItem?.customerName ?? "Cliente");
    const pendingChargeId = String(workspaceCharges.find(isChargePending)?.id ?? "") || null;
    const runDetailAction = () => {
      if (selectedProfile) return runSelectedRecommendedAction();
      if (!detailSummary || !activeCustomerId) return;
      // Customer opened from the portfolio risk list (not on this page): same official action, same handler.
      runAuthoritativeCustomerAction({ customer: detailCustomer, customerId: activeCustomerId, pendingChargeId, operationalSummary: detailSummary } as unknown as (typeof operationalProfiles)[number]);
    };
    const detail: CustomerDetail | null = activeCustomerId ? {
      id: activeCustomerId,
      name: detailName,
      contact: getCustomerContact(detailCustomer),
      statusBadges: (
        <>
          {detailSummary ? <AppOperationalStatusBadge status={detailSummary.operationalStatus} /> : <AppStatusBadge label="Estado indisponível" tone="warning" />}
          <AppStatusBadge {...getCustomerActiveStatus(detailCustomer.active)} />
          {detailSummary ? <AppPriorityBadge priority={detailSummary.priority} /> : null}
        </>
      ),
      loading: workspaceQuery.isLoading && !workspaceQuery.data,
      error: Boolean(workspaceQuery.error),
      onRetry: () => void workspaceQuery.refetch(),
      refreshing: isRefreshingWorkspace,
      mergedInto: detailCustomer.mergedIntoId ? { onOpen: () => openDesktopCustomer(String(detailCustomer.mergedIntoId)) } : null,
      decision: {
        available: Boolean(detailSummary),
        badges: detailSummary ? (
          <>
            <AppOperationalStatusBadge status={detailSummary.operationalStatus} />
            <AppPriorityBadge priority={detailSummary.priority} />
          </>
        ) : <AppStatusBadge label="Decisão operacional indisponível" tone="warning" />,
        actionLabel: detailSummary?.recommendedActionLabel ?? "Ação recomendada indisponível",
        reason: detailSummary?.interventionReason ?? detailSummary?.riskSignal ?? "Justificativa operacional indisponível",
        signal: detailSummary?.riskSignal ?? "Sinal operacional indisponível",
        risk: detailSummary ? `${presentationLabel(detailSummary.riskState)} · nota ${detailSummary.riskScore}` : "indisponível",
        evaluatedAt: detailSummary ? `Avaliado em ${formatDateTime(detailSummary.evaluatedAt)}.` : "O resumo deste cliente não está disponível agora.",
        canRun: Boolean(detailSummary?.recommendedActionLabel),
        onRun: runDetailAction,
      },
      services: {
        unavailable: isServiceOrdersUnavailable,
        openCount: String(workspaceOpenServiceOrders.length),
        total: String(workspaceServiceOrders.length),
        lastService: workspaceLastCompletedServiceOrder ? formatDateTime(workspaceLastCompletedServiceOrder.updatedAt ?? workspaceLastCompletedServiceOrder.createdAt) : "Sem serviço concluído",
        lastServiceTitle: workspaceLastCompletedServiceOrder ? String(workspaceLastCompletedServiceOrder.title ?? "O.S. concluída") : "Nenhuma O.S. concluída",
        nextAppointment: isAppointmentsUnavailable ? "Agenda indisponível" : formatDateTime(workspaceNextAppointment?.startsAt ?? workspaceNextAppointment?.scheduledAt, "Sem agenda futura"),
        openOrders: workspaceOpenServiceOrders.slice(0, 5).map((order, index) => ({
          id: String(order.id ?? `order-${index}`),
          title: String(order.title ?? "Ordem de serviço"),
          status: presentationStatusLabel(order.status, "Em andamento"),
          responsible: getServiceOrderResponsibleName(order, people),
          delay: formatServiceOrderDelay(order),
        })),
        appointments: workspaceAppointments.slice(0, 5).map((item, index) => ({
          id: String(item.id ?? `appointment-${index}`),
          when: formatDateTime(item.startsAt ?? item.scheduledAt),
          status: presentationStatusLabel(item.status, "Agendado"),
        })),
        // F2 · Lote 10: vendas e pendências vindas da API no mesmo detalhe (sem consulta paralela).
        sales: (workspace.salesOrders ?? []).slice(0, 5).map((order: any) => ({
          id: String(order.id),
          when: formatDateTime(order.createdAt),
          status: order.status === "FULFILLED" ? (order.chargeStatus ? `Entregue · cobrança ${presentationStatusLabel(order.chargeStatus, "registrada").toLowerCase()}` : order.channel === "POS" ? "Entregue · recebida no caixa" : "Entregue · sem cobrança") : order.status === "CANCELED" ? "Cancelado" : "Aguardando entrega",
          total: typeof order.totalCents === "number" ? formatCurrency(order.totalCents) : "—",
        })),
        attention: customerAttention(workspace.pending),
      },
      finance: {
        unavailable: isChargesUnavailable,
        totalSpent: isChargesUnavailable || workspaceTotalSpentCents === undefined ? "Financeiro indisponível" : formatCurrency(workspaceTotalSpentCents),
        pending: isChargesUnavailable ? "Financeiro indisponível" : formatCurrency(workspacePendingCents),
        overdue: isChargesUnavailable ? "Indisponível" : String(workspaceOverdueCharges.length),
        lastPayment: isChargesUnavailable ? "Indisponível" : workspaceLastPayment ? formatDateTime(workspaceLastPayment.paidAt ?? workspaceLastPayment.updatedAt) : "Sem pagamento registrado",
        charges: isChargesUnavailable ? [] : workspacePendingCharges.slice(0, 5).map((charge, index) => ({
          id: String(charge.id ?? `charge-${index}`),
          amount: formatCurrency(chargeBalance(charge, knownBalances)),
          status: presentationStatusLabel(charge.status, "Aguardando ação"),
          due: formatDateTime(charge.dueDate, "Não informado"),
        })),
      },
      history: {
        loading: timelineQuery.isLoading,
        error: Boolean(timelineQuery.error),
        onRetry: () => void timelineQuery.refetch(),
        events: customerOfficialTimelineEvents,
      },
    } : null;
    const ops: CustomerOperations = {
      canEdit: canEditCustomer,
      onEdit: () => { if (!activeCustomerId) return; setPendingEditCustomerId(activeCustomerId); setEditingCustomerId(activeCustomerId); },
      canSchedule: canCreateAppointment,
      onSchedule: () => setCreateAppointmentOpen(true),
      canCreateOrder: canCreateOrder,
      onCreateOrder: () => setCreateServiceOrderOpen(true),
      canCharge: canChargeCustomer,
      onCharge: () => setChargeOpen(true),
      canWhatsApp: canVisitMobileRoute(role ?? null, "/whatsapp"),
      onWhatsApp: () => openCustomerWhatsApp(detailCustomer, pendingChargeId),
      canReadFinance,
      onOpenModule: path => { setPremiumDetailOpen(false); navigate(path); },
    };
    const openPremiumCustomer = (id: string, fromPortfolio = false) => {
      setActiveCustomerId(id);
      setDetailFromPortfolio(fromPortfolio);
      setPremiumDetailOpen(true);
    };
    const riskCustomers = portfolioItems
      .filter(item => item.operationalStatus === "RISCO" || item.operationalStatus === "CRÍTICO")
      .map(item => ({
        id: item.customerId,
        name: item.customerName,
        badges: <><AppOperationalStatusBadge status={item.operationalStatus} /><AppPriorityBadge priority={item.priority} /></>,
        signal: item.riskSignal,
        action: item.recommendedActionLabel ?? item.riskSignal,
      }));
    const walletAnchorId = "customers-wallet";

    return (
      <AppPageShell className="customers-page nexo-dash min-w-0 gap-3 sm:gap-4" data-customers="premium">
        <CustomersPremiumHero
          total={portfolioTotalQuery.isSuccess ? totalOf(portfolioTotalQuery) : null}
          canCreate={canCreateCustomer}
          onCreate={trigger => { createTriggerRef.current = trigger; setCreateOpen(true); }}
        />
        <PortfolioIndicators
          indicators={indicators}
          onOpen={key => {
            if (key === "risk") return setRiskWindowOpen(true);
            setSearchTerm(""); setPriorityFilter("all"); setRiskFilter("all");
            setActiveFilter(key === "active" ? "active" : key === "inactive" ? "inactive" : "all");
            setCurrentPage(1);
            document.getElementById(walletAnchorId)?.scrollIntoView({ block: "start", behavior: "smooth" });
          }}
        />
        {canReviewDuplicates ? <CustomerDuplicatesTrigger onClick={() => setDuplicatesOpen(true)} /> : null}
        <div id={walletAnchorId} className="scroll-mt-20">
          <CustomerWallet
            rows={rows}
            search={searchTerm}
            onSearch={setSearchTerm}
            activeFilter={activeFilter}
            onActiveFilter={value => setActiveFilter(value)}
            priorityFilter={priorityFilter}
            onPriorityFilter={value => setPriorityFilter(value as OfficialPriorityFilter)}
            riskFilter={riskFilter}
            onRiskFilter={value => setRiskFilter(value as OfficialRiskFilter)}
            onClear={clearFilters}
            hasFilters={hasFilters}
            resultLabel={resultLabel}
            loading={isLoading}
            error={hasBlockingError ? customersQuery.error?.message ?? "Não foi possível carregar os clientes." : null}
            onRetry={() => void customersQuery.refetch()}
            emptyAll={customers.length === 0 && !hasFilters}
            canCreate={canCreateCustomer}
            onOpen={id => openPremiumCustomer(id)}
            currentPage={currentPage}
            totalItems={resultTotal}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            notices={unavailableAuxiliaryData.length > 0 ? (
              <p role="status" className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                Leitura operacional parcial: {unavailableAuxiliaryData.map(source => source.label).join(", ")} não puderam ser consultados. Situação operacional e risco seguem o resumo do cliente.{" "}
                <button type="button" className="font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline" onClick={() => void Promise.all(unavailableAuxiliaryData.map(source => source.query.refetch()))}>Tentar novamente</button>
              </p>
            ) : null}
          />
        </div>
        <CustomerDetailWindow detail={detail} open={premiumDetailOpen && Boolean(detail)} onClose={() => { setPremiumDetailOpen(false); setDetailFromPortfolio(false); }} ops={ops} />
        <RiskCustomersWindow
          open={riskWindowOpen}
          onClose={() => setRiskWindowOpen(false)}
          loading={portfolioSummaryQuery.isLoading}
          error={Boolean(portfolioSummaryQuery.error)}
          onRetry={() => void portfolioSummaryQuery.refetch()}
          customers={riskCustomers}
          onOpenCustomer={id => { setRiskWindowOpen(false); openPremiumCustomer(id, true); }}
        />
        {sharedModals}
      </AppPageShell>
    );
  }

  return (
    <AppPageShell className="customers-page mobile-module-page min-w-0 gap-3">
      <div ref={pageAnchorRef} className="md:hidden">
        {mobileDetailsOpen ? <Button variant="ghost" className="min-h-11 px-0" onClick={() => {
          setMobileDetailsOpen(false);
          pageAnchorRef.current?.scrollIntoView({ block: "start" });
        }}><ArrowLeft className="h-4 w-4" />Voltar aos clientes</Button> : <MobileModuleHeader
          title="Clientes" description="Relacionamentos e próximos atendimentos."
          context={customersQuery.isSuccess ? `${customersQuery.data?.meta.total ?? 0} ${(customersQuery.data?.meta.total ?? 0) === 1 ? "cliente encontrado" : "clientes encontrados"}` : undefined}
          primaryAction={canCreateCustomer ? <Button className="min-h-11" data-create-focus="customer" onClick={openCreateCustomer}>Novo cliente</Button> : undefined}
        />}
      </div>
      <div className="hidden md:block">
      <AppOperationalHeader
        title={premiumSkin ? "Clientes" : "Centro Operacional do Cliente"}
        description="Consulte a carteira, o risco operacional e a próxima ação de cada cliente."
        density="compact"
        primaryAction={
          <Button
            disabled={!canCreateCustomer}
            data-create-focus="customer" onClick={openCreateCustomer}
          >
            Novo cliente
          </Button>
        }
        contextChips={
          <>
            {portfolioOperationalStatusBadge}
            <AppStatusBadge
              label={`${customersQuery.data?.meta.total ?? 0} clientes no resultado`}
              tone="neutral"
            />
            <AppStatusBadge
              label={
                customersOperationalSummary
                  ? `${
                      customersOperationalSummary.portfolio.riskCustomers +
                      customersOperationalSummary.portfolio.criticalCustomers
                    } em risco`
                  : "Risco operacional indisponível"
              }
              tone="warning"
            />
            <AppStatusBadge
              label={
                isServiceOrdersUnavailable
                  ? "O.S. indisponíveis"
                  : `${profiles.filter(profile => profile.hasOpenServiceOrder).length} com O.S. aberta nesta página`
              }
              tone="info"
            />
          </>
        }
      />
      </div>

      {premiumSkin ? (
        <section aria-label="Indicadores da carteira" className="hidden min-w-0 grid-cols-2 gap-3 md:grid xl:grid-cols-4">
          {portfolioMetrics.map(({ label, value, context, Icon }) => (
            <article key={label} className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-medium text-[var(--text-secondary)]">{label}</p>
                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--nx-brand-text)]"><Icon className="size-4" /></span>
              </div>
              <p className="mt-3 break-words text-2xl font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">{value}</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">{context}</p>
            </article>
          ))}
        </section>
      ) : null}

      {canReviewDuplicates ? <CustomerDuplicatesTrigger onClick={() => setDuplicatesOpen(true)} /> : null}

      {unavailableAuxiliaryData.length > 0 ? (
        <AppAlert
          className="border-[color-mix(in_srgb,var(--warning)_35%,var(--border))] bg-[color-mix(in_srgb,var(--warning)_10%,var(--surface-elevated))]"
          aria-live="polite"
        >
          <ShieldAlert className="h-4 w-4 text-[var(--warning)]" />
          <AppAlertTitle>Leitura operacional parcial</AppAlertTitle>
          <AppAlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-[var(--nx-text-2,var(--muted-foreground))]">
              Clientes carregados, mas{" "}
              {unavailableAuxiliaryData.map(source => source.label).join(", ")}{" "}
              não puderam ser consultados. Estado operacional e risco continuam
              sendo apresentados pelo resumo do cliente; apenas detalhes auxiliares
              desta página podem ficar incompletos.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              onClick={() =>
                void Promise.all(
                  unavailableAuxiliaryData.map(source => source.query.refetch())
                )
              }
            >
              Tentar novamente
            </Button>
          </AppAlertDescription>
        </AppAlert>
      ) : pendingAuxiliaryData.length > 0 && customers.length > 0 ? (
        <AppAlert aria-live="polite">
          <AppAlertTitle>Complementando sinais operacionais</AppAlertTitle>
          <AppAlertDescription>
            Clientes carregados. Aguardando{" "}
            {pendingAuxiliaryData.map(source => source.label).join(", ")} antes
            de completar os detalhes auxiliares da carteira.
          </AppAlertDescription>
        </AppAlert>
      ) : null}

      {(isServiceOrdersUnavailable || isAppointmentsUnavailable || isChargesUnavailable) && !hasBlockingError ? <p role="status" className="text-sm text-[var(--text-muted)]">O contexto relacionado pode estar parcial ou indisponível. Consulte os módulos do cliente para acessar todo o histórico; ausência neste período não confirma ausência de registros.</p> : null}
      <AppFiltersBar
        aria-label="Filtros de apresentação"
        className={cn(
          "module-filters min-w-0 shrink-0 flex-col items-stretch gap-2 border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2 md:flex-row md:items-center",
          mobileDetailsOpen ? "hidden md:flex" : undefined
        )}
      >
        <div className="min-w-0 flex-1">
          <label className="sr-only" htmlFor="customer-search">
            Buscar clientes
          </label>
          <input
            id="customer-search"
            value={searchTerm}
            onChange={event => setSearchTerm(event.target.value)}
            placeholder="Buscar por nome, telefone ou e-mail"
            className="h-11 w-full md:h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 text-base text-[var(--text-primary)] outline-none md:text-sm transition-colors placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)]"
          />
        </div>
        <div className="min-w-0 md:flex-1">
          <ResponsiveDetails title="Filtros e situação cadastral" controls>
            <div className="grid min-w-0 gap-3 md:flex md:flex-wrap md:items-center">
        <label className="sr-only" htmlFor="customer-priority-filter">
          Filtrar pela prioridade
        </label>
        <select
          id="customer-priority-filter"
          value={priorityFilter}
          onChange={event =>
            setPriorityFilter(event.target.value as OfficialPriorityFilter)
          }
          className="h-11 min-w-0 md:h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-2 text-base text-[var(--text-primary)] md:text-sm"
        >
          <option value="all">Todas as prioridades</option>
          {([["P0", "Agir agora"], ["P1", "Resolver hoje"], ["P2", "Acompanhar"], ["P3", "Sem urgência"]] as const).map(([priority, label]) => (
            <option key={priority} value={priority}>
              {label}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="customer-risk-filter">
          Filtrar pelo risco
        </label>
        <select
          id="customer-risk-filter"
          value={riskFilter}
          onChange={event =>
            setRiskFilter(event.target.value as OfficialRiskFilter)
          }
          className="h-11 min-w-0 md:h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-2 text-base text-[var(--text-primary)] md:text-sm"
        >
          <option value="all">Todos os riscos</option>
          <option value="NORMAL">Normal</option>
          <option value="WARNING">Atenção</option>
          <option value="RESTRICTED">Restrito</option>
          <option value="SUSPENDED">Suspenso</option>
        </select>
        <div
          className="flex flex-wrap items-center gap-2"
          aria-label="Filtros de situação cadastral"
        >
          {[
            { key: "all", label: "Todos" },
            { key: "active", label: "Ativos" },
            { key: "inactive", label: "Inativos" },
          ].map(item => (
            <button
              key={item.key}
              type="button"
              aria-pressed={activeFilter === item.key}
              className={cn(
                "min-h-11 rounded-md border px-3 text-sm font-medium transition-colors md:h-8 md:min-h-0 md:text-xs",
                activeFilter === item.key
                  ? "border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              )}
              onClick={() => setActiveFilter(item.key as CustomerFilter)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <span className="rounded-md border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-muted)]">
          {filteredProfiles.length} resultado(s)
        </span>
            </div>
          </ResponsiveDetails>
        </div>
        {premiumSkin && (searchTerm || activeFilter !== "all" || priorityFilter !== "all" || riskFilter !== "all") ? (
          <Button variant="ghost" size="sm" className="min-h-9 shrink-0" onClick={() => { setSearchTerm(""); setActiveFilter("all"); setPriorityFilter("all"); setRiskFilter("all"); setCurrentPage(1); }}>Limpar filtros</Button>
        ) : null}
      </AppFiltersBar>

      <div
        className={cn(
          "grid grid-cols-1 gap-4 2xl:grid-cols-12",
          "min-w-0"
        )}
      >
        <AppSectionBlock
          title="Carteira operacional"
          subtitle={
            premiumSkin && !isMobile
              ? "Encontre um cliente e abra seu contexto operacional sem perder filtros e paginação."
              : selectedProfile && !isMobile
              ? "Outros clientes da carteira: apoio para trocar contexto sem perder filtros e paginação."
              : "Lista priorizada por contexto, pendência e próxima ação possível."
          }
          className={cn(
            "min-w-0 2xl:col-span-12 mobile-flat-section",
            mobileDetailsOpen ? "hidden md:block" : "order-1 md:order-2",
            premiumSkin && "md:order-1"
          )}
          compact
        >
          {isLoading ? (
            <AppPageLoadingState description="Carregando clientes..." />
          ) : hasBlockingError ? (
            <AppPageErrorState
              description={
                customersQuery.error?.message ?? "Não foi possível carregar os clientes."
              }
              actionLabel="Tentar novamente"
              onAction={() => void customersQuery.refetch()}
            />
          ) : customers.length === 0 && !searchTerm && activeFilter === "all" && priorityFilter === "all" && riskFilter === "all" ? (
            <AppPageEmptyState title="Nenhum cliente cadastrado"
              description={canCreateCustomer ? "Cadastre o primeiro cliente para começar." : "Os clientes cadastrados aparecerão aqui."} />
          ) : filteredProfiles.length === 0 ? (
            <AppPageEmptyState title="Nenhum resultado para os filtros"
              description="Limpe os filtros para ver a carteira."
              action={<Button variant="outline" onClick={() => { setSearchTerm(""); setActiveFilter("all"); setPriorityFilter("all"); setRiskFilter("all"); setCurrentPage(1); }}>Limpar filtros</Button>} />
          ) : (
            <div className="space-y-3">
              <div className="grid gap-2 md:hidden">
                {paginatedProfiles.map(profile => (
                  <article
                    key={`card-${profile.customerId}`}
                    className={cn(
                      "module-list-item min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3",
                      profile.customerId === activeCustomerId
                        ? "bg-[var(--accent-soft)]/35"
                        : undefined
                    )}
                  >
                    <div className="flex min-w-0 flex-col gap-2">
                      <div className="min-w-0">
                        <button type="button" className="min-h-11 w-full break-words text-left text-base font-semibold text-[var(--text-primary)]" onClick={() => openMobileCustomer(profile.customerId)}>
                          {String(profile.customer.name ?? "Sem nome")}
                        </button>
                        <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                          {profile.contact}
                        </p>
                      </div>
                      <div className="flex min-w-0 flex-wrap gap-2">
                        {renderAuthoritativeCustomerStatus(profile, true)}
                        <AppStatusBadge
                          {...getCustomerActiveStatus(profile.customer.active)}
                        />
                      </div>
                    </div>
                    <p className="mt-2 line-clamp-2 text-xs text-[var(--text-muted)]">
                      {profile.operationalSummary?.riskSignal ??
                        "Sinal operacional indisponível"}
                    </p>
                    <details className="module-row-details mt-2">
                      <summary className="min-h-11 py-3 text-sm text-[var(--text-secondary)]">Atendimentos e histórico</summary>
                    {profile.activeServiceOrder ? (
                      <p className="mt-2 text-xs text-[var(--text-secondary)]">
                        Responsável:{" "}
                        {getServiceOrderResponsibleName(
                          profile.activeServiceOrder,
                          people
                        )}{" "}
                        · Atraso:{" "}
                        {formatServiceOrderDelay(profile.activeServiceOrder)}
                      </p>
                    ) : (
                      <p className="mt-2 text-xs text-[var(--text-muted)]">
                        {isServiceOrdersUnavailable
                          ? "O.S. indisponíveis"
                          : "Sem O.S. aberta"}
                      </p>
                    )}
                    <div className="mt-2 space-y-1 text-xs text-[var(--text-muted)]">
                      <p>
                        Último serviço:{" "}
                        {profile.lastService
                          ? formatMobileDate(
                              profile.lastService.updatedAt ??
                                profile.lastService.createdAt
                            )
                          : isServiceOrdersUnavailable
                            ? "O.S. indisponíveis"
                            : "Sem serviço concluído"}
                      </p>
                      <p>
                        Próximo agendamento:{" "}
                        {profile.nextAppointment
                          ? formatMobileDate(profile.nextAppointment.startsAt)
                          : isAppointmentsUnavailable
                            ? "Agenda indisponível"
                            : "Sem agenda futura"}
                      </p>
                    </div>

                    </details>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-[var(--text-primary)]">
                        {isChargesUnavailable ? "Consulte o financeiro do cliente" : formatCurrency(profile.pendingCents)}
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-2" onClick={event => event.stopPropagation()}>
                        <Button
                          size="sm"
                          onClick={event => {
                            event.stopPropagation();
                            openMobileCustomer(profile.customerId);
                          }}
                        >
                          Ver cliente
                        </Button>
                        {renderCustomerSecondaryActions(profile)}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
              <div className="hidden min-w-0 md:block">
                <AppDataTable
                  label="Carteira de clientes"
                  className="nexo-data-table min-w-[860px] table-fixed overflow-visible"
                  viewportClassName="max-h-[560px]"
                >
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th scope="col" className="w-[21%]">Cliente</th>
                      <th scope="col" className="w-[18%]">Contexto / status</th>
                      <th scope="col" className="w-[15%]">Responsável / atraso</th>
                      <th scope="col" className="w-[17%]">Próxima ação</th>
                      <th scope="col" className="w-[13%]">Financeiro</th>
                      <th scope="col" className="text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedProfiles.map(profile => (
                      <tr
                        key={profile.customerId}
                        className={cn(
                          "cursor-pointer align-top transition-colors hover:bg-[var(--surface-subtle)]/60",
                          profile.customerId === activeCustomerId
                            ? "bg-[var(--accent-soft)]/35"
                            : undefined
                        )}
                          >
                        <td>
                          <div className="min-w-0 break-words space-y-1">
                            {premiumSkin ? (
                              <button type="button" className="flex w-full min-w-0 items-center gap-2 rounded-md text-left font-semibold text-[var(--text-primary)] hover:text-[var(--nx-brand-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--nx-focus)]" onClick={() => openDesktopCustomer(profile.customerId)}>
                                <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-xs font-semibold text-[var(--nx-brand-text)]">{String(profile.customer.name ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toLocaleUpperCase("pt-BR") || "?"}</span>
                                <span className="min-w-0 flex-1 break-words">{String(profile.customer.name ?? "Sem nome")}</span>
                                <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
                              </button>
                            ) : (
                              <p className="break-words font-semibold text-[var(--text-primary)]">
                                {String(profile.customer.name ?? "Sem nome")}
                              </p>
                            )}
                            <p className="max-w-[280px] truncate text-xs text-[var(--text-secondary)]">
                              {profile.contact}
                            </p>
                            <p className="text-xs text-[var(--text-muted)]">
                              Última interação:{" "}
                              {formatDateTime(profile.lastInteractionAt)}
                            </p>
                          </div>
                        </td>
                        <td>
                          <div className="min-w-0 break-words space-y-2 text-xs text-[var(--text-secondary)]">
                            <div className="flex flex-wrap gap-2">
                              {renderAuthoritativeCustomerStatus(profile)}
                              <AppStatusBadge
                                {...getCustomerActiveStatus(
                                  profile.customer.active
                                )}
                              />
                              {renderAuthoritativeCustomerPriority(profile)}
                            </div>
                            <p className="line-clamp-2">
                              {profile.operationalSummary?.riskSignal ??
                                "Sinal operacional indisponível"}
                            </p>
                          </div>
                        </td>
                        <td>
                          {profile.activeServiceOrder ? (
                            <div className="min-w-0 break-words space-y-1 text-xs text-[var(--text-secondary)]">
                              <p className="font-medium text-[var(--text-primary)]">
                                {getServiceOrderResponsibleName(
                                  profile.activeServiceOrder,
                                  people
                                )}
                              </p>
                              <p>
                                Atraso:{" "}
                                {formatServiceOrderDelay(
                                  profile.activeServiceOrder
                                )}
                              </p>
                            </div>
                          ) : (
                            <span className="text-xs text-[var(--text-muted)]">
                              {isServiceOrdersUnavailable
                                ? "O.S. indisponíveis"
                                : "Sem O.S. aberta"}
                            </span>
                          )}
                        </td>
                        <td>
                          <div className="min-w-0 break-words space-y-1 text-xs text-[var(--text-secondary)]">
                            <p className="font-medium text-[var(--text-primary)]">
                              {getAuthoritativeCustomerActionLabel(profile)}
                            </p>
                            <p>
                              Último serviço:{" "}
                              {profile.lastService
                                ? formatDateTime(
                                    profile.lastService.updatedAt ??
                                      profile.lastService.createdAt
                                  )
                                : isServiceOrdersUnavailable
                                  ? "O.S. indisponíveis"
                                  : "Sem serviço concluído"}
                            </p>
                            <p>
                              Próximo agendamento:{" "}
                              {profile.nextAppointment
                                ? formatDateTime(
                                    profile.nextAppointment.startsAt
                                  )
                                : isAppointmentsUnavailable
                                  ? "Agenda indisponível"
                                  : "Sem agenda futura"}
                            </p>
                          </div>
                        </td>
                        <td>
                          <div className="min-w-0 break-words space-y-2">
                            <p className="font-medium text-[var(--text-primary)]">
                              {isChargesUnavailable ? "Consulte o financeiro do cliente" : formatCurrency(profile.pendingCents)}
                            </p>
                            {isChargesUnavailable ? (
                              <AppStatusBadge
                                label="Financeiro indisponível"
                                tone="warning"
                              />
                            ) : profile.pendingCents === 0 ? (
                              <AppStatusBadge
                                label="Sem pendência"
                                tone="neutral"
                              />
                            ) : (
                              <AppStatusBadge
                                label="Saldo em atenção"
                                tone="warning"
                              />
                            )}
                          </div>
                        </td>
                        <td onClick={event => event.stopPropagation()}>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <Button
                              size="sm"
                              className="h-auto min-h-9 max-w-full whitespace-normal text-right"
                              onClick={() =>
                                runAuthoritativeCustomerAction(profile)
                              }
                            >
                              {getAuthoritativeCustomerActionLabel(profile)}
                            </Button>
                            {renderCustomerSecondaryActions(profile)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </AppDataTable>
              </div>
              <AppPagination
                currentPage={currentPage}
                totalItems={customersQuery.data?.meta.total ?? 0}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
              />
            </div>
          )}
        </AppSectionBlock>

        {filteredProfiles.length > 0 && !isLoading && !hasBlockingError ? (<AppContextWorkspace
          title="Centro Operacional do Cliente"
          subtitle="Decisão, fluxo, execução e auditoria do cliente selecionado."
          className={cn(
            "min-w-0 md:order-1",
            mobileDetailsOpen ? "order-1" : "hidden md:block",
            selectedProfile || premiumSkin ? "2xl:col-span-12" : "2xl:col-span-4",
            premiumSkin && "md:order-2",
            "mobile-flat-section customer-workspace [&>div:first-child]:hidden md:[&>div:first-child]:flex"
          )}
        >
          {premiumSkin ? <div ref={desktopWorkspaceAnchorRef} tabIndex={-1} role="group" aria-label="Detalhes operacionais do cliente" className="hidden scroll-mt-24 md:block" /> : null}
          {!activeCustomerId || !selectedCustomer || !selectedProfile ? (
            <AppPageEmptyState
              title="Selecione um cliente"
              description="Escolha um cliente na carteira para abrir o centro contextual."
            />
          ) : workspaceQuery.isLoading && !workspaceQuery.data ? (
            <AppPageLoadingState description="Carregando detalhe do cliente..." />
          ) : workspaceQuery.error ? (
            <AppPageErrorState
              description="Não foi possível consultar os dados deste cliente. Tente novamente."
              actionLabel="Tentar novamente"
              onAction={() => void workspaceQuery.refetch()}
            />
          ) : (
            <div className="space-y-3">
              <div className="customer-mobile-detail space-y-4 md:hidden">
                <div className="min-w-0">
                  <h1 className="break-words text-xl font-semibold leading-snug">{String(selectedCustomer.name ?? "Cliente")}</h1>
                  <p className="mt-1 break-words text-sm text-[var(--text-secondary)]">{selectedProfile.contact}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {selectedOperationalSummary ? <AppOperationalStatusBadge status={selectedOperationalSummary.operationalStatus} /> : <AppStatusBadge label="Estado indisponível" tone="warning" />}
                    {renderAuthoritativeCustomerPriority(selectedProfile)}
                  </div>
                </div>
                <section aria-label="Próxima ação do cliente" className="space-y-3 rounded-xl border border-[var(--border-subtle)] p-3">
                  <p className="text-sm text-[var(--text-secondary)]">{selectedInterventionReason}</p>
                  <Button className="h-auto min-h-11 w-full whitespace-normal py-2" disabled={!selectedOperationalSummary?.recommendedActionLabel} onClick={runSelectedRecommendedAction}>{selectedRecommendedActionLabel}</Button>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-[var(--text-muted)]">Outras opções do cliente</span>
                    {renderCustomerSecondaryActions(selectedProfile)}
                  </div>
                </section>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-4 border-y border-[var(--border-subtle)] py-4">
                  <div className="min-w-0"><dt className="text-xs text-[var(--text-muted)]">Saldo pendente</dt><dd className="mt-1 break-words text-lg font-semibold">{isChargesUnavailable ? "Indisponível" : formatCurrency(workspacePendingCents ?? selectedProfile.pendingCents)}</dd></div>
                  <div className="min-w-0"><dt className="text-xs text-[var(--text-muted)]">O.S. abertas</dt><dd className="mt-1 text-lg font-semibold">{isServiceOrdersUnavailable ? "Indisponível" : workspaceOpenServiceOrders.length}</dd></div>
                  <div className="col-span-2 min-w-0"><dt className="text-xs text-[var(--text-muted)]">Próximo agendamento</dt><dd className="mt-1 text-sm font-medium">{isAppointmentsUnavailable ? "Agenda indisponível" : formatMobileDate(workspaceNextAppointment?.startsAt ?? workspaceNextAppointment?.scheduledAt, "Sem agenda futura")}</dd></div>
                </dl>
                <details className="rounded-xl border border-[var(--border-subtle)] p-3">
                  <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Financeiro</summary>
                  <div className="space-y-3 pt-2 text-sm">
                    <p>Total pago: {isChargesUnavailable || workspaceTotalSpentCents === undefined ? "Indisponível" : formatCurrency(workspaceTotalSpentCents)}</p>
                    <p>Cobranças vencidas: {isChargesUnavailable ? "Indisponível" : workspaceOverdueCharges.length}</p>
                    <Button variant="outline" className="min-h-11 w-full" disabled={!canReadFinance} onClick={() => navigate(`/finances?customerId=${activeCustomerId}`)}>Ver financeiro</Button>
                  </div>
                </details>
                <details className="rounded-xl border border-[var(--border-subtle)] p-3">
                  <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Serviços e agenda</summary>
                  <div className="space-y-3 pt-2 text-sm">
                    <p>Último serviço: {isServiceOrdersUnavailable ? "Indisponível" : workspaceLastCompletedServiceOrder ? String(workspaceLastCompletedServiceOrder.title ?? "Serviço concluído") : "Sem serviço concluído"}</p>
                    <Button variant="outline" className="min-h-11 w-full" onClick={() => navigate(`/service-orders?customerId=${activeCustomerId}`)}>Ver ordens de serviço</Button>
                    <Button variant="outline" className="min-h-11 w-full" disabled={!canCreateAppointment} onClick={() => setCreateAppointmentOpen(true)}>Agendar atendimento</Button>
                    <Button variant="outline" className="min-h-11 w-full" disabled={!canCreateOrder} onClick={() => setCreateServiceOrderOpen(true)}>Criar ordem de serviço</Button>
                  </div>
                </details>
                <details className="rounded-xl border border-[var(--border-subtle)] p-3">
                  <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Análise operacional</summary>
                  <div className="space-y-2 pt-2 text-sm text-[var(--text-secondary)]">
                    <p>{selectedInterventionReason}</p>
                    <p>Risco: {selectedOperationalSummary ? `${presentationLabel(selectedOperationalSummary.riskState)} · nota ${selectedOperationalSummary.riskScore}` : "Indisponível"}</p>
                    <p>Avaliação: {formatMobileDate(selectedOperationalSummary?.evaluatedAt, "Indisponível")}</p>
                  </div>
                </details>
              </div>
              <div className="hidden md:block">
              <article className={cn("rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/45 p-3", premiumSkin && "space-y-2 md:p-5")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="nexo-overline">Resumo executivo</p>
                    <h2 className="mt-0.5 break-words text-2xl font-semibold leading-tight tracking-tight text-[var(--text-primary)]">
                      {String(selectedCustomer.name ?? "Cliente")}
                    </h2>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {selectedOperationalSummary ? (
                        <AppOperationalStatusBadge status={selectedOperationalSummary.operationalStatus} />
                      ) : (
                        <AppStatusBadge label="Estado indisponível" tone="neutral" />
                      )}
                      <p className="min-w-0 break-words text-sm text-[var(--text-secondary)]">
                        {selectedProfile.contact}
                      </p>
                    </div>
                    <p className="mt-2 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                      Sinal principal:{" "}
                      <span className="text-[var(--text-primary)]">
                        {selectedProfile.operationalSummary?.riskSignal ??
                          "Sinal operacional indisponível"}
                      </span>
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  <NexoExecutiveMetric
                    title="Último serviço"
                    value={
                      workspaceLastCompletedServiceOrder
                        ? formatDateTime(
                            workspaceLastCompletedServiceOrder.updatedAt ??
                              workspaceLastCompletedServiceOrder.createdAt
                          )
                        : "Sem serviço concluído"
                    }
                    context={
                      workspaceLastCompletedServiceOrder
                        ? String(
                            workspaceLastCompletedServiceOrder.title ??
                              "O.S. concluída"
                          )
                        : "Nenhuma O.S. concluída"
                    }
                    ctaLabel="Ver O.S."
                    onClick={() =>
                      navigate(`/service-orders?customerId=${activeCustomerId}`)
                    }
                  />
                  <NexoExecutiveMetric
                    title="Total gasto"
                    value={
                      isChargesUnavailable ||
                      workspaceTotalSpentCents === undefined
                        ? "Financeiro indisponível"
                        : formatCurrency(workspaceTotalSpentCents)
                    }
                    context={
                      isChargesUnavailable
                        ? "Não foi possível confirmar pagamentos"
                        : "Pagamentos registrados"
                    }
                    ctaLabel="Ver financeiro"
                    disabled={!canReadFinance}
                    onClick={() =>
                      navigate(`/finances?customerId=${activeCustomerId}`)
                    }
                  />
                  <NexoExecutiveMetric
                    title="Saldo pendente"
                    value={
                      isChargesUnavailable
                        ? "Financeiro indisponível"
                        : formatCurrency(
                            workspacePendingCents ?? selectedProfile.pendingCents
                          )
                    }
                    context={
                      isChargesUnavailable
                        ? "Disponível para quem acessa o Financeiro"
                        : `Vencidas: ${workspaceOverdueCharges.length}`
                    }
                    ctaLabel="Cobrar"
                    disabled={!canReadFinance}
                    onClick={() =>
                      navigate(`/finances?customerId=${activeCustomerId}`)
                    }
                  />
                  <NexoExecutiveMetric
                    title="O.S. abertas"
                    value={String(workspaceOpenServiceOrders.length)}
                    context={`Total: ${workspaceServiceOrders.length}`}
                    ctaLabel="Abrir O.S."
                    onClick={() =>
                      navigate(`/service-orders?customerId=${activeCustomerId}`)
                    }
                  />
                  <NexoExecutiveMetric
                    title="Agenda"
                    value={
                      workspaceNextAppointment
                        ? formatDateTime(
                            workspaceNextAppointment.startsAt ??
                              workspaceNextAppointment.scheduledAt
                          )
                        : "Sem agenda futura"
                    }
                    context={`Agendamentos: ${workspaceAppointments.length}`}
                    ctaLabel="Agendar"
                    disabled={!canCreateAppointment}
                    onClick={() => setCreateAppointmentOpen(true)}
                  />
                  <NexoExecutiveMetric
                    title="Última interação"
                    value={formatDateTime(
                      selectedProfile.lastInteractionAt,
                      "Sem registro"
                    )}
                    context="Canal: WhatsApp"
                    ctaLabel="Abrir WhatsApp"
                    onClick={() =>
                      openCustomerWhatsApp(
                        selectedCustomer,
                        String(
                          workspaceCharges.find(isChargePending)?.id ?? ""
                        ) || null
                      )
                    }
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      openCustomerWhatsApp(
                        selectedCustomer,
                        String(
                          workspaceCharges.find(isChargePending)?.id ?? ""
                        ) || null
                      )
                    }
                  >
                    <MessageCircle className="mr-1.5 h-3.5 w-3.5" />
                    Abrir WhatsApp
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canCreateAppointment}
                    onClick={() => setCreateAppointmentOpen(true)}
                  >
                    <CalendarClock className="mr-1.5 h-3.5 w-3.5" />
                    Agendar
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canCreateOrder}
                    onClick={() => setCreateServiceOrderOpen(true)}
                  >
                    <Wrench className="mr-1.5 h-3.5 w-3.5" />
                    Nova O.S.
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canReadFinance}
                    onClick={() =>
                      navigate(`/finances?customerId=${activeCustomerId}`)
                    }
                  >
                    <CreditCard className="mr-1.5 h-3.5 w-3.5" />
                    Cobrar
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      timelineAnchorRef.current?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      })
                    }
                  >
                    Ver histórico
                  </Button>
                </div>
              </article>

              <AppSectionCard className="space-y-3 border-[var(--warning)]/25 bg-[var(--surface-base)]">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="nexo-overline">Decisão e próxima ação</p>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {selectedOperationalSummary ? (
                        <>
                          <AppOperationalStatusBadge
                            status={
                              selectedOperationalSummary.operationalStatus
                            }
                          />
                          <AppPriorityBadge
                            priority={selectedOperationalSummary.priority}
                          />
                          <AppStatusBadge
                            label={selectedRecommendedActionLabel}
                            tone="info"
                          />
                        </>
                      ) : (
                        <AppStatusBadge
                          label="Decisão operacional indisponível"
                          tone="warning"
                        />
                      )}
                    </div>

                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/45 p-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                          Motivo
                        </p>
                        <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                          {selectedInterventionReason}
                        </p>
                        <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
                          Sinal:{" "}
                          {selectedOperationalSummary?.riskSignal ??
                            "Sinal operacional indisponível"}
                        </p>
                      </div>

                      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/45 p-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                          Decisão
                        </p>
                        <p className="mt-1 text-lg font-black text-[var(--text-primary)]">
                          {selectedRecommendedActionLabel}
                        </p>
                        <p className="mt-2 text-xs leading-5 text-[var(--text-secondary)]">
                          Risco:{" "}
                          {selectedOperationalSummary
                            ? `${presentationLabel(selectedOperationalSummary.riskState)} · nota ${selectedOperationalSummary.riskScore}`
                            : "indisponível"}
                        </p>
                      </div>
                    </div>

                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      {selectedOperationalSummary
                        ? `Avaliado em ${formatDateTime(
                            selectedOperationalSummary.evaluatedAt
                          )}.`
                        : "O resumo deste cliente não está disponível agora."}
                    </p>
                  </div>

                  <div className="flex min-w-[220px] flex-col gap-2">
                    <Button
                      size="sm"
                      disabled={
                        !selectedOperationalSummary ||
                        !selectedOperationalSummary.recommendedActionLabel
                      }
                      onClick={runSelectedRecommendedAction}
                    >
                      {selectedRecommendedActionLabel}
                    </Button>
                  </div>
                </div>
              </AppSectionCard>

              </div>
              {isRefreshingWorkspace ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Atualizando dados do cliente...
                </p>
              ) : null}

              {showInlineCharges ? (
                <article className="rounded-xl border border-[var(--border-subtle)] p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    Cobranças pendentes/vencidas
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {workspaceCharges
                      .filter(isChargePending)
                      .slice(0, 5)
                      .map((charge, index) => (
                        <div
                          key={`${String(charge.id ?? "charge")}-${index}`}
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/30 p-2"
                        >
                          <p className="text-xs font-medium text-[var(--text-primary)]">
                            {formatCurrency(
                              Number(charge.amountCents ?? charge.amount ?? 0)
                            )}{" "}
                            ·{" "}
                            {presentationStatusLabel(
                              charge.status,
                              "Aguardando ação"
                            )}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Vencimento:{" "}
                            {formatDateTime(charge.dueDate, "Não informado")}
                          </p>
                        </div>
                      ))}
                    {workspaceCharges.filter(isChargePending).length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">
                        Nenhuma cobrança pendente/vencida retornada para este
                        cliente.
                      </p>
                    ) : null}
                  </div>
                </article>
              ) : null}

              <details open={!isMobile} className="customer-history min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
                <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold md:hidden">Histórico do cliente</summary>
              <div ref={timelineAnchorRef}>
                <p className="nexo-overline mb-2 hidden md:block">
                  Histórico do cliente
                </p>
                {timelineQuery.isLoading ? (
                  <AppPageLoadingState description="Carregando Timeline do cliente..." />
                ) : timelineQuery.error ? (
                  <AppPageErrorState
                    description="A Timeline está indisponível. Os dados e as ações do cliente permanecem acessíveis."
                    actionLabel="Tentar Timeline novamente"
                    onAction={() => void timelineQuery.refetch()}
                  />
                ) : customerOfficialTimelineEvents.length === 0 ? (
                  <AppPageEmptyState
                    title="Timeline sem eventos"
                    description="Nenhum acontecimento registrado para este cliente."
                  />
                ) : (
                  <NexoEvidenceTimeline
                    title="Últimos eventos"
                    subtitle="Prova operacional do cliente e histórico ligado ao cliente."
                    events={customerOfficialTimelineEvents}
                    fullTimelineLabel="Abrir Timeline do cliente"
                    onFullTimeline={() =>
                      navigate(`/timeline?customerId=${activeCustomerId}`)
                    }
                  />
                )}
              </div>
              </details>
            </div>
          )}
        </AppContextWorkspace>) : null}
      </div>

      {sharedModals}
    </AppPageShell>
  );
}
