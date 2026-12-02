import { trpc } from "@/lib/trpc";

const muted = "text-sm text-[var(--text-muted)]";

/**
 * ADR 0005 fase 1 — recebidos por origem no Financeiro: cobranças (contas a receber) e PDV (caixa), composição
 * somente leitura. Reembolsos do PDV pendentes de confirmação aparecem à parte e ainda não reduzem os recebidos.
 */
export function ReceivedByOriginSection({ money }: { money: (cents: number) => string }) {
  const query = trpc.finance.charges.receivedByOrigin.useQuery(undefined, { retry: false });
  if (query.isLoading) return <p role="status" className={muted}>Carregando recebidos por origem…</p>;
  if (query.isError || !query.data) return <p role="note" className={muted}>Recebidos por origem indisponíveis no momento.</p>;
  const { total, currentMonth } = query.data;
  const charges = total.receivedByOrigin.find(o => o.origin === "CHARGES")?.netCents ?? 0;
  return (
    <section aria-label="Recebidos por origem" className="min-w-0 space-y-2 rounded-2xl border border-[var(--border-subtle)] p-3 text-sm">
      <h3 className="font-medium">Recebidos por origem</h3>
      <dl className="grid min-w-0 grid-cols-[1fr_auto] gap-x-3 gap-y-1 tabular-nums">
        <dt>Cobranças (líquido de estornos)</dt><dd>{money(charges)}</dd>
        <dt>PDV — vendas no caixa (líquido de reembolsos confirmados)</dt><dd>{money(total.posReceipts.netCents)}</dd>
        <dt className="font-medium">Total recebido</dt><dd className="font-medium">{money(total.totalReceivedAmountCents)}</dd>
        {currentMonth ? (
          <>
            <dt>Mês {currentMonth.month}: cobranças + PDV</dt>
            <dd>{money(currentMonth.netAmountCents)} + {money(currentMonth.posNetAmountCents)} = {money(currentMonth.totalNetAmountCents)}</dd>
          </>
        ) : null}
      </dl>
      {total.posReceipts.pendingRefundCount ? (
        <p role="note" className="break-words">
          {total.posReceipts.pendingRefundCount} reembolso(s) do PDV aguardando confirmação ({money(total.posReceipts.pendingRefundCents)}) — ainda não descontados.
        </p>
      ) : null}
      {total.reconciled === false ? (
        <p role="alert" className="break-words text-[var(--danger)]">
          Documentos e razão divergem nesta leitura. Confira em Razão e conciliação antes de usar estes números.
        </p>
      ) : null}
      {total.otherCurrencies?.length ? (
        <p role="note" className="break-words">
          Em outras moedas (não somados, sem conversão):{" "}
          {total.otherCurrencies.map(o => `${o.currency} ${(o.netCents / 100).toFixed(2)}`).join(" · ")}
        </p>
      ) : null}
      <p className={muted}>
        Vendas do PDV são recebidas no caixa e nunca geram cobrança, por isso não há dupla contagem. Fonte dos valores:{" "}
        {total.kpiSource === "LEDGER" ? "razão de recebimentos (conciliado)" : "documentos"}.
      </p>
    </section>
  );
}
