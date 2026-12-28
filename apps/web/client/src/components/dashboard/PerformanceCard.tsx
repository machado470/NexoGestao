import { useState } from "react";
import { ArrowRight, ChartNoAxesColumn } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { DashboardCard } from "@/components/dashboard/DashboardCard";
import { GroupedBars, PeriodSelector, StateBlock, TrendCapsule } from "@/components/nexo-ui";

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
  const compactCurrency = data ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: data.currency, notation: "compact", maximumFractionDigits: 1 }) : null;
  const previousLabel = days === "7" ? "7 dias anteriores" : days === "30" ? "30 dias anteriores" : "90 dias anteriores";
  return (
    <DashboardCard
      title="Desempenho da empresa"
      icon={<ChartNoAxesColumn />}
      className="[&>div:first-child]:flex-wrap"
      action={<PeriodSelector label="Período do desempenho" value={days} options={periodOptions} onChange={setDays} className="max-w-full" />}
      bodyClassName="mt-2"
    >
      {performance.isLoading ? (
        <StateBlock kind="loading" title="Carregando desempenho" className="mt-3" />
      ) : performance.isError || !data || !currency ? (
        <StateBlock kind="error" className="mt-3" title="Desempenho indisponível" description="Não foi possível consultar os pagamentos do período." action={{ label: "Tentar novamente", onClick: () => void performance.refetch() }} />
      ) : data.current.payments === 0 && data.current.totalCents === 0 && data.previous.totalCents === 0 ? (
        // F2 · Lote 3: sem pagamentos nas duas janelas, um estado curto no lugar do gráfico vazio.
        // Zero real (consulta ok, nenhum pagamento) — falha de leitura continua no estado de erro acima.
        <div className="flex min-w-0 items-start gap-3 rounded-xl border border-dashed border-[var(--border-subtle)] px-3 py-4" data-performance="empty">
          <ChartNoAxesColumn aria-hidden="true" className="mt-0.5 size-7 shrink-0 text-[var(--text-muted)]" />
          <div className="min-w-0">
            <p className="text-sm font-medium">Nenhum pagamento registrado nos últimos {days} dias</p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">A evolução aparece quando houver pagamentos registrados.</p>
            {onOpenFinance ? <button type="button" onClick={onOpenFinance} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Ver cobranças <ArrowRight aria-hidden="true" className="size-3.5" /></button> : null}
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col">
          <p className="text-xs text-[var(--text-secondary)]">Pagamentos registrados</p>
          <strong className="mt-0.5 block text-[28px] font-bold leading-tight tracking-tight tabular-nums sm:text-[32px]">{currency.format(data.current.totalCents / 100)}</strong>
          {data.changePct === null ? (
            <p className="mt-1 text-xs text-[var(--text-muted)]">Sem pagamentos no período anterior para comparar.</p>
          ) : (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]">
              vs. período anterior
              <TrendCapsule changePct={data.changePct} basis={`em relação aos ${previousLabel} até o mesmo horário`} />
            </p>
          )}
          <div className="mt-2 min-w-0">
            <GroupedBars
              label={`Pagamentos registrados por dia nos últimos ${days} dias (${data.currency})`}
              data={data.daily.map(day => ({ label: shortDate(day.date), values: [day.receivedCents / 100] }))}
              series={[{ name: `Recebimentos (${data.currency})`, color: "var(--accent-primary)" }]}
              formatValue={value => currency.format(value)}
              formatAxisValue={value => (compactCurrency ?? currency).format(value)}
              plotClassName="h-28 sm:h-32"
            />
            <details className="mt-1 text-xs text-[var(--text-secondary)]">
              <summary className="min-h-11 cursor-pointer py-2.5">Detalhes por dia</summary>
              <ul className="max-h-52 divide-y divide-[var(--border-subtle)] overflow-auto">
                {data.daily.map(day => <li key={day.date} className="flex flex-wrap justify-between gap-2 py-2"><span>{shortDate(day.date)} · {day.payments} {day.payments === 1 ? "pagamento" : "pagamentos"}</span><strong className="tabular-nums">{currency.format(day.receivedCents / 100)}</strong></li>)}
              </ul>
            </details>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            {data.current.payments} {data.current.payments === 1 ? "pagamento" : "pagamentos"} no período · período anterior: {currency.format(data.previous.totalCents / 100)}
          </p>
        </div>
      )}
      {onOpenFinance && data && !performance.isError && !performance.isLoading && (data.current.payments !== 0 || data.current.totalCents !== 0 || data.previous.totalCents !== 0) ? (
        <div className="mt-2 flex min-w-0 flex-wrap items-center justify-end gap-x-3 border-t border-[var(--border-subtle)] pt-1">
          <button type="button" onClick={onOpenFinance} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ring)]">Explorar financeiro <ArrowRight aria-hidden="true" className="size-3.5" /></button>
        </div>
      ) : null}
    </DashboardCard>
  );
}
