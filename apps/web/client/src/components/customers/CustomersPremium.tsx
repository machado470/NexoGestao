import { useState, type ReactNode } from "react";
import {
  CalendarClock,
  ChevronRight,
  CreditCard,
  History,
  MessageCircle,
  Pencil,
  Search,
  ShieldAlert,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  Wrench,
} from "lucide-react";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import {
  DetailModal,
  DetailRow,
  MetricCard,
  SegmentedTabs,
  StateBlock,
  avatarInitial,
  useSegmentedTabsIds,
} from "@/components/nexo-ui";
import { AppPagination } from "@/components/internal-page-system";
import { cn } from "@/lib/utils";

/**
 * Clientes Premium V1 — relationship center in the Dashboard V5 language.
 * Presentation only: every value, status, priority, risk and recommended action
 * arrives ready from CustomersPage (official contracts); nothing is recalculated here.
 */

export type PortfolioIndicator = {
  key: "registered" | "active" | "inactive" | "risk";
  label: string;
  value: string;
  note?: string;
};

export type CustomerRow = {
  id: string;
  name: string;
  contact: string;
  statusBadges: ReactNode;
  signal: string;
  nextAction: string;
  nextAppointment: string;
  lastService: string;
  finance: string;
};

export type CustomerDetail = {
  id: string;
  name: string;
  contact: string;
  /** F2 · Lote 10: cadastro unificado em outro cliente. */
  mergedInto?: { onOpen: () => void } | null;
  statusBadges: ReactNode;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  refreshing: boolean;
  decision: {
    available: boolean;
    badges: ReactNode;
    actionLabel: string;
    reason: string;
    signal: string;
    risk: string;
    evaluatedAt: string;
    canRun: boolean;
    onRun: () => void;
  };
  services: {
    unavailable: boolean;
    openCount: string;
    total: string;
    lastService: string;
    lastServiceTitle: string;
    nextAppointment: string;
    openOrders: { id: string; title: string; status: string; responsible: string; delay: string }[];
    appointments: { id: string; when: string; status: string }[];
    sales?: { id: string; when: string; status: string; total: string }[];
    attention?: string[];
  };
  finance: {
    unavailable: boolean;
    totalSpent: string;
    pending: string;
    overdue: string;
    lastPayment: string;
    charges: { id: string; amount: string; status: string; due: string }[];
  };
  history: {
    loading: boolean;
    error: boolean;
    onRetry: () => void;
    events: { id: string; type: string; summary: string; occurredAt: string; actor: string }[];
  };
};

export type CustomerOperations = {
  canEdit: boolean;
  onEdit: () => void;
  canSchedule: boolean;
  onSchedule: () => void;
  canCreateOrder: boolean;
  onCreateOrder: () => void;
  canCharge: boolean;
  onCharge: () => void;
  canWhatsApp: boolean;
  onWhatsApp: () => void;
  canReadFinance: boolean;
  onOpenModule: (path: string) => void;
};

type DetailTab = "summary" | "services" | "finance" | "history";
const detailTabs = [
  { key: "summary", label: "Resumo" },
  { key: "services", label: "Serviços e agenda" },
  { key: "finance", label: "Financeiro" },
  { key: "history", label: "Histórico" },
] as const;

const indicatorIcon: Record<PortfolioIndicator["key"], ReactNode> = {
  registered: <Users />,
  active: <UserCheck />,
  inactive: <UserMinus />,
  risk: <ShieldAlert />,
};
const indicatorTone = { registered: "orange", active: "green", inactive: "blue", risk: "red" } as const;

/** Up to two initials ("Ana Lima" → "AL"). */
export function customerInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts.slice(0, 2).map(part => part.charAt(0)).join("").toLocaleUpperCase("pt-BR") || avatarInitial(name);
}

function CustomerAvatar({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, minWidth: size, fontSize: Math.round(size * 0.36) }}
      className="grid aspect-square shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--accent-primary)_18%,transparent)] font-semibold text-[var(--nx-brand-text,var(--accent-primary))]"
    >
      {customerInitials(name)}
    </span>
  );
}

const pillSelect =
  "min-h-11 min-w-0 appearance-none rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]";

export function CustomersPremiumHero({ total, onCreate, canCreate }: { total: string | null; onCreate: (trigger: HTMLButtonElement) => void; canCreate: boolean }) {
  return (
    <section aria-label="Clientes" className="nexo-dash-hero relative isolate overflow-hidden rounded-2xl border border-[var(--border-subtle)] px-4 py-4 sm:px-5">
      <svg aria-hidden="true" viewBox="0 0 200 120" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-[45%]" fill="none">
        <path d="M60 120 C120 110 150 80 200 20" stroke="var(--accent-primary)" strokeOpacity="0.35" strokeWidth="1.2" />
        <path d="M100 120 C150 105 175 80 200 55" stroke="var(--accent-primary)" strokeOpacity="0.22" strokeWidth="1.2" />
      </svg>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--accent-primary)_18%,transparent)] text-[var(--nx-brand-text,var(--accent-primary))]"><Users className="size-5 stroke-[1.7]" /></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-[22px] font-bold leading-tight tracking-tight text-[var(--text-primary)] sm:text-2xl">Clientes</h1>
          <p className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)] sm:text-sm">
            Central de relacionamento{total ? ` · ${total} na carteira` : ""}
          </p>
        </div>
        {canCreate ? (
          <button
            type="button"
            data-create-focus="customer"
            onClick={event => onCreate(event.currentTarget)}
            className="nexo-brand-gradient inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-[var(--nx-on-brand,#fff)] shadow-sm transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:w-auto"
          >
            <UserPlus aria-hidden="true" className="size-[18px]" />
            Novo cliente
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function PortfolioIndicators({ indicators, onOpen }: { indicators: PortfolioIndicator[]; onOpen: (key: PortfolioIndicator["key"]) => void }) {
  return (
    <section aria-label="Indicadores da carteira" className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
      <h2 className="sr-only">Indicadores da carteira</h2>
      {indicators.map(indicator => (
        <MetricCard
          key={indicator.key}
          label={indicator.label}
          value={indicator.value}
          icon={indicatorIcon[indicator.key]}
          tone={indicatorTone[indicator.key]}
          note={indicator.note}
          noteTone={indicator.key === "risk" && indicator.value !== "0" && /^\d/.test(indicator.value) ? "danger" : "neutral"}
          onOpen={() => onOpen(indicator.key)}
        />
      ))}
    </section>
  );
}

export function CustomerWallet({
  rows,
  search,
  onSearch,
  activeFilter,
  onActiveFilter,
  priorityFilter,
  onPriorityFilter,
  riskFilter,
  onRiskFilter,
  onClear,
  hasFilters,
  resultLabel,
  loading,
  error,
  onRetry,
  emptyAll,
  canCreate,
  onOpen,
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  notices,
}: {
  rows: CustomerRow[];
  search: string;
  onSearch: (value: string) => void;
  activeFilter: "all" | "active" | "inactive";
  onActiveFilter: (value: "all" | "active" | "inactive") => void;
  priorityFilter: string;
  onPriorityFilter: (value: string) => void;
  riskFilter: string;
  onRiskFilter: (value: string) => void;
  onClear: () => void;
  hasFilters: boolean;
  resultLabel: string;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  emptyAll: boolean;
  canCreate: boolean;
  onOpen: (id: string) => void;
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  notices?: ReactNode;
}) {
  return (
    <DashboardCard title="Carteira de clientes" icon={<Users />} action={<span className="text-xs text-[var(--text-secondary)]" aria-live="polite">{resultLabel}</span>}>
      <div role="search" aria-label="Filtros de apresentação" className="grid min-w-0 gap-2 md:grid-cols-[minmax(0,1.6fr)_auto_auto_auto] md:items-center">
        <label className="relative block min-w-0">
          <span className="sr-only">Buscar clientes por nome, telefone ou e-mail</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            id="customer-search"
            type="search"
            value={search}
            onChange={event => onSearch(event.target.value)}
            placeholder="Nome, telefone ou e-mail"
            enterKeyHint="search"
            autoComplete="off"
            className="min-h-11 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] pl-9 pr-3 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] md:text-sm"
          />
        </label>
        <div role="radiogroup" aria-label="Situação cadastral" className="flex min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1">
          {([
            { key: "all", label: "Todos" },
            { key: "active", label: "Ativos" },
            { key: "inactive", label: "Inativos" },
          ] as const).map(item => (
            <button
              key={item.key}
              type="button"
              role="radio"
              aria-checked={activeFilter === item.key}
              onClick={() => onActiveFilter(item.key)}
              className={cn(
                "min-h-9 flex-1 whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)]",
                activeFilter === item.key ? "nexo-brand-gradient text-[var(--nx-on-brand,#fff)]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-2 md:contents">
          <label className="min-w-0">
            <span className="sr-only">Filtrar pela prioridade</span>
            <select id="customer-priority-filter" value={priorityFilter} onChange={event => onPriorityFilter(event.target.value)} className={cn(pillSelect, "w-full")}>
              <option value="all">Prioridade</option>
              {(["P0", "P1", "P2", "P3"] as const).map(priority => <option key={priority} value={priority}>Prioridade {priority}</option>)}
            </select>
          </label>
          <label className="min-w-0">
            <span className="sr-only">Filtrar pelo risco</span>
            <select id="customer-risk-filter" value={riskFilter} onChange={event => onRiskFilter(event.target.value)} className={cn(pillSelect, "w-full")}>
              <option value="all">Risco</option>
              <option value="NORMAL">Normal</option>
              <option value="WARNING">Atenção</option>
              <option value="RESTRICTED">Restrito</option>
              <option value="SUSPENDED">Suspenso</option>
            </select>
          </label>
        </div>
      </div>
      {hasFilters ? (
        <button type="button" onClick={onClear} className="mt-2 min-h-11 rounded-lg px-1 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
          Limpar filtros
        </button>
      ) : null}
      {notices ? <div className="mt-3 space-y-2">{notices}</div> : null}

      <div className="mt-3 min-w-0">
        {loading ? (
          <StateBlock kind="loading" title="Carregando clientes" />
        ) : error ? (
          <StateBlock kind="error" title="Não foi possível carregar os clientes" description={error} action={{ label: "Tentar novamente", onClick: onRetry }} />
        ) : emptyAll ? (
          <StateBlock kind="empty" title="Nenhum cliente cadastrado" description={canCreate ? "Cadastre o primeiro cliente para começar." : "Os clientes cadastrados aparecerão aqui."} />
        ) : rows.length === 0 ? (
          <StateBlock kind="empty" title="Nenhum resultado para os filtros" description="Revise a busca ou limpe os filtros para ver a carteira." action={{ label: "Limpar filtros", onClick: onClear }} />
        ) : (
          <>
            <ul aria-label="Clientes" className="-mx-1.5 divide-y divide-[var(--border-subtle)] lg:hidden">
              {rows.map(row => (
                <li key={row.id}>
                  <button type="button" aria-haspopup="dialog" onClick={() => onOpen(row.id)} className="flex min-h-16 w-full min-w-0 items-center gap-3 rounded-xl px-1.5 py-2.5 text-left transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                    <CustomerAvatar name={row.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-[var(--text-primary)]">{row.name}</span>
                      <span className="block truncate text-xs text-[var(--text-secondary)]">{row.contact}</span>
                      <span className="mt-1.5 flex min-w-0 flex-wrap gap-1.5">{row.statusBadges}</span>
                    </span>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
                  </button>
                </li>
              ))}
            </ul>
            <div className="hidden min-w-0 overflow-x-auto lg:block">
              <table className="w-full min-w-[760px] table-fixed border-separate border-spacing-0 text-sm" aria-label="Carteira de clientes">
                <thead>
                  <tr className="text-left text-xs font-medium text-[var(--text-secondary)]">
                    <th scope="col" className="w-[30%] border-b border-[var(--border-subtle)] pb-2 pl-2 font-medium">Cliente</th>
                    <th scope="col" className="w-[24%] border-b border-[var(--border-subtle)] pb-2 font-medium">Situação</th>
                    <th scope="col" className="w-[26%] border-b border-[var(--border-subtle)] pb-2 font-medium">Próxima ação</th>
                    <th scope="col" className="w-[14%] border-b border-[var(--border-subtle)] pb-2 font-medium">Financeiro</th>
                    <th scope="col" className="w-[6%] border-b border-[var(--border-subtle)] pb-2"><span className="sr-only">Abrir</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.id} className="group align-top transition-colors hover:bg-[var(--surface-elevated)]">
                      <td className="border-b border-[var(--border-subtle)] py-3 pl-2 pr-3">
                        <button type="button" aria-haspopup="dialog" onClick={() => onOpen(row.id)} className="flex w-full min-w-0 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
                          <CustomerAvatar name={row.name} size={36} />
                          <span className="min-w-0">
                            <span className="block truncate font-semibold text-[var(--text-primary)] group-hover:text-[var(--nx-brand-text,var(--accent-primary))]">{row.name}</span>
                            <span className="block truncate text-xs text-[var(--text-secondary)]">{row.contact}</span>
                          </span>
                        </button>
                      </td>
                      <td className="border-b border-[var(--border-subtle)] py-3 pr-3">
                        <div className="flex min-w-0 flex-wrap gap-1.5">{row.statusBadges}</div>
                        <p className="mt-1.5 line-clamp-2 text-xs text-[var(--text-muted)]">{row.signal}</p>
                      </td>
                      <td className="border-b border-[var(--border-subtle)] py-3 pr-3 text-xs text-[var(--text-secondary)]">
                        <p className="font-medium text-[var(--text-primary)]">{row.nextAction}</p>
                        <p className="mt-1">Próximo agendamento: {row.nextAppointment}</p>
                        <p>Último serviço: {row.lastService}</p>
                      </td>
                      <td className="border-b border-[var(--border-subtle)] py-3 pr-3 font-medium tabular-nums text-[var(--text-primary)]">{row.finance}</td>
                      <td className="border-b border-[var(--border-subtle)] py-3 pr-2 text-right">
                        <button type="button" aria-label={`Abrir ${row.name}`} aria-haspopup="dialog" onClick={() => onOpen(row.id)} className="inline-grid size-9 place-items-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-primary)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                          <ChevronRight aria-hidden="true" className="size-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <AppPagination currentPage={currentPage} totalItems={totalItems} pageSize={pageSize} onPageChange={onPageChange} className="mt-3" />
          </>
        )}
      </div>
    </DashboardCard>
  );
}

function OperationButton({ label, Icon, onClick, disabled, featured = false }: { label: string; Icon: typeof Pencil; onClick: () => void; disabled?: boolean; featured?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-11 min-w-0 items-center gap-2 rounded-xl border px-3 text-left text-[13px] font-medium transition-[filter,border-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm",
        featured ? "nexo-brand-gradient border-transparent text-[var(--nx-on-brand,#fff)] hover:brightness-110" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))]"
      )}
    >
      <Icon aria-hidden="true" className={cn("size-[18px] shrink-0 stroke-[1.6]", !featured && "text-[var(--text-secondary)]")} />
      <span className="min-w-0 leading-tight">{label}</span>
    </button>
  );
}

export function CustomerOperationsGrid({ ops }: { ops: CustomerOperations }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Operações rápidas do cliente">
      {ops.canWhatsApp ? <OperationButton label="Abrir WhatsApp" Icon={MessageCircle} onClick={ops.onWhatsApp} featured /> : null}
      {ops.canSchedule ? <OperationButton label="Agendar" Icon={CalendarClock} onClick={ops.onSchedule} /> : null}
      {ops.canCreateOrder ? <OperationButton label="Nova O.S." Icon={Wrench} onClick={ops.onCreateOrder} /> : null}
      {ops.canCharge ? <OperationButton label="Cobrar" Icon={CreditCard} onClick={ops.onCharge} /> : null}
      {ops.canEdit ? <OperationButton label="Editar cadastro" Icon={Pencil} onClick={ops.onEdit} /> : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">{title}</h3>
      {children}
    </section>
  );
}

const rowsBox = "divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3";

export function CustomerDetailWindow({
  detail,
  open,
  onClose,
  ops,
}: {
  detail: CustomerDetail | null;
  open: boolean;
  onClose: () => void;
  ops: CustomerOperations;
}) {
  const [tab, setTab] = useState<DetailTab>("summary");
  const ids = useSegmentedTabsIds("customer-detail");
  if (!detail) return null;
  return (
    <DetailModal
      open={open}
      onOpenChange={value => { if (!value) { onClose(); setTab("summary"); } }}
      title={detail.name}
      description={`Detalhes do cliente ${detail.name}: resumo, serviços e agenda, financeiro e histórico.`}
      icon={<span className="text-sm font-bold">{customerInitials(detail.name)}</span>}
      size="lg"
    >
      <p className="-mt-2 break-words text-sm text-[var(--text-secondary)]">{detail.contact}</p>
      <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">{detail.statusBadges}</div>
      {detail.mergedInto ? (
        <div role="note" data-customer-merged className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--accent-soft)] px-3 py-2 text-sm text-[var(--text-primary)]">
          <span>Cadastro unificado em outro cliente. O histórico e os vínculos estão no cliente principal.</span>
          <button type="button" onClick={detail.mergedInto.onOpen} className="min-h-11 rounded-lg px-2 text-sm font-medium text-[var(--accent-text)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Abrir cliente principal</button>
        </div>
      ) : null}
      <SegmentedTabs className="mt-4 grid grid-cols-2 sm:flex [&>button]:min-w-0 [&>button]:whitespace-normal [&>button]:px-2 [&>button]:text-center [&>button]:leading-tight" label="Seções do cliente" tabs={detailTabs} value={tab} onChange={setTab} ids={ids} />
      {detail.refreshing ? <p role="status" className="mt-2 text-xs text-[var(--text-muted)]">Atualizando dados do cliente…</p> : null}
      <div role="tabpanel" id={ids.panelId(tab)} aria-labelledby={ids.tabId(tab)} tabIndex={0} className="mt-4 min-w-0 space-y-4 focus-visible:outline-none">
        {detail.loading ? (
          <StateBlock kind="loading" title="Carregando detalhe do cliente" />
        ) : detail.error ? (
          <StateBlock kind="error" title="Não foi possível consultar este cliente" description="Os dados da carteira continuam disponíveis." action={{ label: "Tentar novamente", onClick: detail.onRetry }} />
        ) : tab === "summary" ? (
          <>
            <Section title="Decisão e próxima ação">
              <div className="rounded-xl border border-[color-mix(in_srgb,var(--warning)_30%,var(--border-subtle))] bg-[var(--surface-elevated)] p-3">
                <div className="flex min-w-0 flex-wrap gap-1.5">{detail.decision.badges}</div>
                <p className="mt-2 text-base font-semibold text-[var(--text-primary)]">{detail.decision.actionLabel}</p>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{detail.decision.reason}</p>
                <p className="mt-2 text-xs text-[var(--text-muted)]">Sinal: {detail.decision.signal} · Risco: {detail.decision.risk}</p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">{detail.decision.evaluatedAt}</p>
                {detail.decision.available ? (
                  <button type="button" disabled={!detail.decision.canRun} onClick={detail.decision.onRun} className="nexo-brand-gradient mt-3 flex min-h-11 w-full items-center justify-center rounded-xl px-4 text-sm font-semibold text-[var(--nx-on-brand,#fff)] disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]">
                    {detail.decision.actionLabel}
                  </button>
                ) : null}
              </div>
            </Section>
            {detail.services.attention?.length ? (
              <Section title="Pede ação">
                <ul className="grid gap-1.5" data-customer-attention>
                  {detail.services.attention.map(item => <li key={item} className="rounded-lg bg-[var(--surface-elevated)] px-3 py-2 text-sm">{item}</li>)}
                </ul>
              </Section>
            ) : null}
            <Section title="Operações rápidas"><CustomerOperationsGrid ops={ops} /></Section>
            <Section title="Visão rápida">
              <div className={rowsBox}>
                <DetailRow label="Saldo pendente" value={detail.finance.unavailable ? "Indisponível" : detail.finance.pending} />
                <DetailRow label="O.S. abertas" value={detail.services.unavailable ? "Indisponível" : detail.services.openCount} />
                <DetailRow label="Próximo agendamento" value={detail.services.nextAppointment} />
              </div>
            </Section>
          </>
        ) : tab === "services" ? (
          <>
            <div className={rowsBox}>
              <DetailRow label="O.S. abertas" value={detail.services.unavailable ? "Indisponível" : detail.services.openCount} hint={detail.services.unavailable ? undefined : `Total: ${detail.services.total}`} />
              <DetailRow label="Último serviço" value={detail.services.lastService} hint={detail.services.lastServiceTitle} />
              <DetailRow label="Próximo agendamento" value={detail.services.nextAppointment} />
            </div>
            {detail.services.openOrders.length ? (
              <Section title="Ordens em andamento">
                <ul className={rowsBox}>
                  {detail.services.openOrders.map(order => (
                    <li key={order.id}>
                      {/* F2 · Lote 10: cada registro relacionado abre o próprio detalhe. */}
                      <button type="button" onClick={() => ops.onOpenModule(`/service-orders?serviceOrderId=${order.id}`)} className="w-full py-2.5 text-left text-sm hover:text-[var(--accent-text)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                        <p className="font-medium">{order.title}</p>
                        <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{order.status} · Responsável: {order.responsible} · {order.delay}</p>
                      </button>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
            {detail.services.appointments.length ? (
              <Section title="Agendamentos">
                <ul className={rowsBox}>
                  {detail.services.appointments.map(item => (
                    <li key={item.id}><button type="button" onClick={() => ops.onOpenModule(`/appointments?appointmentId=${item.id}`)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:text-[var(--accent-text)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><span>{item.when}</span><span className="text-xs text-[var(--text-secondary)]">{item.status}</span></button></li>
                  ))}
                </ul>
              </Section>
            ) : null}
            {detail.services.sales?.length ? (
              <Section title="Pedidos de venda">
                <ul className={rowsBox} data-customer-sales>
                  {detail.services.sales.map(order => (
                    <li key={order.id}><button type="button" onClick={() => ops.onOpenModule(`/sales-orders?order=${encodeURIComponent(order.id)}`)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:text-[var(--accent-text)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><span><span className="font-medium">{order.when}</span><span className="block text-xs text-[var(--text-secondary)]">{order.status}</span></span><span className="tabular-nums">{order.total}</span></button></li>
                  ))}
                </ul>
              </Section>
            ) : null}
            {ops.canSchedule || ops.canCreateOrder ? (
              <div className="grid grid-cols-2 gap-2">
                {ops.canSchedule ? <OperationButton label="Agendar" Icon={CalendarClock} onClick={ops.onSchedule} /> : null}
                {ops.canCreateOrder ? <OperationButton label="Nova O.S." Icon={Wrench} onClick={ops.onCreateOrder} /> : null}
              </div>
            ) : null}
            <button type="button" onClick={() => ops.onOpenModule(`/service-orders?customerId=${detail.id}`)} className="min-h-11 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline">Ver ordens de serviço do cliente</button>
          </>
        ) : tab === "finance" ? (
          detail.finance.unavailable && !ops.canReadFinance ? (
            <StateBlock kind="empty" title="Financeiro restrito" description="Disponível para quem acessa o Financeiro." />
          ) : (
            <>
              <div className={rowsBox}>
                <DetailRow label="Total gasto" value={detail.finance.totalSpent} hint="Pagamentos registrados" />
                <DetailRow label="Saldo pendente" value={detail.finance.pending} />
                <DetailRow label="Cobranças vencidas" value={detail.finance.overdue} />
                <DetailRow label="Último pagamento" value={detail.finance.lastPayment} />
              </div>
              {detail.finance.charges.length ? (
                <Section title="Cobranças pendentes e vencidas">
                  <ul className={rowsBox}>
                    {detail.finance.charges.map(charge => (
                      <li key={charge.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                        <span><span className="font-medium tabular-nums">{charge.amount}</span><span className="block text-xs text-[var(--text-secondary)]">Vencimento: {charge.due}</span></span>
                        <span className="text-xs text-[var(--text-secondary)]">{charge.status}</span>
                      </li>
                    ))}
                  </ul>
                </Section>
              ) : null}
              {ops.canCharge || ops.canReadFinance ? (
                <div className="grid grid-cols-2 gap-2">
                  {ops.canCharge ? <OperationButton label="Cobrar" Icon={CreditCard} onClick={ops.onCharge} /> : null}
                  {ops.canReadFinance ? <OperationButton label="Ver financeiro" Icon={History} onClick={() => ops.onOpenModule(`/finances?customerId=${detail.id}`)} /> : null}
                </div>
              ) : null}
            </>
          )
        ) : (
          <>
            {detail.history.loading ? (
              <StateBlock kind="loading" title="Carregando histórico" />
            ) : detail.history.error ? (
              <StateBlock kind="error" title="Histórico indisponível" description="Os dados e as ações do cliente permanecem acessíveis." action={{ label: "Tentar novamente", onClick: detail.history.onRetry }} />
            ) : detail.history.events.length === 0 ? (
              <StateBlock kind="empty" title="Sem eventos no histórico" description="Nenhum evento registrado para este cliente." />
            ) : (
              <ol aria-label="Últimos eventos" className="relative space-y-3 border-l border-[var(--border-subtle)] pl-4">
                {detail.history.events.map(event => (
                  <li key={event.id} className="relative">
                    <span aria-hidden="true" className="absolute -left-[21px] top-1.5 size-2.5 rounded-full bg-[var(--accent-primary)] ring-4 ring-[var(--surface-primary)]" />
                    <p className="text-sm font-semibold">{event.type}</p>
                    <p className="text-xs text-[var(--text-secondary)]">{event.summary}</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{event.occurredAt} · {event.actor}</p>
                  </li>
                ))}
              </ol>
            )}
            <button type="button" onClick={() => ops.onOpenModule(`/timeline?customerId=${detail.id}`)} className="min-h-11 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline">Abrir Timeline do cliente</button>
          </>
        )}
      </div>
    </DetailModal>
  );
}

/** At-risk customers (official status RISCO or CRÍTICO) from the portfolio summary. */
export function RiskCustomersWindow({
  open,
  onClose,
  loading,
  error,
  onRetry,
  customers,
  onOpenCustomer,
}: {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  customers: { id: string; name: string; badges: ReactNode; signal: string; action: string }[];
  onOpenCustomer: (id: string) => void;
}) {
  return (
    <DetailModal open={open} onOpenChange={value => { if (!value) onClose(); }} title="Clientes em risco" description="Clientes em risco ou em situação crítica." icon={<ShieldAlert />} color="var(--danger)" size="lg">
      <p className="text-sm text-[var(--text-secondary)]">Situação operacional <strong>RISCO</strong> ou <strong>CRÍTICO</strong> em toda a carteira.</p>
      <div className="mt-3">
        {loading ? (
          <StateBlock kind="loading" title="Carregando clientes em risco" />
        ) : error ? (
          <StateBlock kind="error" title="Resumo de risco indisponível" action={{ label: "Tentar novamente", onClick: onRetry }} />
        ) : customers.length === 0 ? (
          <StateBlock kind="empty" title="Nenhum cliente em risco" description="Nenhum cliente está em risco ou crítico na avaliação." />
        ) : (
          <ul aria-label="Clientes em risco" className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2">
            {customers.map(customer => (
              <li key={customer.id}>
                <button type="button" onClick={() => onOpenCustomer(customer.id)} className="flex min-h-14 w-full min-w-0 items-center gap-3 rounded-lg px-1 py-2.5 text-left hover:bg-[var(--surface-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                  <CustomerAvatar name={customer.name} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{customer.name}</span>
                    <span className="block text-xs text-[var(--text-secondary)]">{customer.action}</span>
                    <span className="mt-1 flex flex-wrap gap-1.5">{customer.badges}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </DetailModal>
  );
}
