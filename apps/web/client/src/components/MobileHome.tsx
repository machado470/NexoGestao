import type { CSSProperties, ReactNode } from "react";
import {
  ArrowRight,
  CalendarDays,
  CircleDollarSign,
  ClipboardList,
  UserPlus,
  ShoppingCart,
  Package,
  Zap,
} from "lucide-react";
import { can, type Permission, type Role } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import { Button } from "@/components/ui/button";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { Sparkline, isDrawableSeries } from "@/components/dashboard/DashboardCharts";

export type MobileSummaryTone = "orange" | "purple" | "green" | "blue";
export type MobileSummaryItem = {
  label: string;
  value: string;
  path: string;
  icon?: ReactNode;
  context?: string;
  trend?: number | null;
  /** Comparison base shown next to a real trend ("vs. semana anterior"). */
  trendBase?: string;
  /** Neutral pill shown when no comparable trend exists ("hoje", "este mês"). */
  badge?: string;
  /** "danger" when the badge reports a problem (e.g. overdue orders). */
  badgeTone?: "danger";
  series?: number[];
  /** Real proportion drawn instead of a sparkline (e.g. overdue / open). */
  meter?: { value: number; total: number };
  color?: string;
  tone?: MobileSummaryTone;
};

export const summaryToneColor: Record<MobileSummaryTone, string> = {
  orange: "var(--nx-brand-text, var(--accent-primary))",
  purple: "var(--dash-purple, #b990ef)",
  green: "var(--success)",
  blue: "var(--info)",
};

/** Greeting by the device's local hour; the name comes from the session. */
export function dashboardGreeting(date: Date = new Date()) {
  const hour = date.getHours();
  return hour < 5 ? "Boa noite" : hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
}

function itemColor(item: MobileSummaryItem, fallback: string) {
  return item.color ?? (item.tone ? summaryToneColor[item.tone] : fallback);
}

function KpiCard({ item, color, onOpen, wide = false }: { item: MobileSummaryItem; color: string; onOpen: () => void; wide?: boolean }) {
  const unavailable = item.value === "Indisponível" || item.value === "…" || item.value === "Não informado";
  const hasTrend = typeof item.trend === "number" && Number.isFinite(item.trend);
  const trendColor = !hasTrend ? color : item.trend! < 0 ? "var(--danger)" : item.trend! > 0 ? color : "var(--text-secondary)";
  const badgeColor = item.badgeTone === "danger" ? "var(--danger)" : color;
  const meter = item.meter && item.meter.total > 0 ? Math.min(1, Math.max(0, item.meter.value / item.meter.total)) : null;
  const tint = { "--kpi": color } as CSSProperties;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={item.label + ": " + item.value + (hasTrend ? ". Variação: " + item.trend!.toLocaleString("pt-BR") + "%" : "") + (item.badge ? ". " + item.badge : "") + ". Consultar"}
      style={tint}
      className={`nexo-dash-kpi ${wide ? "col-span-2 lg:col-span-1" : ""} relative isolate flex min-h-[148px] min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3.5 text-left transition-colors hover:border-[color-mix(in_srgb,var(--kpi)_45%,var(--border-subtle))] focus-visible:outline-2 focus-visible:outline-[var(--ring)] sm:min-h-[156px]`}
    >
      <span className="flex min-h-9 min-w-0 items-center gap-2 text-[13px] leading-tight text-[var(--text-secondary)] sm:text-sm">
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center [&_svg]:size-[22px] [&_svg]:stroke-[1.6]" style={{ color }}>{item.icon}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
      </span>
      <span className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <strong className={`min-w-0 max-w-full font-bold leading-tight tracking-tight tabular-nums text-[var(--text-primary)] break-normal ${item.value.length > 9 ? "text-[18px] min-[380px]:text-[20px] sm:text-[22px]" : "text-[22px] min-[380px]:text-[26px]"}`}>{item.value}</strong>
        {hasTrend ? (
          <span className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums" style={{ color: trendColor, backgroundColor: `color-mix(in srgb, ${trendColor} 16%, transparent)` }}>
            {item.trend! > 0 ? "+" : ""}{item.trend!.toLocaleString("pt-BR")}%
          </span>
        ) : item.badge && !unavailable ? (
          <span className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ color: badgeColor, backgroundColor: `color-mix(in srgb, ${badgeColor} 14%, transparent)` }}>{item.badge}</span>
        ) : null}
      </span>
      {hasTrend && item.trendBase ? <span className="mt-1 text-[11px] text-[var(--text-muted)]">{item.trendBase}</span> : null}
      <span aria-hidden="true" className="mt-auto block pt-2">
        {isDrawableSeries(item.series) ? (
          <Sparkline values={item.series} color={color} className="-mx-3.5 -mb-3.5 block h-11 w-[calc(100%+1.75rem)]" />
        ) : meter !== null ? (
          <span className="block h-1.5 overflow-hidden rounded-full bg-[var(--surface-elevated)]">
            <span className="block h-full rounded-full" style={{ width: `${Math.max(meter > 0 ? 4 : 0, meter * 100)}%`, backgroundColor: "var(--danger)" }} />
          </span>
        ) : (
          <span className="flex items-center gap-1 text-[11px] font-medium text-[var(--nx-brand-text,var(--accent-primary))]">Consultar <ArrowRight className="size-3.5" /></span>
        )}
      </span>
    </button>
  );
}

export function MobileHome({
  role,
  name,
  summary,
  primarySummary,
  performance,
  alerts,
  overview,
  assistant,
  notice,
  empty,
  loading,
  failed,
  partial,
  onRetry,
  navigate,
}: {
  role: Role | null;
  name?: string;
  summary: MobileSummaryItem[];
  primarySummary?: MobileSummaryItem[];
  performance?: ReactNode;
  alerts?: ReactNode;
  overview?: ReactNode;
  assistant?: ReactNode;
  /** Authority notices that qualify the visible numbers (§30). */
  notice?: string;
  empty: boolean;
  loading: boolean;
  failed: boolean;
  partial: boolean;
  onRetry: () => void;
  navigate: (path: string) => void;
}) {
  const shortcuts: {
    label: string;
    path: string;
    permission: Permission;
    Icon: typeof UserPlus;
  }[] = [
    {
      label: "Cadastrar cliente",
      path: "/customers?action=create",
      permission: "customers:create",
      Icon: UserPlus,
    },
    {
      label: "Novo agendamento",
      path: "/appointments?action=create",
      permission: "appointments:create",
      Icon: CalendarDays,
    },
    {
      label: "Nova O.S.",
      path: "/service-orders?action=create",
      permission: "orders:create",
      Icon: ClipboardList,
    },
    {
      label: "Cobrar",
      path: "/finances?action=create",
      permission: "finance:update",
      Icon: CircleDollarSign,
    },
  ];
  const premiumSkin = isPremiumSkinEnabled();
  const entitlements = useCommercialEntitlements();
  const allowed = shortcuts.filter(item => role && can(role, item.permission) && commercialRouteAccess(item.path, entitlements).kind === "allow");
  const canOpen = (path: string) => canVisitMobileRoute(role, path) && commercialRouteAccess(path, entitlements).kind === "allow";
  const featuredActions = [
    ...(canOpen("/pos") ? [{ label: "Nova venda", path: "/pos", Icon: ShoppingCart }] : []),
    ...allowed.filter(item => item.path.startsWith("/customers") || item.path.startsWith("/service-orders")),
    ...(canOpen("/inventory") ? [{ label: "Consultar estoque", path: "/inventory", Icon: Package }] : []),
    ...allowed.filter(item => !item.path.startsWith("/customers") && !item.path.startsWith("/service-orders")),
  ];
  const actions = premiumSkin ? featuredActions : allowed;
  const compactLabels: Record<string, string> = { "Cadastrar cliente": "Novo cliente", "Novo agendamento": "Agendar", "Nova O.S.": "Nova O.S.", "Cobrar": "Cobrar" };
  const primaryOrder = ["Recebido na semana", "O.S. em aberto", "Clientes", "Agendamentos de hoje"];
  const primary = premiumSkin ? primarySummary ?? summary.filter(item => primaryOrder.includes(item.label)).sort((a, b) => primaryOrder.indexOf(a.label) - primaryOrder.indexOf(b.label)) : summary;
  const secondary = premiumSkin && !empty ? summary.filter(item => !primary.some(main => main.label === item.label || (main.label === "Clientes ativos" && item.label === "Clientes"))) : [];
  const tones: Record<string, string> = { "Recebido na semana": summaryToneColor.purple, "O.S. em aberto": "var(--success)", "Clientes": "var(--info)", "Agendamentos de hoje": "var(--accent-primary)" };
  const firstName = name?.trim().split(/\s+/)[0] ?? "";
  const displayName = firstName ? firstName.charAt(0).toLocaleUpperCase("pt-BR") + firstName.slice(1) : "";

  const statusBlock = (
    <>
      {loading ? (
        <p role="status" className="py-4 text-sm text-[var(--text-muted)]">
          Carregando sua operação…
        </p>
      ) : null}
      {failed || partial ? (
        <div
          role="status"
          className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-sm"
        >
          <p>
            {failed
              ? "Não foi possível atualizar a operação."
              : "Algumas informações estão indisponíveis. Os dados disponíveis continuam abaixo."}
          </p>
          <Button variant="outline" className="mt-2 min-h-11" onClick={onRetry}>
            Tentar novamente
          </Button>
        </div>
      ) : null}
      {notice ? <p role="note" className="rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">{notice}</p> : null}
    </>
  );

  const summaryGrid = !empty && (summary.length > 0 || primary.length > 0) ? (
    <section
      aria-label="Resumo da operação"
      className={`mobile-home-summary grid ${primary.length === 1 ? "grid-cols-1" : "grid-cols-2"} gap-3 ${premiumSkin && primary.length >= 4 ? "lg:grid-cols-4" : premiumSkin && primary.length === 3 ? "lg:grid-cols-3" : ""}`}
    >
      <h2 className={premiumSkin ? "sr-only" : "col-span-full text-sm font-medium"}>Resumo empresarial</h2>
      {primary.map((item, index) => (
        <KpiCard key={item.label} wide={primary.length > 1 && primary.length % 2 === 1 && index === primary.length - 1} item={item} color={itemColor(item, tones[item.label] ?? "var(--accent-primary)")} onOpen={() => navigate(item.path)} />
      ))}
    </section>
  ) : null;

  const actionButtons = actions.map(({ label, path, Icon }, index) => (
    <button
      type="button"
      key={path}
      onClick={() => navigate(path)}
      aria-label={label}
      className={`flex min-h-12 min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-[13px] font-medium min-[380px]:gap-2.5 min-[380px]:px-3 min-[380px]:text-sm transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)] ${premiumSkin && index === 0 ? "border-[color-mix(in_srgb,var(--accent-primary)_70%,transparent)] bg-[color-mix(in_srgb,var(--accent-primary)_16%,var(--surface-primary))] text-[var(--text-primary)]" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-[var(--nx-line-strong,var(--border-subtle))]"}`}
    >
      <span className={`grid size-6 shrink-0 place-items-center ${premiumSkin && index === 0 ? "text-[var(--nx-brand-text,var(--accent-primary))]" : "text-[var(--text-secondary)]"}`}>
        <Icon className="size-5 stroke-[1.6]" />
      </span>
      <span className="min-w-0 flex-1 break-words leading-tight">{premiumSkin ? compactLabels[label] ?? label : label}</span>
      {!premiumSkin ? <ArrowRight aria-hidden="true" className="size-4 shrink-0" /> : null}
    </button>
  ));

  const secondaryList = secondary.length > 0 ? (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3.5 py-1">
      <p className="pt-2.5 text-xs font-medium text-[var(--text-secondary)]">Outros indicadores e riscos</p>
      <div className="grid divide-y divide-[var(--border-subtle)] lg:grid-cols-2 lg:gap-x-6 lg:divide-y-0">
        {secondary.map(item => <button key={item.label} type="button" onClick={() => navigate(item.path)} className="flex min-h-11 w-full min-w-0 items-center gap-2.5 py-2 text-left text-sm lg:border-b lg:border-[var(--border-subtle)]"><span className="shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]">{item.icon}</span><span className="min-w-0 flex-1 text-[var(--text-secondary)]">{item.label}</span><strong className="shrink-0 tabular-nums">{item.value}</strong><ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--text-muted)]" /></button>)}
      </div>
    </div>
  ) : null;

  if (!premiumSkin) {
    return (
      <div className="mobile-home space-y-3 md:hidden">
        <header className="pt-2">
          <h1 className="text-xl font-medium tracking-tight">Olá{displayName ? `, ${displayName}` : ""} <span aria-hidden="true">👋</span></h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">Acompanhe a operação da sua empresa.</p>
        </header>
        {statusBlock}
        {summaryGrid}
        {!empty && actions.length > 0 ? (
          <nav aria-label="Ações rápidas" className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
            <h2 className="col-span-full flex items-center gap-2 text-base font-semibold"><span aria-hidden="true" className="text-[var(--nx-brand-text,var(--accent-primary))]">+</span> Ações rápidas</h2>
            {actionButtons}
          </nav>
        ) : null}
      </div>
    );
  }

  return (
    <div className="nexo-dash mobile-home flex min-w-0 flex-col gap-3 md:gap-4">
      <header className="nexo-dashboard-greeting min-w-0 pt-1">
        <h1 className="text-[26px] font-bold leading-tight tracking-tight text-[var(--text-primary)] min-[380px]:text-[28px] lg:text-[32px]">
          {dashboardGreeting()}{displayName ? <>, <span className="text-[var(--nx-brand-text,var(--accent-primary))]">{displayName}</span></> : null} <span aria-hidden="true">👋</span>
        </h1>
        <p className="mt-1 text-[15px] leading-snug text-[var(--text-secondary)] sm:text-base">Acompanhe a operação da sua empresa em tempo real.</p>
      </header>

      <section aria-label="NexoGestão" className="nexo-dash-hero relative isolate overflow-hidden rounded-2xl border border-[var(--border-subtle)] px-4 py-4 sm:px-5 sm:py-5">
        <svg aria-hidden="true" viewBox="0 0 200 120" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-[45%]" fill="none">
          <path d="M60 120 C120 110 150 80 200 20" stroke="var(--accent-primary)" strokeOpacity="0.35" strokeWidth="1.2" />
          <path d="M100 120 C150 105 175 80 200 55" stroke="var(--accent-primary)" strokeOpacity="0.25" strokeWidth="1.2" />
        </svg>
        <div className="flex min-w-0 items-center gap-3.5">
          <span aria-hidden="true" className="nexo-dash-monogram shrink-0 select-none border-r border-[var(--border-subtle)] pr-4 text-[46px] font-black italic leading-none tracking-tighter text-[var(--nx-brand-text,var(--accent-primary))] sm:text-6xl">N</span>
          <div className="min-w-0">
            <h2 className="text-base font-bold leading-tight tracking-tight text-[var(--text-primary)] min-[380px]:text-[17px] sm:text-xl">Sua operação em um só lugar</h2>
            <p className="mt-1.5 text-[13px] leading-snug text-[var(--text-secondary)] min-[380px]:text-sm">Vendas, financeiro, estoque, serviços e clientes, integrados de ponta a ponta.</p>
          </div>
        </div>
      </section>

      {statusBlock}
      {summaryGrid}

      {!empty ? (
        <div className="grid min-w-0 items-start gap-3 md:gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:items-stretch">
          {performance ? <div className="min-w-0">{performance}</div> : null}
          <div className={`grid min-w-0 content-start gap-3 md:gap-4 ${performance ? "" : "lg:col-span-2 lg:grid-cols-2"}`}>
            {actions.length > 0 ? (
              <nav aria-label="Ações rápidas" className="min-w-0">
                <DashboardCard title="Ações rápidas" icon={<Zap />}>
                  <div className="grid grid-cols-2 gap-2.5">{actionButtons}</div>
                </DashboardCard>
              </nav>
            ) : null}
            {alerts}
          </div>
        </div>
      ) : null}

      {overview || assistant ? (
        <div className={`grid min-w-0 items-start gap-3 md:gap-4 ${overview && assistant ? "lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]" : ""}`}>
          {overview ? <div className="min-w-0">{overview}</div> : null}
          {assistant ? <div className="min-w-0">{assistant}</div> : null}
        </div>
      ) : null}

      {secondaryList}
    </div>
  );
}
