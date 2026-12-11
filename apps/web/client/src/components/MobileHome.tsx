import type { ReactNode } from "react";
import {
  ArrowRight,
  CalendarDays,
  CircleDollarSign,
  ClipboardList,
  UserPlus,
} from "lucide-react";
import { can, type Permission, type Role } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";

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
  summary: { label: string; value: string; path: string; icon?: ReactNode; context?: string; trend?: number | null }[];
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
  const allowed = shortcuts.filter(item => role && can(role, item.permission));
  return (
    <div className="mobile-home space-y-5 md:hidden">
      <header className="pt-2">
        <h1 className="text-2xl font-medium tracking-tight">Olá{name ? `, ${name.trim().split(/\s+/)[0]}` : ""} <span aria-hidden="true">👋</span></h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">Acompanhe a operação da sua empresa.</p>
      </header>
      {premiumSkin ? (
        <section className="relative isolate overflow-hidden rounded-xl border border-[var(--border-subtle)] p-4" style={{ backgroundImage: "linear-gradient(120deg, var(--surface-primary), var(--accent-soft))" }}>
          <svg aria-hidden="true" viewBox="0 0 180 100" className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-1/2 opacity-40" fill="none" stroke="var(--nx-brand-text,var(--accent-primary))" strokeWidth="1.5"><path d="M0 100 Q80 0 180 0 M32 100 Q110 0 180 15 M64 100 Q135 15 180 32" /></svg>
          <div className="flex items-center gap-3"><span aria-hidden="true" className="shrink-0 border-r border-[var(--border-subtle)] pr-3 text-4xl font-black tracking-tight text-[var(--nx-brand-text,var(--accent-primary))]">N</span><div className="min-w-0"><h2 className="text-xl font-medium leading-tight">Sua operação <span className="text-[var(--nx-brand-text,var(--accent-primary))]">em um só lugar</span></h2><p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">Vendas, financeiro, estoque, serviços e clientes, integrados de ponta a ponta.</p></div></div>
        </section>
      ) : null}
      {loading ? (
        <p role="status" className="py-4 text-sm text-[var(--text-muted)]">
          Carregando sua operação…
        </p>
      ) : null}
      {failed || partial ? (
        <div
          role="status"
          className="rounded-xl border border-[var(--border-subtle)] p-3 text-sm"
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
      {!empty && summary.length > 0 ? (
        <section
          aria-label="Resumo da operação"
          className={`mobile-home-summary grid ${summary.length === 1 ? "grid-cols-1" : "grid-cols-2"} gap-2`}
        >
          <h2 className="col-span-full text-base font-semibold">Resumo empresarial</h2>
          {summary.map(item => (
            <button
              key={item.label}
              type="button"
              onClick={() => navigate(item.path)}
              className="min-h-28 min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 text-left [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            >
              <span className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]">{item.icon}</span>
                <span className="min-w-0">{item.label}</span>
              </span>
              <strong className="mt-3 block break-words text-xl font-semibold tracking-tight tabular-nums">
                {item.value}
              </strong>
              {typeof item.trend === "number" && Number.isFinite(item.trend) ? <span className="mt-2 inline-block rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] tabular-nums">{item.trend > 0 ? "↑ +" : item.trend < 0 ? "↓ " : ""}{item.trend.toLocaleString("pt-BR")}%</span> : null}
              {item.context ? <span className="mt-2 block text-xs leading-relaxed text-[var(--text-secondary)]">{item.context}</span> : null}
              <span className="mt-2 inline-flex items-center gap-1 text-xs text-[var(--nx-brand-text,var(--accent-primary))]">
                Consultar <ArrowRight className="h-3 w-3" />
              </span>
            </button>
          ))}
        </section>
      ) : null}
      {!empty && allowed.length > 0 ? (
        <nav aria-label="Ações rápidas" className="grid grid-cols-2 gap-2">
          <h2 className="col-span-full text-base font-semibold">Ações rápidas</h2>
          {allowed.map(({ label, path, Icon }) => (
            <button
              type="button"
              key={path}
              onClick={() => navigate(path)}
              className="flex min-h-11 min-w-0 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            >
              <span className="grid size-7 shrink-0 place-items-center text-[var(--nx-brand-text,var(--accent-primary))]">
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1 break-words">{label}</span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
