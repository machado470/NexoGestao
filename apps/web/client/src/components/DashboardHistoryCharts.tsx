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
  embedded = false,
}: {
  canSeeFinance: boolean;
  canSeeAppointments: boolean;
  canSeeOrders: boolean;
  featured?: boolean;
  /** The overview already supplies its own panel; do not nest additional card surfaces. */
  embedded?: boolean;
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

  const ChartPanel = embedded ? "section" : OperationalInnerCard;
  const ChartHeading = embedded ? "h3" : "h4";
  const inlineFinance = embedded && canSeeFinance && !showOperations;
  const content = (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
        {inlineFinance ? <h3 className="mr-auto text-sm font-semibold">Recebimentos por semana</h3> : null}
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
            <ChartPanel className={embedded ? "min-w-0" : "min-w-0 bg-[var(--surface-elevated)] p-3 sm:p-4"}>
              {!inlineFinance ? <ChartHeading className="text-sm font-semibold">Recebimentos por semana</ChartHeading> : null}
              <p className="mb-3 mt-1 text-xs text-[var(--text-secondary)]">Pagamentos registrados em reais (BRL)</p>
              {hasReceipts ? (
                <div className={embedded ? "h-40 min-w-0 sm:h-44" : "h-40 min-w-0 sm:h-56"} role="img" aria-label="Gráfico de recebimentos em reais por semana">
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
            </ChartPanel>
          ) : null}
          {showOperations ? (
            <ChartPanel className={embedded ? "min-w-0" : "min-w-0 bg-[var(--surface-elevated)] p-3 sm:p-4"}>
              <ChartHeading className="text-sm font-semibold">{canSeeAppointments && canSeeOrders ? "Agendamentos e ordens de serviço" : canSeeAppointments ? "Agendamentos" : "Ordens de serviço concluídas"}</ChartHeading>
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
            </ChartPanel>
          ) : null}
        </div>
      )}
    </>
  );
  return embedded ? <div className="min-w-0">{content}</div> : <AppSectionBlock title="Indicadores da operação" compact>{content}</AppSectionBlock>;
}
