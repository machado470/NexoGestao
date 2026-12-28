import { useState, type ReactNode } from "react";
import { ArrowRight, Layers, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Role } from "@/lib/rbac";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { IndicatorCards, IndicatorWindow, type Indicator } from "@/components/dashboard/indicators";
import { OperationAlertsCard, type AlertGroup } from "@/components/dashboard/OperationAlertsCard";
import { PerformanceCard } from "@/components/dashboard/PerformanceCard";
import { QuickActionWindows, useQuickActions, type QuickActionKey, type QuickActionModules } from "@/components/dashboard/QuickActions";
import { ActionTile } from "@/components/nexo-ui";

export type SecondaryIndicator = { label: string; value: string; path: string; icon?: ReactNode };

/** Greeting of the approved prototype: "Olá, <primeiro nome>". */
export function dashboardDisplayName(name: string | null | undefined) {
  const first = name?.trim().split(/\s+/)[0] ?? "";
  return first ? first.charAt(0).toLocaleUpperCase("pt-BR") + first.slice(1) : "";
}

/**
 * Dashboard — approved command center. Indicators open detail windows, quick actions
 * open the modules' own forms over the dashboard, alerts open their lists; the user only
 * leaves the page through "Acessar módulo completo". Mobile order follows the approved
 * layout; operational columns stay independent and the analytical overview spans the workspace.
 */
export function DashboardCommandCenter({
  role,
  name,
  navigate,
  modules,
  canOpenRoute,
  loading,
  failed,
  partial,
  empty,
  onRetry,
  notice,
  indicators,
  alerts,
  performanceEnabled,
  overview,
  assistant,
  secondary,
  firstSteps,
  dateLabel,
}: {
  role: Role | null;
  name?: string | null;
  navigate: (path: string) => void;
  /** Commercial modules behind the quick actions (Nexo Modular). */
  modules: QuickActionModules;
  canOpenRoute: (path: string) => boolean;
  loading: boolean;
  failed: boolean;
  partial: boolean;
  empty: boolean;
  onRetry: () => void;
  notice?: string;
  indicators: Indicator[];
  alerts: { groups: AlertGroup[]; loading: boolean; error: boolean; onRetry: () => void; riskAmount?: string } | null;
  performanceEnabled: boolean;
  overview?: ReactNode;
  /** Renders the Luma card with the existing permission-aware quick actions. */
  assistant?: (actions: ReactNode) => ReactNode;
  secondary: SecondaryIndicator[];
  firstSteps?: ReactNode;
  dateLabel?: string;
}) {
  const [indicatorKey, setIndicatorKey] = useState<string | null>(null);
  const [action, setAction] = useState<QuickActionKey | null>(null);
  const actions = useQuickActions(role, modules);
  const displayName = dashboardDisplayName(name);
  const openIndicator = indicators.find(indicator => indicator.key === indicatorKey) ?? null;

  const actionGrid = (
    <div className="grid min-w-0 grid-cols-2 gap-2 min-[380px]:grid-cols-3">
      {actions.map((item, index) => (
        <ActionTile key={item.key} label={item.label} Icon={item.Icon} featured={index === 0 && item.key === "sale"} onClick={() => setAction(item.key)} />
      ))}
    </div>
  );

  return (
    <div className="nexo-dash flex min-w-0 flex-col gap-3 md:gap-4">
      <header className="nexo-dashboard-greeting flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 sm:py-3">
        <h1 className="min-w-0 break-words text-[30px] leading-tight tracking-[-0.045em] min-[380px]:text-[34px] lg:text-[38px]">
          <span className="font-normal text-[var(--text-secondary)]">Olá{displayName ? "," : ""}</span>{displayName ? <> <span className="font-bold text-[var(--text-primary)]">{displayName}</span></> : null}<span aria-hidden="true" className="font-bold text-[var(--nx-brand-text,var(--accent-primary))]">.</span>
        </h1>
        {dateLabel ? <p className="text-sm text-[var(--text-muted)] first-letter:uppercase">{dateLabel}</p> : null}
      </header>

      {loading ? <p role="status" className="py-2 text-sm text-[var(--text-muted)]">Carregando sua operação…</p> : null}
      {failed || partial ? (
        <div role="status" className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-sm">
          <p>{failed ? "Não foi possível atualizar a operação." : "Algumas informações estão indisponíveis. Os dados disponíveis continuam abaixo."}</p>
          <Button variant="outline" className="mt-2 min-h-11" onClick={onRetry}>Tentar novamente</Button>
        </div>
      ) : null}
      {notice ? <p role="note" className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">{notice}</p> : null}

      {!empty && indicators.length ? <IndicatorCards indicators={indicators} onOpen={setIndicatorKey} /> : null}

      {/* Independent operational stacks. The analytical overview is a separate full-width
          section, so switching its tabs cannot leave an empty column beside Luma. */}
      <div className="nexo-dashboard-stacks">
        <div className="nexo-dashboard-stack" data-dashboard-column="summary">
          {!empty && performanceEnabled ? <div className="nexo-dashboard-performance min-w-0"><PerformanceCard enabled={performanceEnabled} onOpenFinance={() => navigate("/finances")} /></div> : null}
          {secondary.length ? (
            <div className="nexo-dashboard-secondary min-w-0">
              <DashboardCard title="Outros indicadores e riscos" icon={<Layers />} bodyClassName="mt-1">
                <div className="divide-y divide-[var(--border-subtle)]">
                  {secondary.map(item => (
                    <button key={item.label} type="button" onClick={() => navigate(item.path)} className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-lg py-2 text-left text-sm transition-colors hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
                      <span className="shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]">{item.icon}</span>
                      <span className="min-w-0 flex-1 text-[var(--text-secondary)]">{item.label}</span>
                      <strong className="max-w-[50%] break-words text-right tabular-nums">{item.value}</strong>
                      <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--text-muted)]" />
                    </button>
                  ))}
                </div>
              </DashboardCard>
            </div>
          ) : null}
        </div>
        <div className="nexo-dashboard-stack" data-dashboard-column="operation">
          {!empty && alerts ? <div className="nexo-dashboard-alerts min-w-0"><OperationAlertsCard groups={alerts.groups} loading={alerts.loading} error={alerts.error} onRetry={alerts.onRetry} navigate={navigate} role={role} riskAmount={alerts.riskAmount} /></div> : null}
          {assistant ? <div className="nexo-dashboard-assistant min-w-0">{assistant(!empty && actions.length ? <nav aria-label="Ações rápidas da Luma">{actionGrid}</nav> : null)}</div> : null}
          {!assistant && !empty && actions.length ? (
            <nav aria-label="Ações rápidas" className="nexo-dashboard-assistant min-w-0">
              <DashboardCard title="Ações rápidas" icon={<Zap />}>{actionGrid}</DashboardCard>
            </nav>
          ) : null}
        </div>
      </div>
      {overview ? <div className="nexo-dashboard-overview min-w-0">{overview}</div> : null}
      {firstSteps ? <div className="min-w-0">{firstSteps}</div> : null}

      <IndicatorWindow
        indicator={openIndicator}
        onClose={() => setIndicatorKey(null)}
        canOpenModule={canOpenRoute}
        onOpenModule={route => { setIndicatorKey(null); navigate(route); }}
      />
      <QuickActionWindows action={action} onClose={() => setAction(null)} navigate={navigate} role={role} modules={modules} />
    </div>
  );
}
