import { Link } from "wouter";
import { useAuth } from "@/contexts/AuthContext";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import { canAny, type Permission } from "@/lib/rbac";

// Financeiro V9: navegação interna comum, sem mover as fronteiras de autorização
// nem montar consultas de uma área enquanto outra está aberta.
const FINANCE_AREAS: readonly { path: string; label: string; permission: Permission }[] = [
  { path: "/finances", label: "Geral e operações", permission: "finance:read" },
  { path: "/financial-health", label: "Saúde financeira", permission: "financial-health:read" },
  { path: "/financial-ledger", label: "Conciliação", permission: "finance:read" },
];

export function FinanceAreaNavigation({ current }: { current: string }) {
  const { role } = useAuth();
  const entitlements = useCommercialEntitlements();
  const areas = role ? FINANCE_AREAS.filter(area =>
    canAny(role, [area.permission]) &&
    commercialRouteAccess(area.path, entitlements).kind === "allow"
  ) : [];

  return (
    <nav aria-label="Central Financeira" className="mb-3 min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 sm:p-3">
      <p className="text-sm font-semibold">Central financeira</p>
      <ul className="mt-2 grid auto-cols-fr grid-flow-col gap-1">
        {areas.map(area => (
          <li key={area.path} className="min-w-0">
            {current === area.path ? (
              <span aria-current="page" className="flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--accent-primary)] bg-[var(--accent-soft)] px-1.5 text-center text-xs font-semibold sm:text-sm">
                {area.label}
              </span>
            ) : (
              <Link href={area.path} className="flex min-h-11 w-full items-center justify-center rounded-lg border border-[var(--border-subtle)] px-1.5 text-center text-xs font-medium hover:bg-[var(--accent-soft)] sm:text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]">
                {area.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

