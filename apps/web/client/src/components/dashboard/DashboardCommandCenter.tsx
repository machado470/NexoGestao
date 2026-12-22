import { useState, type ReactNode } from "react";
import { ArrowRight, CalendarClock, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Role } from "@/lib/rbac";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { IndicatorCards, IndicatorWindow, type Indicator } from "@/components/dashboard/indicators";
import { OperationAlertsCard, type AlertGroup } from "@/components/dashboard/OperationAlertsCard";
import { PerformanceCard } from "@/components/dashboard/PerformanceCard";
import { QuickActionWindows, useQuickActions, type QuickActionKey, type QuickActionModules } from "@/components/dashboard/QuickActions";
import { ActionTile } from "@/components/nexo-ui";

export type SecondaryIndicator = { label: string; value: string; path: string; icon?: ReactNode };

/**
 * F2 · Lote 3 — faixa "Hoje". Cada item vem de leituras que o Dashboard já faz (dashboard.alerts),
 * filtradas pelo perfil antes de chegar aqui. `value: null` = dado indisponível (nunca vira zero).
 */
export type TodayItem = { key: string; label: string; value: number | null; detail?: string; path: string; tone?: "attention" | "neutral" };

export function TodayStrip({ items, loading, navigate, dateLabel }: { items: TodayItem[]; loading: boolean; navigate: (path: string) => void; dateLabel: string }) {
  if (!items.length) return null;
  const pending = items.filter(item => (item.value ?? 0) > 0).length;
  return (
    <section aria-labelledby="dashboard-today" className="nexo-today rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:p-4">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="dashboard-today" className="flex items-center gap-2 text-base font-semibold"><CalendarClock aria-hidden="true" className="size-4 text-[var(--nx-brand-text,var(--accent-primary))]" />Hoje</h2>
        <p className="text-xs text-[var(--text-muted)]">{dateLabel}{loading ? " · atualizando…" : pending === 0 ? " · nada pendente" : ""}</p>
      </div>
      <ul className="mt-2.5 grid min-w-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {items.map(item => {
          const unavailable = item.value === null;
          const attention = !unavailable && (item.value ?? 0) > 0 && item.tone === "attention";
          return (
            <li key={item.key} className="min-w-0">
              <button type="button" onClick={() => navigate(item.path)} data-today={item.key} className={`flex min-h-11 w-full min-w-0 flex-col items-start rounded-xl border px-3 py-2 text-left transition hover:border-[var(--nx-brand-text,var(--accent-primary))] focus-visible:outline-2 focus-visible:outline-[var(--ring)] ${attention ? "border-[color-mix(in_srgb,var(--warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--warning)_8%,transparent)]" : "border-[var(--border-subtle)]"}`}>
                <strong className="text-xl font-bold leading-tight tabular-nums">{loading && unavailable ? "…" : unavailable ? "—" : item.value}</strong>
                <span className="text-[13px] leading-snug text-[var(--text-secondary)] [overflow-wrap:break-word]">{item.label}</span>
                {unavailable && !loading ? <span className="text-[11px] text-[var(--text-muted)]">Indisponível agora</span> : item.detail ? <span className="text-[11px] text-[var(--text-muted)]">{item.detail}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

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
  today,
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
  /** Faixa "Hoje" (substitui o banner institucional do V5). */
  today?: { items: TodayItem[]; loading: boolean; dateLabel: string };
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

      {/* F2 · Lote 3: no lugar do banner "Sua operação em um só lugar", o que importa hoje. */}
      {today ? <TodayStrip items={today.items} loading={today.loading} navigate={navigate} dateLabel={today.dateLabel} /> : null}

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
        {!empty && performanceEnabled ? <div className="min-w-0 lg:order-1"><PerformanceCard enabled={performanceEnabled} onOpenFinance={() => navigate("/finances")} /></div> : null}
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
