import type { ReactNode } from "react";
import {
  ArrowRight,
  CalendarDays,
  CircleDollarSign,
  ClipboardList,
  UserPlus,
  ShoppingCart,
  Package,
} from "lucide-react";
import { can, type Permission, type Role } from "@/lib/rbac";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import { Button } from "@/components/ui/button";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";

export type MobileSummaryItem = { label: string; value: string; path: string; icon?: ReactNode; context?: string; trend?: number | null; series?: number[]; color?: string };

function Sparkline({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2 || values.some(value => !Number.isFinite(value))) return null;
  const low = Math.min(...values), high = Math.max(...values);
  const points = values.map((value, index) => [index * 76 / (values.length - 1), high === low ? 26 : 29 - (value - low) / (high - low) * 24]);
  const line = points.map(([x, y], index) => `${index ? "L" : "M"}${x} ${y}`).join(" ");
  return <svg aria-hidden="true" viewBox="0 0 76 32" className="pointer-events-none absolute bottom-0 right-0 h-8 w-[40%] opacity-80" preserveAspectRatio="none"><path d={line + " V32 H0 Z"} fill={color} opacity={high === low ? 0 : 0.1} /><path d={line} stroke={color} fill="none" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" /></svg>;
}

export function MobileHome({
  role,
  name,
  summary,
  primarySummary,
  performance,
  greetingInShell = false,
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
  greetingInShell?: boolean;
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
  const tones: Record<string, string> = { "Recebido na semana": "#b990ef", "O.S. em aberto": "var(--success)", "Clientes": "var(--info)", "Agendamentos de hoje": "var(--accent-primary)" };
  const firstName = name?.trim().split(/\s+/)[0] ?? "";
  const displayName = firstName ? firstName.charAt(0).toLocaleUpperCase("pt-BR") + firstName.slice(1) : "";
  return (
    <div className="mobile-home space-y-3 md:hidden">
      {!greetingInShell ? <header className="pt-2">
        <h1 className="text-xl font-medium tracking-tight">Olá{displayName ? `, ${displayName}` : ""} <span aria-hidden="true">👋</span></h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">Acompanhe a operação da sua empresa.</p>
      </header> : null}
      {premiumSkin ? (
        <section className="relative isolate overflow-hidden rounded-xl border border-[var(--border-subtle)] p-3.5" style={{ backgroundImage: "radial-gradient(ellipse at 100% 120%, color-mix(in srgb, var(--accent-primary) 24%, transparent), transparent 70%), linear-gradient(120deg, var(--surface-elevated), var(--surface-base))" }}>
          <svg aria-hidden="true" viewBox="0 0 180 100" className="pointer-events-none absolute inset-y-0 right-0 -z-10 h-full w-1/3 opacity-15" fill="none" stroke="var(--nx-brand-text,var(--accent-primary))" strokeWidth="1.5"><path d="M0 100 Q80 0 180 0 M32 100 Q110 0 180 15 M64 100 Q135 15 180 32" /></svg>
          <div className="flex items-center gap-3"><span aria-hidden="true" className="shrink-0 border-r border-[var(--border-subtle)] pr-3 text-4xl font-black tracking-tight text-[var(--nx-brand-text,var(--accent-primary))]">N</span><div className="min-w-0"><h2 className="text-base font-medium leading-tight tracking-tight sm:text-lg">Sua operação <span className="text-[var(--nx-brand-text,var(--accent-primary))]">em um só lugar</span></h2><p className="mt-1.5 text-xs leading-snug text-[var(--text-secondary)]">Vendas, financeiro, estoque, serviços e clientes, integrados de ponta a ponta.</p></div></div>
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
      {!empty && (summary.length > 0 || primary.length > 0) ? (
        <section
          aria-label="Resumo da operação"
          className={`mobile-home-summary grid ${primary.length === 1 ? "grid-cols-1" : "grid-cols-2"} gap-2`}
        >
          <h2 className={premiumSkin ? "sr-only" : "col-span-full text-sm font-medium"}>Resumo empresarial</h2>
          {primary.map(item => (
            <button
              key={item.label}
              type="button"
              onClick={() => navigate(item.path)}
              aria-label={item.label + ": " + item.value + (typeof item.trend === "number" && Number.isFinite(item.trend) ? ". Variação: " + item.trend.toLocaleString("pt-BR") + "%" : "") + ". Consultar"}
              className="relative isolate flex min-w-0 flex-col items-start justify-between gap-2 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 text-left focus-visible:outline-2 focus-visible:outline-[var(--ring)]" style={{ minHeight: "100px", backgroundImage: "linear-gradient(145deg, color-mix(in srgb, var(--surface-elevated) 94%, var(--info) 6%), var(--surface-elevated))" }}
            >
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <span className="grid size-7 shrink-0 place-items-center rounded-full" style={{ color: item.color ?? tones[item.label] ?? "var(--accent-primary)", backgroundColor: `color-mix(in srgb, ${item.color ?? tones[item.label] ?? "var(--accent-primary)"} 15%, transparent)` }}>{item.icon}</span>
                <span className="min-w-0">{item.label}</span>
              </span>
              <strong className="relative z-10 block max-w-full break-words text-xl font-semibold tracking-tight tabular-nums">
                {item.value}
              </strong>
              <span className="relative z-10 flex w-full flex-wrap items-center gap-1">
                {typeof item.trend === "number" && Number.isFinite(item.trend) ? <span className="inline-block rounded-full px-1.5 py-0.5 text-[10px] tabular-nums" style={{ color: item.trend > 0 ? "var(--success)" : item.trend < 0 ? "var(--danger)" : "var(--text-secondary)", backgroundColor: `color-mix(in srgb, ${item.trend > 0 ? "var(--success)" : item.trend < 0 ? "var(--danger)" : "var(--text-secondary)"} 13%, transparent)` }}>{item.trend > 0 ? "↑ +" : item.trend < 0 ? "↓ " : ""}{item.trend.toLocaleString("pt-BR")}%</span> : <span className="text-[10px] text-[var(--text-muted)]">Consultar</span>}
                {!item.series || item.series.length < 2 ? <ArrowRight aria-hidden="true" className="ml-auto size-3.5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" /> : null}
              </span>
              {item.series ? <Sparkline values={item.series} color={item.color ?? tones[item.label] ?? "var(--accent-primary)"} /> : null}
            </button>
          ))}

        </section>
      ) : null}
      {premiumSkin ? performance : null}
      {!empty && actions.length > 0 ? (
        <nav aria-label="Ações rápidas" className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
          <h2 className="col-span-full flex items-center gap-2 text-base font-semibold"><span aria-hidden="true" className="text-[var(--nx-brand-text,var(--accent-primary))]">+</span> Ações rápidas</h2>
          {actions.map(({ label, path, Icon }) => (
            <button
              type="button"
              key={path}
              onClick={() => navigate(path)}
              aria-label={label}
              className={`flex min-h-11 min-w-0 items-center gap-2 rounded-lg border px-2 py-2 text-left text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--ring)] ${label === "Nova venda" ? "border-[var(--accent-primary)]/50 bg-[var(--accent-soft)]" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]"}`}
            >
              <span className="grid size-5 shrink-0 place-items-center text-[var(--nx-brand-text,var(--accent-primary))]">
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">{premiumSkin ? compactLabels[label] ?? label : label}</span>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
            </button>
          ))}
        </nav>
      ) : null}
          {secondary.length > 0 ? <div className="rounded-lg border border-[var(--border-subtle)] px-2.5"><p className="pt-2 text-[10px] font-medium text-[var(--text-secondary)]">Outros indicadores e riscos</p><div className="divide-y divide-[var(--border-subtle)]">{secondary.map(item => <button key={item.label} type="button" onClick={() => navigate(item.path)} className="flex min-h-11 w-full items-center gap-2 py-2 text-left text-xs"><span className="text-[var(--nx-brand-text,var(--accent-primary))]">{item.icon}</span><span className="min-w-0 flex-1">{item.label}</span><strong className="tabular-nums">{item.value}</strong><ArrowRight aria-hidden="true" className="size-3 shrink-0" /></button>)}</div></div> : null}
    </div>
  );
}
