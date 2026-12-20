/**
 * §34 — the executive dashboard is shared by every role, but amounts, receipts and charge lists are financial data
 * (`/finance/*` and the web `finance:read` are ADMIN/MANAGER). For other roles the API removes them before the response
 * leaves the server: the web already hid these cards, but the JSON still carried every amount.
 */
const METRIC_AMOUNTS = [
  'weeklyRevenueInCents', 'refundedWeeklyAmountInCents', 'netWeeklyRevenueInCents', 'posNetWeeklyRevenueInCents',
  'pendingPaymentsInCents', 'totalRevenueInCents', 'paidRevenueInCents', 'posNetRevenueInCents', 'pendingRevenueInCents',
] as const
const METRIC_FINANCIAL_COUNTS = ['paymentsReceivedCount', 'chargesGenerated'] as const
const FINANCIAL_COMPARISONS = ['revenueReceivedPct', 'overdueChargesPct'] as const

export function redactFinancialMetrics<T extends Record<string, any>>(metrics: T): T {
  const out: Record<string, any> = { ...metrics }
  for (const k of [...METRIC_AMOUNTS, ...METRIC_FINANCIAL_COUNTS]) if (k in out) out[k] = null
  if (out.comparison) out.comparison = { ...out.comparison, ...Object.fromEntries(FINANCIAL_COMPARISONS.map((k) => [k, null])) }
  if (out.whatsappSignals) out.whatsappSignals = { ...out.whatsappSignals, ignoredCharges: null }
  delete out.financialAuthority
  out.financialDataRestricted = true
  return out as T
}

export function redactFinancialAlerts<T extends Record<string, any>>(alerts: T): T {
  const out: Record<string, any> = { ...alerts }
  out.operationalQueue = (alerts.operationalQueue ?? []).filter((i: any) => i.type !== 'OVERDUE_CHARGE' && !i.chargeId && i.amountCents === undefined)
  if (alerts.operationalQueueTotals) {
    const { OVERDUE_CHARGE: _financial, ...visible } = alerts.operationalQueueTotals
    out.operationalQueueTotals = visible
  }
  out.overdueCharges = null
  out.customersWithPending = null
  out.doneOrdersWithoutCharge = null
  out.financialDataRestricted = true
  return out as T
}
