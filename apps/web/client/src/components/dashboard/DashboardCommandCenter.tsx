import { useState, type ReactNode } from "react";
import { ArrowRight, Zap } from "lucide-react";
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
 * Dashboard Original V5 — command center. Indicators open detail windows, quick actions
 * open the modules' own forms over the dashboard, alerts open their lists; the user only
 * leaves the page through "Acessar módulo completo". Mobile order follows the approved
 * prints; on wide screens the cards pair up in two columns.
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
  alerts: { groups: AlertGroup[]; loading: boolean; error: boolean; onRetry: () => void } | null;
  performanceEnabled: boolean;
  overview?: ReactNode;
  /** Renders the Luma card; receives the quick actions for wide screens. */
  assistant?: (actions: ReactNode) => ReactNode;
  secondary: SecondaryIndicator[];
  firstSteps?: ReactNode;
}) {
  const [indicatorKey, setIndicatorKey] = useState<string | null>(null);
  const [action, setAction] = useState<QuickActionKey | null>(null);
  const actions = useQuickActions(role, modules);
  const displayName = dashboardDisplayName(name);
  const openIndicator = indicators.find(indicator => indicator.key === indicatorKey) ?? null;

  const actionGrid = (compact: boolean) => (
    <div className={compact ? "flex flex-wrap gap-2" : "grid grid-cols-2 gap-2.5"}>
      {actions.map((item, index) => (
        <ActionTile key={item.key} label={item.label} Icon={item.Icon} compact={compact} featured={index === 0 && item.key === "sale"} onClick={() => setAction(item.key)} />
      ))}
    </div>
  );

  return (
    <div className="nexo-dash flex min-w-0 flex-col gap-3 md:gap-4">
      <header className="nexo-dashboard-greeting min-w-0 pt-1">
        <h1 className="text-[26px] font-bold leading-tight tracking-tight text-[var(--text-primary)] min-[380px]:text-[28px] lg:text-[30px]">
          Olá{displayName ? <>, <span>{displayName}</span></> : null} <span aria-hidden="true">👋</span>
        </h1>
        <p className="mt-1 text-[15px] leading-snug text-[var(--text-secondary)]">Acompanhe a operação da sua empresa em tempo real.</p>
      </header>

      <section aria-label="NexoGestão" className="nexo-dash-hero relative isolate overflow-hidden rounded-2xl border border-[var(--border-subtle)] px-4 py-4 sm:px-5">
        <svg aria-hidden="true" viewBox="0 0 200 120" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-[45%]" fill="none">
          <path d="M60 120 C120 110 150 80 200 20" stroke="var(--accent-primary)" strokeOpacity="0.4" strokeWidth="1.2" />
          <path d="M100 120 C150 105 175 80 200 55" stroke="var(--accent-primary)" strokeOpacity="0.25" strokeWidth="1.2" />
        </svg>
        <div className="flex min-w-0 items-center gap-3.5">
          <span aria-hidden="true" className="nexo-dash-monogram shrink-0 select-none border-r border-[var(--border-subtle)] pr-3.5 text-[46px] font-black leading-none tracking-tighter sm:text-[52px]">N</span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold leading-tight tracking-tight text-[var(--text-primary)] min-[380px]:text-[17px] sm:text-xl">
              Sua operação <span className="text-[var(--nx-brand-text,var(--accent-primary))]">em um só lugar</span>
            </h2>
            <p className="mt-1.5 text-[13px] leading-snug text-[var(--text-secondary)] min-[380px]:text-sm">Vendas, financeiro, estoque, serviços e clientes, integrados de ponta a ponta.</p>
          </div>
        </div>
      </section>

      {loading ? <p role="status" className="py-2 text-sm text-[var(--text-muted)]">Carregando sua operação…</p> : null}
      {failed || partial ? (
        <div role="status" className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-sm">
          <p>{failed ? "Não foi possível atualizar a operação." : "Algumas informações estão indisponíveis. Os dados disponíveis continuam abaixo."}</p>
          <Button variant="outline" className="mt-2 min-h-11" onClick={onRetry}>Tentar novamente</Button>
        </div>
      ) : null}
      {notice ? <p role="note" className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">{notice}</p> : null}

      {!empty && indicators.length ? <IndicatorCards indicators={indicators} onOpen={setIndicatorKey} /> : null}

      {/* One grid: phone order = performance, alerts, quick actions, overview, Luma (approved prints);
          wide screens pair performance | overview and alerts | Luma (quick actions move into Luma). */}
      <div className="grid min-w-0 items-start gap-3 md:gap-4 lg:grid-cols-2">
        {!empty && performanceEnabled ? <div className="min-w-0 lg:order-1"><PerformanceCard enabled={performanceEnabled} /></div> : null}
        {!empty && alerts ? <div className="min-w-0 lg:order-3"><OperationAlertsCard groups={alerts.groups} loading={alerts.loading} error={alerts.error} onRetry={alerts.onRetry} navigate={navigate} role={role} /></div> : null}
        {!empty && actions.length ? (
          <nav aria-label="Ações rápidas" className={`min-w-0 lg:order-5 ${assistant ? "lg:hidden" : ""}`}>
            <DashboardCard title="Ações rápidas" icon={<Zap />}>{actionGrid(false)}</DashboardCard>
          </nav>
        ) : null}
        {firstSteps ? <div className="min-w-0 lg:order-6 lg:col-span-2">{firstSteps}</div> : null}
        {overview ? <div className="min-w-0 lg:order-2">{overview}</div> : null}
        {assistant ? <div className="min-w-0 lg:order-4">{assistant(!empty && actions.length ? <nav aria-label="Ações rápidas da Luma">{actionGrid(true)}</nav> : null)}</div> : null}
      </div>

      {secondary.length ? (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3.5 py-1">
          <p className="pt-2.5 text-xs font-medium text-[var(--text-secondary)]">Outros indicadores e riscos</p>
          <div className="grid divide-y divide-[var(--border-subtle)] lg:grid-cols-2 lg:gap-x-6 lg:divide-y-0">
            {secondary.map(item => (
              <button key={item.label} type="button" onClick={() => navigate(item.path)} className="flex min-h-11 w-full min-w-0 items-center gap-2.5 py-2 text-left text-sm lg:border-b lg:border-[var(--border-subtle)]">
                <span className="shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]">{item.icon}</span>
                <span className="min-w-0 flex-1 text-[var(--text-secondary)]">{item.label}</span>
                <strong className="shrink-0 tabular-nums">{item.value}</strong>
                <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--text-muted)]" />
              </button>
            ))}
          </div>
        </div>
      ) : null}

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
