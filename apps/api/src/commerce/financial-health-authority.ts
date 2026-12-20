/**
 * §36 (G3) — the financial health screen keeps its own operational view (charge documents only, expenses classified by
 * currency) and now carries, side by side, the official monthly result (`ExpensesService.getMonthlyFinancialResult`,
 * the single financial authority: charges + POS, refunds, expenses, ADR 0006 B fees). Differences are listed with their
 * cause; neither number is changed. Whether the screen should read the authority only is an owner decision (ADR 0007).
 */
type HealthRow = { currency: string; receivedCents: number; refundedCents: number; expensesCents: number; recordedResultCents: number | null }
type Official = {
  month: string; currency: string; kpiSource: string; totalRevenueMonth: number; refundedAmountMonth: number; totalExpensesMonth: number
  netMonthlyResult: number; feesMonth: number; netMonthlyResultAfterFees: number; revenueByOrigin: { pos: { receivedCents: number; refundedCents: number } }
}

export const HEALTH_DIFFERENCE_CAUSES = {
  received: 'O resultado oficial inclui recebimentos do PDV e lê a autoridade financeira (documentos ou razão); esta tela soma só pagamentos de cobranças.',
  refunded: 'O resultado oficial inclui reembolsos do PDV confirmados; esta tela soma só estornos de cobranças não revertidos.',
  expenses: 'O resultado oficial conta despesas sem moeda na moeda da empresa; esta tela só soma despesas classificadas.',
  result: 'O resultado oficial também deduz taxas de liquidação (ADR 0006 B) e é calculado mesmo com despesas não classificadas.',
} as const

export function compareHealthWithAuthority(rows: HealthRow[], official: Official) {
  const row = rows.find((r) => r.currency === official.currency.toUpperCase())
  const pairs: Array<[keyof typeof HEALTH_DIFFERENCE_CAUSES, number | null, number]> = [
    ['received', row?.receivedCents ?? 0, official.totalRevenueMonth],
    ['refunded', row?.refundedCents ?? 0, official.refundedAmountMonth],
    ['expenses', row?.expensesCents ?? 0, official.totalExpensesMonth],
    ['result', row?.recordedResultCents ?? null, official.netMonthlyResultAfterFees],
  ]
  return {
    officialResult: {
      month: official.month, currency: official.currency, kpiSource: official.kpiSource,
      totalRevenueMonth: official.totalRevenueMonth, refundedAmountMonth: official.refundedAmountMonth, totalExpensesMonth: official.totalExpensesMonth,
      netMonthlyResult: official.netMonthlyResult, feesMonth: official.feesMonth, netMonthlyResultAfterFees: official.netMonthlyResultAfterFees,
    },
    differences: pairs.filter(([, health, auth]) => health !== auth)
      .map(([field, healthCents, officialCents]) => ({ field, healthCents, officialCents, cause: HEALTH_DIFFERENCE_CAUSES[field] })),
  }
}
