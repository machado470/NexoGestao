import { useState } from "react";
import { Bell, CalendarClock, ChevronRight, CircleDollarSign, Clock, MessageCircle, MessageSquareWarning, Package, Wrench } from "lucide-react";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { describePendingGroup, summarizeDashboardPending, type PendingTotals } from "@/components/DashboardPendingChart";
import { AlertRow, DetailModal, StateBlock, type AlertSeverity } from "@/components/nexo-ui";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import type { Role } from "@/lib/rbac";

type QueueItem = { type?: unknown; id?: string; title?: string; context?: string };

export type AlertGroup = {
  key: string;
  title: string;
  description: string;
  count: number;
  severity: AlertSeverity;
  path: string;
  items: { id: string; title: string; context?: string }[];
  /** Note shown in the detail window when the source has no item list. */
  detailNote?: string;
};

const icons: Record<string, typeof Wrench> = {
  OVERDUE_CHARGE: CircleDollarSign,
  OVERDUE_SERVICE_ORDER: Wrench,
  UNCONFIRMED_APPOINTMENT: CalendarClock,
  CUSTOMER_AWAITING_RESPONSE: MessageCircle,
  FAILED_MESSAGE: MessageSquareWarning,
  LOW_STOCK: Package,
  OTHER: Clock,
};
const urgent = new Set(["OVERDUE_CHARGE", "OVERDUE_SERVICE_ORDER", "FAILED_MESSAGE"]);

/**
 * Builds the alert groups only from official sources: the operational queue of
 * dashboard.alerts (filtered by role) and, when the stock module is readable, the
 * products below minimum from commerce.insights. Nothing is shown without a source.
 */
export function buildAlertGroups(queue: readonly QueueItem[], role: Role | null, lowStock?: number | null, totals?: PendingTotals | null): AlertGroup[] {
  const groups: AlertGroup[] = summarizeDashboardPending(queue, role, totals).map(group => ({
    key: group.type,
    title: group.label,
    description: describePendingGroup(group.type, group.count),
    count: group.count,
    severity: (urgent.has(group.type) ? "danger" : "warning") as AlertSeverity,
    path: group.path,
    items: queue
      .filter(item => (group.type === "OTHER" ? false : item.type === group.type))
      .slice(0, 20)
      .map((item, index) => ({ id: item.id ?? `${group.type}-${index}`, title: item.title ?? group.label, context: item.context })),
  }));
  if (typeof lowStock === "number" && lowStock > 0 && canVisitMobileRoute(role, "/inventory")) {
    groups.push({
      key: "LOW_STOCK",
      title: "Estoque baixo",
      description: `${lowStock} ${lowStock === 1 ? "produto abaixo" : "produtos abaixo"} do mínimo disponível.`,
      count: lowStock,
      severity: "warning",
      path: "/inventory",
      items: [],
      detailNote: "Produtos cujo saldo disponível (em estoque menos reservado) está abaixo do mínimo cadastrado. A lista completa fica no Estoque.",
    });
  }
  return groups.sort((a, b) => Number(b.severity === "danger") - Number(a.severity === "danger"));
}

export function OperationAlertsCard({
  groups,
  loading,
  error,
  onRetry,
  navigate,
  role,
  riskAmount,
}: {
  groups: AlertGroup[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  navigate: (path: string) => void;
  role: Role | null;
  /** Existing dashboard overdue balance, shown only when the authorized alert source succeeded. */
  riskAmount?: string;
}) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = groups.find(group => group.key === openKey) ?? null;
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const canSeeAll = canVisitMobileRoute(role, "/timeline");
  const overdue = groups.find(group => group.key === "OVERDUE_CHARGE");
  return (
    <DashboardCard
      title="Alertas da operação"
      icon={<Bell />}
      className="[&>div:first-child]:flex-wrap"
      action={
        <span className="flex items-center gap-1">
          {!loading && !error && total > 0 ? <span aria-label={`${total} pendências`} className="grid h-6 min-w-6 place-items-center rounded-full bg-[var(--accent-primary)] px-1.5 text-xs font-bold text-[var(--nx-on-brand,#fff)]">{total}</span> : null}
          {canSeeAll && !loading && !error && total > 0 ? (
            <button type="button" onClick={() => navigate("/timeline")} className="inline-flex min-h-11 items-center gap-0.5 rounded-lg px-1.5 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
              Ver todos<ChevronRight aria-hidden="true" className="size-4" />
            </button>
          ) : null}
        </span>
      }
    >
      {loading ? (
        <StateBlock kind="loading" title="Carregando pendências" />
      ) : error ? (
        <StateBlock kind="error" title="Pendências indisponíveis" description="Não foi possível consultar as pendências atuais." action={{ label: "Tentar novamente", onClick: onRetry }} />
      ) : groups.length === 0 ? (
        <StateBlock kind="empty" title="Nenhuma pendência para o seu perfil." description="Quando surgir algo que precise de atenção, aparece aqui." />
      ) : (
        <div className="space-y-2">
          {overdue && riskAmount ? (
            <button type="button" aria-haspopup="dialog" onClick={() => setOpenKey(overdue.key)} className="flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-[color-mix(in_srgb,var(--danger)_35%,var(--border-subtle))] bg-[color-mix(in_srgb,var(--danger)_7%,var(--surface-primary))] px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
              <span className="min-w-0">
                <span className="block text-xs text-[var(--text-secondary)]">Recebimentos em atraso</span>
                <strong className="mt-0.5 block break-words text-xl font-bold tracking-tight tabular-nums text-[var(--danger)]">{riskAmount}</strong>
              </span>
              <span className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-[var(--text-secondary)]">Conferir<ChevronRight aria-hidden="true" className="size-4" /></span>
            </button>
          ) : null}
          <ul aria-label="Alertas por categoria" className="-mx-1.5 divide-y divide-[var(--border-subtle)]">
          {groups.map(group => {
            const Icon = icons[group.key] ?? Clock;
            return (
              <li key={group.key}>
                <AlertRow icon={<Icon />} title={group.title} description={group.key === "OVERDUE_CHARGE" && riskAmount ? `${group.count} ${group.count === 1 ? "cobrança" : "cobranças"} · ${riskAmount}` : group.description} count={group.count} severity={group.severity} onOpen={() => setOpenKey(group.key)} />
              </li>
            );
          })}
          </ul>
        </div>
      )}
      {open ? (
        <DetailModal
          open
          onOpenChange={value => !value && setOpenKey(null)}
          title={open.title}
          description={`${open.count} pendências: ${open.description}`}
          icon={(() => { const Icon = icons[open.key] ?? Clock; return <Icon />; })()}
          color={open.severity === "danger" ? "var(--danger)" : "var(--warning)"}
          moduleAction={canVisitMobileRoute(role, open.path) ? { onClick: () => { setOpenKey(null); navigate(open.path); } } : null}
        >
          <p className="text-[32px] font-bold leading-none tracking-tight tabular-nums">{open.count}</p>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">{open.description}</p>
          {open.items.length ? (
            <ul className="mt-4 divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3" aria-label={`Itens de ${open.title}`}>
              {open.items.map(item => (
                <li key={item.id} className="flex min-w-0 items-start justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium leading-snug">{item.title}</span>
                    {item.context ? <span className="mt-0.5 block text-xs text-[var(--text-secondary)]">{item.context}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {open.items.length && open.items.length < open.count ? <p className="mt-2 text-xs text-[var(--text-muted)]">Mostrando {open.items.length} de {open.count}. A lista completa fica no módulo.</p> : null}
          {open.detailNote ? <p className="mt-4 text-xs leading-relaxed text-[var(--text-muted)]">{open.detailNote}</p> : null}
        </DetailModal>
      ) : null}
    </DashboardCard>
  );
}
