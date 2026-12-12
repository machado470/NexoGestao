import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AppPageErrorState, AppPageLoadingState, AppSectionBlock } from "@/components/internal-page-system";
import { OperationalInnerCard } from "@/components/operational";
import { trpc } from "@/lib/trpc";
import { BarChart3, ChevronDown } from "lucide-react";
import { DashboardCard, dashboardPillSelectClass } from "@/components/dashboard/DashboardCard";
import { AreaTrend } from "@/components/dashboard/DashboardCharts";

type Period = "30" | "60" | "90";
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const shortCurrency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact", maximumFractionDigits: 1 });
const tooltipStyle = {
  backgroundColor: "var(--surface-elevated)",
  border: "1px solid var(--border-subtle)",
  borderRadius: 8,
  color: "var(--text-primary)",
};
const axis = { fill: "var(--text-secondary)", fontSize: 11 };

function weekLabel(week: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${week}T00:00:00Z`)).replace(" de ", " ").replace(".", "");
}

export function DashboardHistoryCharts({
  canSeeFinance,
  canSeeAppointments,
  canSeeOrders,
  featured = false,
}: {
  canSeeFinance: boolean;
  canSeeAppointments: boolean;
  canSeeOrders: boolean;
  featured?: boolean;
}) {
  const [days, setDays] = useState<Period>("30");
  const history = trpc.dashboard.history.useQuery({ days }, { retry: false });
  const points = (history.data ?? []).map(point => ({
    ...point,
    label: weekLabel(point.week),
    received: point.receivedCents === null ? null : point.receivedCents / 100,
  }));
  const showFinance = canSeeFinance && points.some(point => point.received !== null);
  const showOperations = canSeeAppointments || canSeeOrders;
  const hasReceipts = points.some(point => point.received !== null && point.received !== 0);
  const hasOperations = points.some(point =>
    (canSeeAppointments && point.appointments > 0) ||
    (canSeeOrders && point.completedOrders > 0)
  );

  if (featured) {
    const available = canSeeFinance && points.length > 0 && points.every(point => point.received !== null);
    const total = points.reduce((sum, point) => sum + (point.received ?? 0), 0);
    return <DashboardCard
      className="lg:flex lg:h-full lg:flex-col"
      bodyClassName="lg:flex lg:flex-1 lg:flex-col"
      title="Desempenho"
      icon={<BarChart3 />}
      action={<span className="relative">
        <select aria-label="Período de desempenho" value={days} onChange={event => setDays(event.target.value as Period)} className={dashboardPillSelectClass}>
          <option value="30">30 dias</option><option value="60">60 dias</option><option value="90">90 dias</option>
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-[var(--text-secondary)]" />
      </span>}
    >
      {history.isLoading ? <AppPageLoadingState title="Carregando desempenho" /> : history.isError ? <AppPageErrorState title="Desempenho indisponível" description="Não foi possível consultar o histórico de pagamentos." onAction={() => void history.refetch()} /> : available ? <>
        <p className="text-xs text-[var(--text-secondary)]">Pagamentos registrados em BRL no período</p>
        <strong className="mt-0.5 block text-2xl font-bold tracking-tight tabular-nums">{currency.format(total)}</strong>
        <div className="mt-3 flex min-w-0 flex-col lg:flex-1">
          {points.length >= 2 ? <AreaTrend
            className="h-40 sm:h-48 lg:min-h-64 lg:flex-1"
            label="Pagamentos registrados por semana"
            points={points.map(point => ({ label: point.label, value: point.received ?? 0 }))}
            formatValue={value => shortCurrency.format(value)}
          /> : null}
        </div>
        {!hasReceipts ? <p className="mt-1 text-xs text-[var(--text-secondary)]">Nenhum pagamento registrado no período.</p> : null}
      </> : <p className="py-3 text-xs text-[var(--text-secondary)]">Histórico financeiro indisponível para esta leitura.</p>}
    </DashboardCard>;
  }

  return (
    <AppSectionBlock title="Indicadores da operação" compact>
      <div className="mb-2 flex justify-end">
        <select
          aria-label="Período dos gráficos"
          className="min-h-10 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--text-primary)]"
          value={days}
          onChange={event => setDays(event.target.value as Period)}
        >
          <option value="30">Últimos 30 dias</option>
          <option value="60">Últimos 60 dias</option>
          <option value="90">Últimos 90 dias</option>
        </select>
      </div>
      {history.isLoading ? (
        <AppPageLoadingState title="Carregando histórico" />
      ) : history.isError ? (
        <AppPageErrorState title="Histórico indisponível" description="Tente consultar novamente o período selecionado." onAction={() => void history.refetch()} />
      ) : points.length === 0 ? (
        <p className="py-4 text-sm text-[var(--text-secondary)]">Sem histórico disponível.</p>
      ) : (
        <div className={`grid min-w-0 gap-3 ${showFinance && showOperations ? "xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" : ""}`}>
          {showFinance ? (
            <OperationalInnerCard className="min-w-0 bg-[var(--surface-elevated)] p-3 sm:p-4">
              <h4 className="text-sm font-semibold">Recebimentos por semana</h4>
              <p className="mb-3 mt-1 text-xs text-[var(--text-secondary)]">Pagamentos registrados em reais (BRL)</p>
              {hasReceipts ? (
                <div className="h-40 min-w-0 sm:h-56" role="img" aria-label="Gráfico de recebimentos em reais por semana">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={points} margin={{ left: 0, right: 12, top: 12 }}>
                      <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
                      <XAxis dataKey="label" tick={axis} minTickGap={16} tickLine={false} />
                      <YAxis width={63} tick={axis} tickLine={false} tickFormatter={value => shortCurrency.format(value)} />
                      <Tooltip contentStyle={tooltipStyle} formatter={value => currency.format(Number(value))} />
                      <Area type="monotone" dataKey="received" name="Recebimentos" stroke="var(--accent-primary)" strokeWidth={2} fill="var(--accent-primary)" fillOpacity={0.14} dot={{ r: 3 }} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : <p className="py-3 text-xs text-[var(--text-secondary)]">Sem recebimentos em reais no período.</p>}
              {hasReceipts ? <details className="mt-2 text-xs text-[var(--text-secondary)]">
                <summary className="cursor-pointer">Valores por semana</summary>
                <ul>{points.map(point => <li key={point.week}>{point.label}: {point.received === null ? "Indisponível" : currency.format(point.received)}</li>)}</ul>
              </details> : null}
            </OperationalInnerCard>
          ) : null}
          {showOperations ? (
            <OperationalInnerCard className="min-w-0 bg-[var(--surface-elevated)] p-3 sm:p-4">
              <h4 className="text-sm font-semibold">{canSeeAppointments && canSeeOrders ? "Agendamentos e ordens de serviço" : canSeeAppointments ? "Agendamentos" : "Ordens de serviço concluídas"}</h4>
              <p className="mb-3 mt-1 text-xs text-[var(--text-secondary)]">Contagens por semana</p>
              {hasOperations ? (
                <div className="h-40 min-w-0 sm:h-56" role="img" aria-label="Gráfico de contagens operacionais por semana">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={points} margin={{ left: 0, right: 12, top: 12 }}>
                      <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
                      <XAxis dataKey="label" tick={axis} minTickGap={16} tickLine={false} />
                      <YAxis width={30} tick={axis} tickLine={false} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "var(--surface-base)" }} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      {canSeeAppointments ? <Bar dataKey="appointments" name="Agendamentos" fill="var(--accent-primary)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} /> : null}
                      {canSeeOrders ? <Bar dataKey="completedOrders" name="O.S. concluídas" fill="var(--info)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} /> : null}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <p className="py-3 text-xs text-[var(--text-secondary)]">Sem registros operacionais no período.</p>}
              {hasOperations ? <details className="mt-2 text-xs text-[var(--text-secondary)]">
                <summary className="cursor-pointer">Contagens por semana</summary>
                <ul>{points.map(point => <li key={point.week}>
                  {point.label}{canSeeAppointments ? ` · ${point.appointments} agendamentos` : ""}{canSeeOrders ? ` · ${point.completedOrders} O.S. concluídas` : ""}
                </li>)}</ul>
              </details> : null}
            </OperationalInnerCard>
          ) : null}
        </div>
      )}
    </AppSectionBlock>
  );
}
