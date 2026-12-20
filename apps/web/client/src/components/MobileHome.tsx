import type { ReactNode } from "react";
import { ArrowRight, CalendarDays, CircleDollarSign, ClipboardList, UserPlus } from "lucide-react";
import { can, type Permission, type Role } from "@/lib/rbac";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import { Button } from "@/components/ui/button";

export type MobileSummaryItem = {
  label: string;
  value: string;
  path: string;
  icon?: ReactNode;
  context?: string;
  trend?: number | null;
};

/**
 * Mobile home of the legacy theme (VITE_PREMIUM_SKIN=false). The Premium skin renders the
 * Dashboard Original command center instead (components/dashboard/DashboardCommandCenter).
 */
export function MobileHome({
  role,
  name,
  summary,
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
  empty: boolean;
  loading: boolean;
  failed: boolean;
  partial: boolean;
  onRetry: () => void;
  navigate: (path: string) => void;
}) {
  const shortcuts: { label: string; path: string; permission: Permission; Icon: typeof UserPlus }[] = [
    { label: "Cadastrar cliente", path: "/customers?action=create", permission: "customers:create", Icon: UserPlus },
    { label: "Novo agendamento", path: "/appointments?action=create", permission: "appointments:create", Icon: CalendarDays },
    { label: "Nova O.S.", path: "/service-orders?action=create", permission: "orders:create", Icon: ClipboardList },
    { label: "Cobrar", path: "/finances?action=create", permission: "finance:update", Icon: CircleDollarSign },
  ];
  const entitlements = useCommercialEntitlements();
  const allowed = shortcuts.filter(item => role && can(role, item.permission) && commercialRouteAccess(item.path, entitlements).kind === "allow");
  const firstName = name?.trim().split(/\s+/)[0] ?? "";
  const displayName = firstName ? firstName.charAt(0).toLocaleUpperCase("pt-BR") + firstName.slice(1) : "";

  return (
    <div className="mobile-home space-y-3 md:hidden">
      <header className="pt-2">
        <h1 className="text-xl font-medium tracking-tight">Olá{displayName ? `, ${displayName}` : ""} <span aria-hidden="true">👋</span></h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">Acompanhe a operação da sua empresa.</p>
      </header>
      {loading ? <p role="status" className="py-4 text-sm text-[var(--text-muted)]">Carregando sua operação…</p> : null}
      {failed || partial ? (
        <div role="status" className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 text-sm">
          <p>{failed ? "Não foi possível atualizar a operação." : "Algumas informações estão indisponíveis. Os dados disponíveis continuam abaixo."}</p>
          <Button variant="outline" className="mt-2 min-h-11" onClick={onRetry}>Tentar novamente</Button>
        </div>
      ) : null}
      {!empty && summary.length > 0 ? (
        <section aria-label="Resumo da operação" className={`mobile-home-summary grid ${summary.length === 1 ? "grid-cols-1" : "grid-cols-2"} gap-3`}>
          <h2 className="col-span-full text-sm font-medium">Resumo empresarial</h2>
          {summary.map(item => {
            const hasTrend = typeof item.trend === "number" && Number.isFinite(item.trend);
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => navigate(item.path)}
                aria-label={`${item.label}: ${item.value}${hasTrend ? `. Variação: ${item.trend!.toLocaleString("pt-BR")}%` : ""}. Consultar`}
                className="flex min-h-28 min-w-0 flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
              >
                <span className="flex min-w-0 items-center gap-2 text-[13px] leading-tight text-[var(--text-secondary)]">
                  <span aria-hidden="true" className="shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]">{item.icon}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
                </span>
                <span className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <strong className="min-w-0 text-[22px] font-bold leading-tight tracking-tight tabular-nums break-normal">{item.value}</strong>
                  {hasTrend ? <span className="text-xs font-semibold tabular-nums text-[var(--text-secondary)]">{item.trend! > 0 ? "+" : ""}{item.trend!.toLocaleString("pt-BR")}%</span> : null}
                </span>
                <span aria-hidden="true" className="mt-auto flex items-center gap-1 pt-2 text-[11px] font-medium text-[var(--nx-brand-text,var(--accent-primary))]">Consultar <ArrowRight className="size-3.5" /></span>
              </button>
            );
          })}
        </section>
      ) : null}
      {!empty && allowed.length > 0 ? (
        <nav aria-label="Ações rápidas" className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
          <h2 className="col-span-full flex items-center gap-2 text-base font-semibold"><span aria-hidden="true" className="text-[var(--nx-brand-text,var(--accent-primary))]">+</span> Ações rápidas</h2>
          {allowed.map(({ label, path, Icon }) => (
            <button
              type="button"
              key={path}
              onClick={() => navigate(path)}
              aria-label={label}
              className="flex min-h-12 min-w-0 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            >
              <Icon aria-hidden="true" className="size-5 shrink-0 text-[var(--text-secondary)]" />
              <span className="min-w-0 flex-1 break-words leading-tight">{label}</span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
