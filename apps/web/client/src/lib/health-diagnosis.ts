import { formatRecordedMoney } from "@/lib/organization-locale";

type HealthCurrency = {
  currency: string;
  receivedCents: number | null;
  expensesCents: number | null;
  recordedResultCents: number | null;
  openCents: number | null;
  overdueCents: number | null;
};
export type HealthSignal = { key: string; tone: "danger" | "warning" | "success"; title: string; detail: string };

const known = (value: number | null | undefined): value is number => typeof value === "number" && Number.isSafeInteger(value);

/**
 * Leitura dos números que já estão na tela, por moeda. Não há nota, meta nem previsão:
 * cada sinal repete o valor que o originou e some quando o dado não existe.
 */
export function healthSignals(row: HealthCurrency): HealthSignal[] {
  const money = (cents: number) => formatRecordedMoney(cents, row.currency).replace(/^-/, "\u2212");
  const signals: HealthSignal[] = [];
  if (known(row.recordedResultCents) && row.recordedResultCents < 0)
    signals.push({ key: "result", tone: "danger", title: "As saídas superaram os recebimentos", detail: `Resultado dos registros do mês: ${money(row.recordedResultCents)}.` });
  if (known(row.overdueCents) && row.overdueCents > 0)
    signals.push({
      key: "overdue",
      tone: "danger",
      title: "Há cobranças em atraso",
      detail: known(row.openCents) && row.openCents >= row.overdueCents
        ? `${money(row.overdueCents)} de ${money(row.openCents)} a receber já venceram.`
        : `${money(row.overdueCents)} vencidos na carteira atual.`,
    });
  if (known(row.receivedCents) && row.receivedCents > 0 && row.expensesCents === 0)
    signals.push({ key: "expenses", tone: "warning", title: "Nenhuma despesa registrada no mês", detail: "O resultado considera só o que foi lançado. Registre as despesas para a leitura ficar completa." });
  if (!signals.length && known(row.recordedResultCents) && known(row.overdueCents) && (row.receivedCents || row.expensesCents))
    signals.push({ key: "ok", tone: "success", title: "Sem alertas nos registros", detail: "Nenhuma cobrança em atraso, e o resultado dos registros do mês não ficou negativo." });
  return signals;
}
