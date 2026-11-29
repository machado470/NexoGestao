import type { ReactNode } from "react";
import { MobileUpcomingAppointment } from "@/components/MobileUpcomingAppointment";
import { useIsMobile } from "@/hooks/useMobile";
import {
  ArrowRight,
  CalendarDays,
  CircleDollarSign,
  ClipboardList,
  UserPlus,
} from "lucide-react";
import { can, type Permission, type Role } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { Button } from "@/components/ui/button";

export function MobileHome({
  role,
  name,
  summary,
  operationalQueue,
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
  operationalQueue?: ReactNode;
  empty: boolean;
  loading: boolean;
  failed: boolean;
  partial: boolean;
  onRetry: () => void;
  navigate: (path: string) => void;
}) {
  const isMobile = useIsMobile();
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
      {!empty && !failed ? operationalQueue : null}
      {isMobile ? <MobileUpcomingAppointment navigate={navigate} /> : null}
      <details className="border-t border-[var(--border-subtle)] pt-4">
        <summary className="min-h-11 text-sm font-medium">
          Mais áreas da operação
        </summary>
        <div className="grid grid-cols-2 gap-2 pt-2">
          {[
            { label: "Ordens de serviço", path: "/service-orders" },
            { label: "Calendário", path: "/calendar" },
            { label: "Timeline", path: "/timeline" },
            { label: "Governança", path: "/governance" },
          ]
            .filter(item => canVisitMobileRoute(role, item.path))
            .map(item => (
              <Button
                key={item.path}
                variant="outline"
                className="min-h-11 whitespace-normal"
                onClick={() => navigate(item.path)}
              >
                {item.label}
              </Button>
            ))}
        </div>
      </details>
    </div>
  );
}
