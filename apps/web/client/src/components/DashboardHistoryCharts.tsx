import { useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AppPageErrorState, AppPageLoadingState, AppSectionBlock } from "@/components/internal-page-system";
import { OperationalInnerCard } from "@/components/operational";
import { trpc } from "@/lib/trpc";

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
    return <section aria-label="Desempenho" className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight">Desempenho</h2>
        <select aria-label="Período de desempenho" value={days} onChange={event => setDays(event.target.value as Period)} className="min-h-11 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 text-xs">
          <option value="30">30 dias</option><option value="60">60 dias</option><option value="90">90 dias</option>
        </select>
      </div>
      {history.isLoading ? <AppPageLoadingState title="Carregando desempenho" /> : history.isError ? <AppPageErrorState title="Desempenho indisponível" description="Não foi possível consultar o histórico de pagamentos." onAction={() => void history.refetch()} /> : available ? <>
        <strong className="mt-3 block text-2xl font-semibold tracking-tight tabular-nums">{currency.format(total)}</strong>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">Pagamentos registrados em BRL no período</p>
        <div className="mt-3 h-40 min-w-0" role="img" aria-label="Pagamentos registrados por semana">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
              <defs><linearGradient id="dashboard-featured-receipts" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent-primary)" stopOpacity={0.34} /><stop offset="100%" stopColor="var(--accent-primary)" stopOpacity={0.015} /></linearGradient></defs>
              <CartesianGrid vertical={false} stroke="var(--border-subtle)" />
              <XAxis dataKey="label" tick={axis} minTickGap={12} tickLine={false} />
              <YAxis width={45} tick={axis} tickLine={false} tickFormatter={value => shortCurrency.format(value)} domain={[0, (dataMax: number) => Math.max(1, dataMax)]} />
              <Tooltip contentStyle={tooltipStyle} formatter={value => currency.format(Number(value))} />
              <Area type="monotone" dataKey="received" name="Pagamentos" stroke="var(--accent-primary)" strokeWidth={2} fill="url(#dashboard-featured-receipts)" dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        {!hasReceipts ? <p className="text-xs text-[var(--text-secondary)]">Nenhum pagamento registrado no período.</p> : null}
      </> : <p className="py-3 text-xs text-[var(--text-secondary)]">Histórico financeiro indisponível para esta leitura.</p>}
    </section>;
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
