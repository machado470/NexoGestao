import type { ReceivedByOrigin } from "@shared/pos";
import { formatRecordedMoney } from "@/lib/organization-locale";
import { FinanceComparison } from "./FinanceComparison";

const muted = "text-sm text-[var(--text-muted)]";

/** ADR 0005: valores oficiais, sem somar moedas ou confundir recebimento com disponibilidade. */
export function ReceivedByOriginSection({ data, loading, error, fetching }: {
  data?: ReceivedByOrigin; loading: boolean; error: boolean; fetching?: boolean;
}) {
  if (loading) return <p role="status" className={muted}>Carregando recebidos por origem…</p>;
  if (error || !data) return <p role="note" className={muted}>Recebidos por origem indisponíveis no momento.</p>;
  const { total, currentMonth } = data;
  const currency = total.currency;
  const money = (cents: number | undefined) => formatRecordedMoney(cents, currency);
  const charges = total.receivedByOrigin.find(o => o.origin === "CHARGES")?.netCents;
  return (
    <section aria-label="Recebidos por origem" className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Recebimentos líquidos</h3>
        {fetching && <span role="status" className={muted}>Atualizando…</span>}
      </div>
      {currentMonth ? <>
        <p className={muted}>Mês {currentMonth.month} · Cobranças e PDV</p>
        <p className="break-words text-2xl font-bold tabular-nums">{money(currentMonth.totalNetAmountCents)}</p>
        <FinanceComparison currency={currency} items={[
          {label: "Cobranças", cents: currentMonth.netAmountCents, tone: "accent"},
          {label: "PDV (caixa)", cents: currentMonth.posNetAmountCents, tone: "success"},
        ]} />
      </> : <p className={muted}>Resumo mensal indisponível.</p>}
      <div className="border-t border-[var(--border-subtle)] pt-3">
        <p className={muted}>Total recebido · Histórico consultado</p>
        <p className="break-words text-lg font-semibold tabular-nums">{money(total.totalReceivedAmountCents)}</p>
        <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">Origem e critérios dos valores</summary>
          <dl className="space-y-2">
            <div className="flex flex-wrap justify-between gap-1"><dt>Cobranças (líquido de estornos)</dt><dd className="tabular-nums">{money(charges)}</dd></div>
            <div className="flex flex-wrap justify-between gap-1"><dt>PDV (líquido de reembolsos confirmados)</dt><dd className="tabular-nums">{money(total.posReceipts.netCents)}</dd></div>
          </dl>
          <p className={muted + " mt-2"}>Vendas do PDV são recebidas no caixa e nunca geram cobrança, evitando dupla contagem. Fonte: {total.kpiSource === "LEDGER" ? "razão de recebimentos (conciliado)" : "documentos"}.</p>
        </details>
      </div>
      {total.posReceipts.pendingRefundCount ? <p role="note" className={muted}>{total.posReceipts.pendingRefundCount} reembolso(s) do PDV aguardando confirmação ({money(total.posReceipts.pendingRefundCents)}) — ainda não descontados.</p> : null}
      {total.reconciled === false ? <p role="alert" className="break-words text-sm text-[var(--danger)]">Documentos e razão divergem nesta leitura. Confira em Razão e conciliação antes de usar estes números.</p> : null}
      {total.otherCurrencies?.length ? <p role="note" className={muted}>Outras moedas (não somadas, sem conversão): {total.otherCurrencies.map(o => formatRecordedMoney(o.netCents, o.currency)).join(" · ")}</p> : null}
      <p className={muted}>Recebimento registrado não é saldo bancário.</p>
    </section>
  );
}
