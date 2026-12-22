import { useState } from "react";
import { ChartNoAxesColumn } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { AreaTrend, PeriodSelector, StateBlock, TrendCapsule } from "@/components/nexo-ui";

type Days = "7" | "30" | "90";
const periodOptions = [
  { value: "7", label: "7 dias" },
  { value: "30", label: "30 dias" },
  { value: "90", label: "90 dias" },
] as const;

const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * "Desempenho da empresa": payments registered (Payment.paidAt) per civil day in the
 * organization's timezone, with the previous equivalent window. Payments only — sales
 * and invoicing are not mixed in. Finance roles only (the caller decides `enabled`).
 */
export function PerformanceCard({ enabled, onOpenFinance }: { enabled: boolean; onOpenFinance?: () => void }) {
  const [days, setDays] = useState<Days>("30");
  const performance = trpc.dashboard.performance.useQuery({ days }, { enabled, retry: false });
  const data = performance.data;
  const currency = data ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: data.currency }) : null;
  const compact = data ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: data.currency, notation: "compact", maximumFractionDigits: 1 }) : null;
  const previousLabel = days === "7" ? "7 dias anteriores" : days === "30" ? "30 dias anteriores" : "90 dias anteriores";
  return (
    <DashboardCard
      title="Desempenho da empresa"
      icon={<ChartNoAxesColumn />}
    >
      <PeriodSelector label="Período do desempenho" value={days} options={periodOptions} onChange={setDays} />
      {performance.isLoading ? (
        <StateBlock kind="loading" title="Carregando desempenho" className="mt-3" />
      ) : performance.isError || !data || !currency || !compact ? (
        <StateBlock kind="error" className="mt-3" title="Desempenho indisponível" description="Não foi possível consultar os pagamentos do período." action={{ label: "Tentar novamente", onClick: () => void performance.refetch() }} />
      ) : data.current.payments === 0 && data.current.totalCents === 0 && data.previous.totalCents === 0 ? (
        // F2 · Lote 3: sem pagamentos nas duas janelas, um estado curto no lugar do gráfico vazio.
        // Zero real (consulta ok, nenhum pagamento) — falha de leitura continua no estado de erro acima.
        <div className="mt-3 flex min-w-0 flex-col gap-1 rounded-xl border border-dashed border-[var(--border-subtle)] p-3" data-performance="empty">
          <p className="text-sm font-medium">Nenhum pagamento registrado nos últimos {days} dias</p>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">Quando um pagamento for registrado em uma cobrança, a evolução diária aparece aqui, comparada ao período anterior.</p>
          {onOpenFinance ? <button type="button" onClick={onOpenFinance} className="mt-1 self-start min-h-11 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Ver cobranças</button> : null}
        </div>
      ) : (
        <div className="mt-4 flex min-w-0 flex-col">
          <p className="text-xs text-[var(--text-secondary)]">Pagamentos registrados</p>
          <strong className="mt-0.5 block text-[28px] font-bold leading-tight tracking-tight tabular-nums sm:text-[32px]">{currency.format(data.current.totalCents / 100)}</strong>
          <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]">
            vs. período anterior
            <TrendCapsule changePct={data.changePct} basis={`em relação aos ${previousLabel} até o mesmo horário`} />
          </p>
          {data.changePct === null ? <p className="mt-1 text-[11px] text-[var(--text-muted)]">Sem pagamentos no período anterior para comparar.</p> : null}
          <div className="mt-3 min-w-0">
            <AreaTrend
              label={`Pagamentos registrados por dia nos últimos ${days} dias`}
              className="h-40 sm:h-48 lg:h-56"
              showValueAxis={false}
              points={data.daily.map(day => ({ label: shortDate(day.date), value: day.receivedCents / 100, detail: `${day.payments} ${day.payments === 1 ? "pagamento" : "pagamentos"}` }))}
              formatValue={value => compact.format(value)}
              formatTooltip={point => `${point.label} · ${currency.format(point.value)} · ${point.detail}`}
            />
          </div>
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            {data.current.payments} {data.current.payments === 1 ? "pagamento" : "pagamentos"} no período · período anterior: {currency.format(data.previous.totalCents / 100)}
          </p>
        </div>
      )}
    </DashboardCard>
  );
}
