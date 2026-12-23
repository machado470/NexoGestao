/**
 * §37 (G7 / AUD-36) — applies the rule decided in §34 (`finance-roles.ts`: STAFF, VIEWER and CONTRACTOR never receive
 * amounts from shared screens; charge lists are financial data) to the shared customer and service-order reads that still
 * carried them. Same rule as the dashboard (`dashboard/financial-redaction.ts`) and the timeline (§36, G6); no new policy.
 *
 * Amounts are replaced by `null` (keys kept, so strict contracts stay stable); counts, states and labels are untouched —
 * whether they are financial too is an owner decision (§37, matrix).
 */
const AMOUNT_KEY = /cents$/i
/** Risk factors whose `value`/`threshold` are amounts in cents (the other factors count events). */
const AMOUNT_RISK_FACTOR_CODES: ReadonlySet<string> = new Set(['HIGH_OVERDUE_AMOUNT'])

/** Deep copy of `value` with every numeric `*Cents` field and every amount risk factor replaced by `null`. Never mutates. */
export function redactAmounts<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => redactAmounts(item)) as unknown as T
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  const source = value as Record<string, unknown>
  const amountFactor = typeof source.code === 'string' && AMOUNT_RISK_FACTOR_CODES.has(source.code)
  const out: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(source)) {
    if (AMOUNT_KEY.test(key) && (typeof child === 'number' || typeof child === 'string')) out[key] = null
    else if (amountFactor && (key === 'value' || key === 'threshold')) out[key] = null
    else out[key] = redactAmounts(child)
  }
  return out as T
}

type Workspace = { charges: unknown[]; timeline: Array<{ metadata?: unknown }>; totalSpentCents: number | null; spending?: unknown }

/** Customer workspace for a non-finance reader: no charge list, no total spent, no amounts in the raw timeline metadata. */
export function redactCustomerWorkspace<T extends Workspace>(workspace: T) {
  const { spending: _spending, ...rest } = workspace
  return {
    ...rest,
    charges: [],
    totalSpentCents: null,
    // F2 · Lote 10: o valor vencido das pendências vem das cobranças (dado financeiro, §34). Valores de O.S. e de
    // vendas seguem a matriz da §37 (visíveis na operação).
    ...('pending' in workspace ? { pending: redactAmounts((workspace as any).pending) } : {}),
    timeline: workspace.timeline.map((event) => ({ ...event, metadata: redactAmounts(event.metadata ?? null) })),
    financialDataRestricted: true as const,
  }
}

/** Customers operational summary / risk for a non-finance reader: overdue amounts removed, the rest unchanged. */
export function redactOperationalRisk<T extends object>(summary: T): T & { financialDataRestricted: true } {
  return { ...redactAmounts(summary), financialDataRestricted: true as const }
}

type WithFinancialSummary = { financialSummary?: Record<string, unknown> | null }

/** Service order read model: the linked charge's amount is financial; status/existence drive the operational workflow. */
export function redactServiceOrderCharge<T extends WithFinancialSummary>(order: T): T {
  if (!order?.financialSummary) return order
  return { ...order, financialSummary: { ...order.financialSummary, chargeAmountCents: null } }
}
