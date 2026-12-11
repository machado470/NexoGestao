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
  summary: { label: string; value: string; path: string; icon?: ReactNode }[];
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
        <p className="text-sm text-[var(--text-muted)]">
          Olá{name ? `, ${name.split(" ")[0]}` : ""}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          Operação de hoje
        </h1>
      </header>
      {premiumSkin ? (
        <section className="relative isolate overflow-hidden rounded-xl border border-[var(--border-subtle)] p-4" style={{ backgroundImage: "linear-gradient(120deg, var(--surface-primary), var(--accent-soft))" }}>
          <svg aria-hidden="true" viewBox="0 0 180 100" className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-1/2 opacity-40" fill="none" stroke="var(--nx-brand-text,var(--accent-primary))" strokeWidth="1.5"><path d="M0 100 Q80 0 180 0 M32 100 Q110 0 180 15 M64 100 Q135 15 180 32" /></svg>
          <p className="text-[10px] font-semibold tracking-widest text-[var(--nx-brand-text,var(--accent-primary))]">NEXOGESTÃO</p>
          <h2 className="mt-1 max-w-[15rem] text-xl font-semibold leading-tight">Sua operação em um só lugar<span className="text-[var(--nx-brand-text,var(--accent-primary))]">.</span></h2>
          <p className="mt-2 max-w-[15rem] text-xs text-[var(--text-secondary)]">Conecte pessoas, processos e resultados.</p>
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
              className="min-h-16 min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 text-left [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            >
              <span className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                {item.icon}
                {item.label}
              </span>
              <strong className="mt-1 block break-words text-base font-semibold tabular-nums">
                {item.value}
              </strong>
              <span className="mt-1 inline-flex items-center gap-1 text-xs text-[var(--nx-brand-text,var(--accent-primary))]">
                Consultar <ArrowRight className="h-3 w-3" />
              </span>
            </button>
          ))}
        </section>
      ) : null}
      {!empty && allowed.length > 0 ? (
        <nav aria-label="Ações rápidas" className="grid gap-2">
          <h2 className="text-base font-semibold">Ferramentas</h2>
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
