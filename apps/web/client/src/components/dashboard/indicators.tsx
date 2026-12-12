import type { ReactNode } from "react";
import { CalendarClock, Coins, ShoppingCart, UsersRound, Wallet, Wrench } from "lucide-react";
import { AreaTrend, DetailModal, DetailRow, MetricCard, TrendCapsule, metricToneColor, type MetricTone, type MetricTrend } from "@/components/nexo-ui";

/**
 * Dashboard Original V5 — the four main indicators and their detail windows, built only
 * from official reads. Every percentage comes from the API's equivalent-period comparison
 * (organization timezone); without a comparable base the capsule stays neutral.
 */
export type IndicatorDetail = {
  description: string;
  period: string;
  rows: { label: string; value: string; hint?: string }[];
  chart?: { label: string; points: { label: string; value: number }[]; format: (value: number) => string };
  note?: string;
  moduleRoute: string;
  moduleLabel?: string;
};

export type Indicator = {
  key: string;
  label: string;
  value: string;
  icon: ReactNode;
  tone: MetricTone;
  trend?: MetricTrend | null;
  note?: string;
  noteTone?: "neutral" | "danger";
  series?: number[];
  seriesLabel?: string;
  detail: IndicatorDetail;
};

type Comparison = { current: number; previous: number; changePct: number | null };
type TodaySales = { orders: number; totalCents: number; previous: { orders: number; totalCents: number }; ordersChangePct: number | null; totalChangePct: number | null };

export type IndicatorInput = {
  showSales: boolean;
  sales?: {
    loading: boolean;
    error: boolean;
    currency?: string;
    today?: TodaySales;
    monthOrders?: number;
    monthCents?: number;
    daily: { date: string; registeredOrders: number; registeredCents: number }[];
  };
  serviceOrders: {
    allowed: boolean;
    loading: boolean;
    /** OPEN + ASSIGNED + IN_PROGRESS and the overdue among them (same population). */
    active: number | null;
    overdueActive: number | null;
    opened?: Comparison;
    completed?: Comparison;
  };
  customers: {
    allowed: boolean;
    loading: boolean;
    newThisMonth?: Comparison;
    totalActive: number | null;
    monthly?: { month: string; newCustomers: number }[];
  };
  /** Operational fallback when there is no commercial reading. */
  appointmentsToday?: { allowed: boolean; value: string };
  receivedWeek?: { allowed: boolean; value: string; changePct: number | null; series?: number[]; seriesLabels?: string[]; notice?: string };
};

const MTD = "vs. mês anterior até o mesmo dia e horário";
const TODAY = "vs. ontem até o mesmo horário";
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const count = (value: number | null | undefined, loading: boolean) => (typeof value === "number" ? value.toLocaleString("pt-BR") : loading ? "…" : "Indisponível");

export function buildIndicators(input: IndicatorInput): Indicator[] {
  const list: Indicator[] = [];
  const sales = input.sales;
  if (input.showSales && sales) {
    const money = sales.currency ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: sales.currency }) : null;
    const compactMoney = sales.currency ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: sales.currency, notation: "compact", maximumFractionDigits: 1 }) : null;
    const lastDays = sales.daily.slice(-14);
    const todayDay = sales.daily[sales.daily.length - 1];
    const ordersToday = sales.today?.orders ?? todayDay?.registeredOrders;
    const centsToday = sales.today?.totalCents ?? todayDay?.registeredCents;
    const unavailable = sales.error ? "Indisponível" : sales.loading ? "…" : "Indisponível";
    list.push({
      key: "orders",
      label: "Pedidos hoje",
      value: typeof ordersToday === "number" ? ordersToday.toLocaleString("pt-BR") : unavailable,
      icon: <ShoppingCart />,
      tone: "orange",
      trend: sales.today ? { changePct: sales.today.ordersChangePct, basis: TODAY } : null,
      note: sales.today ? undefined : "hoje",
      series: lastDays.slice(-7).map(day => day.registeredOrders),
      seriesLabel: "Pedidos registrados nos últimos 7 dias",
      detail: {
        description: "Pedidos de venda registrados hoje, exceto cancelados.",
        period: sales.today ? "Hoje até agora vs. ontem até o mesmo horário" : "Hoje (sem base comparável disponível)",
        rows: [
          ...(sales.today ? [{ label: "Ontem até este horário", value: sales.today.previous.orders.toLocaleString("pt-BR") }] : []),
          ...(typeof sales.monthOrders === "number" ? [{ label: "Pedidos no mês", value: sales.monthOrders.toLocaleString("pt-BR") }] : []),
        ],
        chart: lastDays.length >= 2 ? { label: "Pedidos registrados por dia", points: lastDays.map(day => ({ label: shortDate(day.date), value: day.registeredOrders })), format: value => Math.round(value).toLocaleString("pt-BR") } : undefined,
        moduleRoute: "/sales-orders",
        moduleLabel: "Abrir Pedidos de venda",
      },
    });
    list.push({
      key: "sales",
      label: "Vendas hoje",
      value: typeof centsToday === "number" && money ? money.format(centsToday / 100) : unavailable,
      icon: <Coins />,
      tone: "purple",
      trend: sales.today ? { changePct: sales.today.totalChangePct, basis: TODAY } : null,
      note: sales.today ? undefined : "hoje",
      series: lastDays.slice(-7).map(day => day.registeredCents),
      seriesLabel: "Valor registrado nos últimos 7 dias",
      detail: {
        description: "Valor dos pedidos de venda registrados hoje (vendas registradas — não é faturamento nem recebimento).",
        period: sales.today ? "Hoje até agora vs. ontem até o mesmo horário" : "Hoje (sem base comparável disponível)",
        rows: [
          ...(sales.today && money ? [{ label: "Ontem até este horário", value: money.format(sales.today.previous.totalCents / 100) }] : []),
          ...(typeof sales.monthCents === "number" && money ? [{ label: "Vendas registradas no mês", value: money.format(sales.monthCents / 100) }] : []),
        ],
        chart: lastDays.length >= 2 && compactMoney ? { label: "Vendas registradas por dia", points: lastDays.map(day => ({ label: shortDate(day.date), value: day.registeredCents / 100 })), format: value => compactMoney.format(value) } : undefined,
        moduleRoute: "/commercial-insights",
        moduleLabel: "Abrir Inteligência comercial",
      },
    });
  } else {
    if (input.appointmentsToday?.allowed) {
      list.push({
        key: "appointments",
        label: "Agendamentos de hoje",
        value: input.appointmentsToday.value,
        icon: <CalendarClock />,
        tone: "orange",
        note: "hoje",
        detail: { description: "Atendimentos agendados para hoje.", period: "Hoje", rows: [], moduleRoute: "/appointments", moduleLabel: "Abrir Agenda" },
      });
    }
    if (input.receivedWeek?.allowed) {
      const labels = input.receivedWeek.seriesLabels ?? [];
      list.push({
        key: "received",
        label: "Recebido na semana",
        value: input.receivedWeek.value,
        icon: <Wallet />,
        tone: "purple",
        trend: { changePct: input.receivedWeek.changePct, basis: "vs. semana anterior" },
        series: input.receivedWeek.series,
        seriesLabel: "Pagamentos registrados por semana",
        detail: {
          description: "Pagamentos recebidos na semana, líquidos de estornos.",
          period: "Semana atual vs. semana anterior",
          rows: [],
          note: input.receivedWeek.notice || undefined,
          chart: input.receivedWeek.series && input.receivedWeek.series.length >= 2 ? { label: "Pagamentos registrados por semana", points: input.receivedWeek.series.map((value, index) => ({ label: labels[index] ?? String(index + 1), value: value / 100 })), format: value => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", notation: "compact" }).format(value) } : undefined,
          moduleRoute: "/finances",
          moduleLabel: "Abrir Financeiro",
        },
      });
    }
  }

  const orders = input.serviceOrders;
  if (orders.allowed) {
    const overdue = orders.overdueActive;
    list.push({
      key: "service-orders",
      label: "O.S. em andamento",
      value: count(orders.active, orders.loading),
      icon: <Wrench />,
      tone: "green",
      // A queue snapshot has no history: no percentage. The note states the overdue share of the same population.
      noteTone: overdue !== null && overdue > 0 ? "danger" : "neutral",
      note: overdue === null ? undefined : overdue > 0 ? `${overdue.toLocaleString("pt-BR")} ${overdue === 1 ? "atrasada" : "atrasadas"}` : "nenhuma atrasada",
      detail: {
        description: "Ordens de serviço abertas, atribuídas ou em execução.",
        period: "Situação agora; abertas e concluídas: mês até agora vs. mês anterior até o mesmo dia",
        rows: [
          { label: "Em andamento", value: count(orders.active, orders.loading), hint: "abertas, atribuídas e em execução" },
          { label: "Atrasadas entre elas", value: count(overdue, orders.loading), hint: "prazo vencido, mesma população" },
          ...(orders.active && overdue !== null ? [{ label: "Proporção atrasada", value: `${Math.round((overdue / orders.active) * 100)}%` }] : []),
          ...(orders.opened ? [{ label: "Abertas no mês", value: `${orders.opened.current} (antes: ${orders.opened.previous})` }] : []),
          ...(orders.completed ? [{ label: "Concluídas no mês", value: `${orders.completed.current} (antes: ${orders.completed.previous})` }] : []),
        ],
        moduleRoute: "/service-orders",
        moduleLabel: "Abrir Ordens de serviço",
      },
    });
  }

  const customers = input.customers;
  if (customers.allowed) {
    const months = (customers.monthly ?? []).slice(-6);
    if (customers.newThisMonth || customers.loading) {
      list.push({
        key: "customers",
        label: "Novos clientes",
        value: count(customers.newThisMonth?.current, customers.loading),
        icon: <UsersRound />,
        tone: "blue",
        trend: customers.newThisMonth ? { changePct: customers.newThisMonth.changePct, basis: MTD } : null,
        series: months.length >= 2 ? months.map(month => month.newCustomers) : undefined,
        seriesLabel: "Novos clientes por mês",
        detail: {
          description: "Clientes cadastrados neste mês.",
          period: "Mês até agora vs. mês anterior até o mesmo dia e horário",
          rows: [
            ...(customers.newThisMonth ? [{ label: "Mês anterior até o mesmo dia", value: customers.newThisMonth.previous.toLocaleString("pt-BR") }] : []),
            ...(customers.totalActive !== null ? [{ label: "Clientes ativos", value: customers.totalActive.toLocaleString("pt-BR") }] : []),
          ],
          chart: months.length >= 2 ? { label: "Novos clientes por mês", points: months.map(month => ({ label: month.month, value: month.newCustomers })), format: value => Math.round(value).toLocaleString("pt-BR") } : undefined,
          moduleRoute: "/customers",
          moduleLabel: "Abrir Clientes",
        },
      });
    } else {
      list.push({
        key: "customers",
        label: "Clientes ativos",
        value: count(customers.totalActive, false),
        icon: <UsersRound />,
        tone: "blue",
        note: "carteira",
        detail: { description: "Clientes ativos na carteira.", period: "Situação agora", rows: [], moduleRoute: "/customers", moduleLabel: "Abrir Clientes" },
      });
    }
  }
  return list;
}

export function IndicatorCards({ indicators, onOpen }: { indicators: Indicator[]; onOpen: (key: string) => void }) {
  return (
    <section aria-label="Resumo da operação" className={`mobile-home-summary grid gap-3 ${indicators.length === 1 ? "grid-cols-1" : "grid-cols-2"} ${indicators.length >= 4 ? "lg:grid-cols-4" : indicators.length === 3 ? "lg:grid-cols-3" : ""}`}>
      <h2 className="sr-only">Indicadores principais</h2>
      {indicators.map((indicator, index) => (
        <MetricCard
          key={indicator.key}
          label={indicator.label}
          value={indicator.value}
          icon={indicator.icon}
          tone={indicator.tone}
          trend={indicator.trend}
          note={indicator.note}
          noteTone={indicator.noteTone}
          series={indicator.series}
          seriesLabel={indicator.seriesLabel}
          wide={indicators.length > 1 && indicators.length % 2 === 1 && index === indicators.length - 1}
          onOpen={() => onOpen(indicator.key)}
        />
      ))}
    </section>
  );
}

export function IndicatorWindow({
  indicator,
  onClose,
  onOpenModule,
  canOpenModule,
}: {
  indicator: Indicator | null;
  onClose: () => void;
  onOpenModule: (route: string) => void;
  canOpenModule: (route: string) => boolean;
}) {
  if (!indicator) return null;
  const { detail } = indicator;
  const color = metricToneColor[indicator.tone];
  return (
    <DetailModal
      open
      onOpenChange={open => { if (!open) onClose(); }}
      title={indicator.label}
      description={`${indicator.label}: ${indicator.value}. ${detail.description}`}
      icon={indicator.icon}
      color={color}
      moduleAction={canOpenModule(detail.moduleRoute) ? { label: "Acessar módulo completo", onClick: () => onOpenModule(detail.moduleRoute) } : null}
    >
      <p className="text-[34px] font-bold leading-none tracking-tight tabular-nums">{indicator.value}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]">
        {indicator.trend ? (
          <>
            <TrendCapsule changePct={indicator.trend.changePct} polarity={indicator.trend.polarity} basis={indicator.trend.basis} />
            <span>{indicator.trend.basis}</span>
          </>
        ) : indicator.note ? (
          <span className="rounded-full bg-[var(--surface-elevated)] px-2.5 py-1 text-xs font-medium">{indicator.note}</span>
        ) : null}
      </div>
      {indicator.trend && indicator.trend.changePct === null ? <p className="mt-1.5 text-xs text-[var(--text-muted)]">Sem base comparável no período anterior.</p> : null}
      <p className="mt-3 flex items-start gap-2 text-sm text-[var(--text-secondary)]"><CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Período: {detail.period}</p>
      <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">{detail.description}</p>
      {detail.chart ? (
        <div className="mt-4">
          <AreaTrend label={detail.chart.label} points={detail.chart.points} formatValue={detail.chart.format} color={color} className="h-36 sm:h-44" showValueAxis={false} />
        </div>
      ) : null}
      {detail.rows.length ? (
        <div className="mt-3 divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3">
          {detail.rows.map(row => <DetailRow key={row.label} label={row.label} value={row.value} hint={row.hint} />)}
        </div>
      ) : null}
      {detail.note ? <p className="mt-3 text-xs leading-relaxed text-[var(--text-muted)]">{detail.note}</p> : null}
    </DetailModal>
  );
}
