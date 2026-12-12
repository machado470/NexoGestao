import { useState } from "react";
import { ChevronDown, BarChart3, CircleDollarSign, Package, ShoppingCart, UsersRound } from "lucide-react";
import { Link } from "wouter";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AppPageErrorState, AppPageLoadingState, AppSectionBlock } from "@/components/internal-page-system";
import { DashboardHistoryCharts } from "@/components/DashboardHistoryCharts";
import { trpc } from "@/lib/trpc";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements, useModuleAvailable } from "@/lib/commercial-module-gate";
import { describeNavigationRoute, isNavigationItemVisible } from "@/lib/commercial-navigation";
import type { Role } from "@/lib/rbac";

type Tab = "sales" | "finance" | "stock" | "customers";
const tabDefinitions = [
  { id: "sales", label: "Vendas", icon: ShoppingCart, route: "/sales-orders" },
  { id: "finance", label: "Financeiro", icon: CircleDollarSign, route: "/finances" },
  { id: "stock", label: "Estoque", icon: Package, route: "/inventory" },
  { id: "customers", label: "Clientes", icon: UsersRound, route: "/customers" },
] as const;

function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("pt-BR") : "Indisponível";
}
function money(cents: number, currency: string) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(cents / 100);
}
function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 sm:p-4">
    <p className="text-xs text-[var(--text-secondary)]">{label}</p>
    <strong className="mt-2 block break-words text-base font-semibold tracking-tight tabular-nums sm:text-2xl">{value}</strong>
  </div>;
}
const metricGrid = "grid min-w-0 grid-cols-2 gap-2 sm:gap-3";
const detailLink = "inline-flex min-h-11 items-center text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline underline-offset-4";

/** Approved overview, using existing authoritative reads only. */
export function DashboardOverview({ role, metrics, loading, error, onRetry }: {
  role: Role | null;
  metrics: Record<string, unknown>;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
}) {
  const [preferred, setPreferred] = useState<Tab>("sales");
  const [month, setMonth] = useState("");
  const monthOptions = Array.from({ length: 12 }, (_, index) => {
    const now = new Date();
    const date = new Date(now.getFullYear(), now.getMonth() - index - 1, 1, 12);
    return { value: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`, label: new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric" }).format(date) };
  });
  const stockAvailable = useModuleAvailable("estoque_produtos");
  const insightsAvailable = useModuleAvailable("inteligencia_empresarial");
  const entitlements = useCommercialEntitlements();
  const tabs = tabDefinitions.filter(tab => isNavigationItemVisible(canVisitMobileRoute(role, tab.route), describeNavigationRoute(tab.route, entitlements), entitlements) &&
    ((tab.id !== "sales" && tab.id !== "stock") || (role === "ADMIN" && stockAvailable && insightsAvailable)));
  const active = tabs.find(tab => tab.id === preferred) ?? tabs[0];
  const commercialRead = role === "ADMIN" && insightsAvailable && stockAvailable && (active?.id === "sales" || active?.id === "stock");
  const insights = trpc.commerce.insights.useQuery(
    { month: active?.id === "sales" ? month || undefined : undefined },
    { enabled: commercialRead, retry: false }
  );
  const data = insights.data;
  if (!active) return null;

  return <AppSectionBlock title="Visão geral" subtitle="Entenda o desempenho da sua operação." compact>
    <div className="space-y-4">
      <div className="grid grid-flow-col auto-cols-fr gap-1" role="group" aria-label="Área da visão geral">
        {tabs.map(tab => <button key={tab.id} type="button" aria-pressed={tab.id === active.id}
          onClick={() => setPreferred(tab.id)}
          className={`flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-[var(--ring)] ${tab.id === active.id ? "border-[var(--accent-primary)]/50 bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]" : "border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]"}`}>
          <tab.icon aria-hidden="true" className="size-5" />{tab.label}
        </button>)}
      </div>
      {active.id === "sales" ? <label className="flex min-w-0 items-center justify-between gap-2 text-xs">
        <span className="min-w-0">Período de vendas</span>
        <span className="relative min-w-0 max-w-[58%]">
        <select value={month} onChange={e => setMonth(e.target.value)} aria-label="Mês das vendas"
          className="min-h-11 w-full min-w-0 appearance-none rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] pl-2 pr-8 text-sm text-[var(--text-primary)]">
          <option value="">Mês atual</option>
          {monthOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select><ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2 top-1/2 size-4 -translate-y-1/2 text-[var(--text-secondary)]" />
        </span>
      </label> : null}
      {commercialRead ? insights.isLoading ? <AppPageLoadingState title="Carregando visão geral" /> :
        insights.isError || !data ? <AppPageErrorState title="Indicadores indisponíveis" description="Não foi possível consultar os dados comerciais." onAction={() => void insights.refetch()} /> :
        active.id === "sales" ? <div className="space-y-4">
          <div className={metricGrid}>
            <Metric label="Pedidos registrados" value={number(data.registered.orders)} />
            <Metric label="Ticket médio registrado" value={data.registered.orders > 0 ? money(data.registered.totalCents / data.registered.orders, data.currency) : "—"} />
          </div>
          <div>
            <h3 className="text-sm font-semibold">Evolução das vendas</h3>
            <p className="text-xs text-[var(--text-secondary)]">Pedidos registrados e expedidos por dia · {data.month}</p>
            {data.daily.some(day => (day.registeredOrders ?? 0) > 0 || (day.shippedOrders ?? 0) > 0) ?
              <div className="h-40 min-w-0 sm:h-52" role="img" aria-label="Pedidos registrados e expedidos por dia">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.daily.map(day => ({ ...day, label: day.date.slice(8) }))}>
                    <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
                    <XAxis dataKey="label" tick={{ fill: "var(--text-secondary)", fontSize: 10 }} minTickGap={12} />
                    <YAxis allowDecimals={false} width={30} tick={{ fill: "var(--text-secondary)", fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: "var(--surface-elevated)", borderColor: "var(--border-subtle)" }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="registeredOrders" name="Registrados" fill="var(--accent-primary)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="shippedOrders" name="Expedidos" fill="var(--info)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div> : <p className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-xs text-[var(--text-secondary)]">Nenhum pedido no período.</p>}
            {data.daily.some(day => (day.registeredOrders ?? 0) > 0 || (day.shippedOrders ?? 0) > 0) ? <details className="mt-2 text-xs text-[var(--text-secondary)]"><summary className="min-h-11 cursor-pointer py-3">Detalhes por dia</summary>
              <ul className="max-h-52 space-y-2 overflow-auto">{data.daily.filter(day => day.registeredOrders !== null || day.shippedOrders !== null).map(day => <li key={day.date}>{day.date.slice(8)} · {number(day.registeredOrders)} registrados · {number(day.shippedOrders)} expedidos</li>)}</ul>
            </details> : null}
          </div>
          <div className="border-t border-[var(--border-subtle)] pt-3">
            <h3 className="text-sm font-semibold">Produtos em destaque por receita</h3>
            {data.abc.top.length ? <ul className="mt-2 divide-y divide-[var(--border-subtle)]">{data.abc.top.slice(0, 3).map((product, index) => <li key={product.productId} className="flex items-center justify-between gap-3 py-3 text-sm"><span className="min-w-0 break-words">{index + 1}. {product.name}</span><strong className="shrink-0 tabular-nums">{money(product.value, data.currency)}</strong></li>)}</ul> : <p className="py-3 text-xs text-[var(--text-secondary)]">Sem classificação ABC disponível.</p>}
          </div>
          <details className="text-xs text-[var(--text-secondary)]"><summary className="cursor-pointer py-2">Sobre estes dados</summary><p>Distribuição por integração ainda indisponível. {data.excludedOtherCurrencyOrders > 0 ? "Pedidos em outras moedas foram excluídos." : ""}</p></details>
          <Link href="/commercial-insights" className={detailLink}>Explorar análise completa →</Link>
        </div> : <div className="space-y-4">
          <div className={metricGrid}><Metric label="Produtos no estoque" value={number(data.stock.products)} /><Metric label="Abaixo do mínimo" value={number(data.stock.belowMinimum)} /></div>
          <h3 className="text-sm font-semibold">Saúde do estoque</h3>
          {data.stock.products > 0 ? <div className="space-y-2">
            <div className="h-2 overflow-hidden rounded-full bg-[var(--border-subtle)]"><div className="h-full rounded-l-full bg-[var(--warning)]" style={{ width: `${Math.min(100, data.stock.belowMinimum / data.stock.products * 100)}%` }} /></div>
            <div className="flex flex-wrap justify-between gap-2 text-xs"><span>Não sinalizados abaixo do mínimo: {number(data.stock.products - data.stock.belowMinimum)}</span><span>Abaixo do mínimo: {number(data.stock.belowMinimum)}</span></div>
          </div> : <p className="text-sm text-[var(--text-secondary)]">Nenhum produto na fotografia atual.</p>}
          <div className={metricGrid}><Metric label="Unidades reservadas" value={number(data.stock.reservedUnits)} /><Metric label="Unidades avariadas" value={number(data.stock.damagedUnits)} /></div>
          <p className="text-xs text-[var(--text-secondary)]">Posição atual, não histórica. Produtos sem estoque ainda não são discriminados neste contrato.</p>
          <Link href="/inventory" className={detailLink}>Explorar estoque →</Link>
        </div> : null}
      {active.id === "finance" ? <div className="space-y-3">
        <DashboardHistoryCharts canSeeFinance canSeeAppointments={false} canSeeOrders={false} />
        <p className="text-xs text-[var(--text-secondary)]">Recebimentos registrados; saídas e resultado líquido não estão neste histórico.</p>
        <Link href="/finances" className={detailLink}>Explorar financeiro →</Link>
      </div> : null}
      {active.id === "customers" ? loading ? <AppPageLoadingState title="Carregando clientes" /> : error ? <AppPageErrorState title="Clientes indisponíveis" description="Não foi possível consultar os indicadores de clientes." onAction={onRetry} /> : <div className="space-y-3">
        <div className={metricGrid}><Metric label="Clientes cadastrados" value={number(metrics.createdCustomers)} /><Metric label="Clientes ativos" value={number(metrics.totalCustomers)} /></div>
        <div className="flex items-start gap-2 text-xs text-[var(--text-secondary)]"><BarChart3 aria-hidden="true" className="size-4 shrink-0" /><p>Novos clientes por período e recorrência precisam de uma leitura específica. Os totais acima representam a carteira atual.</p></div>
        <Link href="/customers" className={detailLink}>Explorar clientes →</Link>
      </div> : null}
    </div>
  </AppSectionBlock>;
}
