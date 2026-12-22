import { Link } from "wouter";
import { BriefcaseBusiness, Package } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";

/**
 * F2 · Lote 5 — o catálogo tem duas partes: serviços (orçamentos e O.S.) e produtos (estoque e PDV).
 * A troca só aparece para quem acessa as duas; cada ação continua na sua própria página.
 */
export function CatalogSwitch({ current }: { current: "services" | "products" }) {
  const { role } = useAuth();
  if (!role || !can(role, "catalog:read") || !can(role, "inventory:manage")) return null;
  const items = [
    { key: "services", label: "Serviços", detail: "orçamentos e O.S.", href: "/service-catalog", Icon: BriefcaseBusiness },
    { key: "products", label: "Produtos", detail: "estoque e PDV", href: "/inventory", Icon: Package },
  ] as const;
  return (
    <nav aria-label="Partes do catálogo" data-catalog-switch className="grid min-w-0 grid-cols-2 gap-1 rounded-xl border border-[var(--border-subtle)] p-1 sm:inline-grid sm:w-auto sm:justify-self-start">
      {items.map(({ key, label, detail, href, Icon }) => (
        <Link key={key} href={href} aria-current={current === key ? "page" : undefined}
          className={cn("flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]", current === key ? "bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]")}>
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 truncate">{label}<span className="hidden font-normal text-[var(--text-secondary)] md:inline"> · {detail}</span></span>
        </Link>
      ))}
    </nav>
  );
}
