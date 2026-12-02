import { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'
import { kpiSource, type Period } from './receipt-ledger'
import { ledgerSignals } from './ledger-signals'

/**
 * §30 — single read path for "money received" indicators (Finance overview, executive dashboard, customer spending).
 *
 * - Authority: the organization's KPI source (ADR 0005): LEGACY reads the documents (Payment, PaymentRefund, PosPayment,
 *   PosRefund); LEDGER reads FinancialReceiptEntry. The other source is read in parallel and compared — any difference
 *   is reported (`reconciled: false`) and recorded as a monitoring signal; the selected authority is never silently
 *   replaced (switching back is an ADMIN decision, rollback stays manual and audited).
 * - Currency (R2): amounts are only added within ONE currency, the organization's. Documents in any other currency are
 *   returned separately in `otherCurrencies` and never mixed into the totals (there is no conversion).
 * - Receipts only (R6): sales orders, quotes and charges issued are not receipts and never enter these totals.
 */
type Db = Pick<PrismaService, '$queryRaw'> & Partial<Pick<PrismaService, 'financialLedgerSetting' | 'organization'>>
export type ReceiptOrigin = 'CHARGES' | 'POS'
export type ReceiptScope = { period?: Period; customerId?: string }
export type OriginAmounts = { receivedCents: number; refundedCents: number; netCents: number }
export type CurrencyAmounts = OriginAmounts & { currency: string }
export type AuthorityTotals = OriginAmounts & {
  source: 'LEGACY' | 'LEDGER'
  currency: string
  byOrigin: Record<ReceiptOrigin, OriginAmounts>
  otherCurrencies: CurrencyAmounts[]
  /** Parallel reconciliation of the two sources for exactly this scope; null when the parallel read was skipped. */
  reconciled: boolean | null
}
type Row = { month: string; origin: ReceiptOrigin; currency: string; received: bigint | number; refunded: bigint | number }

const safe = (value: bigint | number | null | undefined) => {
  const n = Number(value ?? 0)
  if (!Number.isSafeInteger(n)) throw new Error('Totais financeiros acima do limite seguro.')
  return n
}
const zero = (): OriginAmounts => ({ receivedCents: 0, refundedCents: 0, netCents: 0 })
const isRow = (r: unknown): r is Row =>
  !!r && typeof r === 'object' && ((r as Row).origin === 'CHARGES' || (r as Row).origin === 'POS') && typeof (r as Row).currency === 'string'

export async function organizationCurrency(db: Partial<Pick<PrismaService, 'organization'>>, orgId: string) {
  const org = await db.organization?.findUnique?.({ where: { id: orgId }, select: { currency: true } })
  const currency = String(org?.currency ?? 'BRL').trim().toUpperCase()
  return /^[A-Z]{3}$/.test(currency) ? currency : 'BRL'
}

const within = (column: Prisma.Sql, period?: Period) =>
  period ? Prisma.sql`${column} >= ${period.gte} AND ${column} < ${period.lt}` : Prisma.sql`TRUE`
const monthOf = (column: Prisma.Sql, timeZone?: string) =>
  timeZone ? Prisma.sql`to_char((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM')` : Prisma.sql`''`

/** Documents — the same rules the legacy KPIs and the reconciliation use (refunds by refund/reversal date). */
async function legacyRows(db: Db, orgId: string, scope: ReceiptScope, timeZone?: string): Promise<Row[]> {
  const customer = (column: Prisma.Sql) => (scope.customerId ? Prisma.sql`${column} = ${scope.customerId}` : Prisma.sql`TRUE`)
  const rows = await db.$queryRaw<unknown[]>(Prisma.sql`
    SELECT month, origin, currency, SUM(received)::bigint AS received, SUM(refunded)::bigint AS refunded FROM (
      SELECT ${monthOf(Prisma.sql`p."paidAt"`, timeZone)} AS month, 'CHARGES' AS origin, upper(c.currency) AS currency, p."amountCents"::bigint AS received, 0::bigint AS refunded
        FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
        WHERE p."orgId" = ${orgId} AND ${within(Prisma.sql`p."paidAt"`, scope.period)} AND ${customer(Prisma.sql`c."customerId"`)}
      UNION ALL
      SELECT ${monthOf(Prisma.sql`r."refundedAt"`, timeZone)}, 'CHARGES', upper(r.currency), 0, r."amountCents"
        FROM "PaymentRefund" r JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId" JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = r."orgId"
        WHERE r."orgId" = ${orgId} AND ${within(Prisma.sql`r."refundedAt"`, scope.period)} AND ${customer(Prisma.sql`c."customerId"`)}
      UNION ALL
      SELECT ${monthOf(Prisma.sql`r."reversedAt"`, timeZone)}, 'CHARGES', upper(r.currency), 0, -r."amountCents"
        FROM "PaymentRefund" r JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId" JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = r."orgId"
        WHERE r."orgId" = ${orgId} AND r."reversedAt" IS NOT NULL AND ${within(Prisma.sql`r."reversedAt"`, scope.period)} AND ${customer(Prisma.sql`c."customerId"`)}
      UNION ALL
      SELECT ${monthOf(Prisma.sql`p."createdAt"`, timeZone)}, 'POS', upper(s.currency), p."amountCents", 0
        FROM "PosPayment" p JOIN "CashRegisterSession" s ON s.id = p."sessionId" AND s."orgId" = p."orgId"
        JOIN "SalesOrder" o ON o.id = p."salesOrderId" AND o."orgId" = p."orgId"
        WHERE p."orgId" = ${orgId} AND ${within(Prisma.sql`p."createdAt"`, scope.period)} AND ${customer(Prisma.sql`o."customerId"`)}
      UNION ALL
      SELECT ${monthOf(Prisma.sql`r."confirmedAt"`, timeZone)}, 'POS', upper(o.currency), 0, r."amountCents"
        FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId"
        WHERE r."orgId" = ${orgId} AND r.status = 'CONFIRMED' AND ${within(Prisma.sql`r."confirmedAt"`, scope.period)} AND ${customer(Prisma.sql`o."customerId"`)}
    ) x GROUP BY 1, 2, 3`)
  return rows.filter(isRow)
}

/** Receipts ledger (ADR 0005 phase 2); the customer comes from the charge or from the POS sale of the entry. */
async function ledgerRows(db: Db, orgId: string, scope: ReceiptScope, timeZone?: string): Promise<Row[]> {
  const customerJoin = scope.customerId
    ? Prisma.sql`LEFT JOIN "Charge" c ON c.id = e."chargeId" AND c."orgId" = e."orgId"
                 LEFT JOIN "SalesOrder" o ON o.id = e."salesOrderId" AND o."orgId" = e."orgId"`
    : Prisma.empty
  const customer = scope.customerId ? Prisma.sql`AND COALESCE(c."customerId", o."customerId") = ${scope.customerId}` : Prisma.empty
  const rows = await db.$queryRaw<unknown[]>(Prisma.sql`
    SELECT ${monthOf(Prisma.sql`e."occurredAt"`, timeZone)} AS month, e.origin::text AS origin, upper(e.currency) AS currency,
           COALESCE(SUM(CASE WHEN e.kind = 'RECEIPT' THEN e."amountCents" ELSE 0 END), 0)::bigint AS received,
           COALESCE(SUM(CASE WHEN e.kind = 'REFUND' THEN e."amountCents" WHEN e.kind = 'REFUND_REVERSAL' THEN -e."amountCents" ELSE 0 END), 0)::bigint AS refunded
    FROM "FinancialReceiptEntry" e ${customerJoin}
    WHERE e."orgId" = ${orgId} AND ${within(Prisma.sql`e."occurredAt"`, scope.period)} ${customer}
    GROUP BY 1, 2, 3`)
  return rows.filter(isRow)
}

const key = (r: Row) => `${r.month}|${r.origin}|${r.currency}`
function sameRows(a: Row[], b: Row[]) {
  const map = (rows: Row[]) => {
    const m = new Map<string, string>()
    for (const r of rows) if (safe(r.received) !== 0 || safe(r.refunded) !== 0) m.set(key(r), `${safe(r.received)}:${safe(r.refunded)}`)
    return m
  }
  const ma = map(a)
  const mb = map(b)
  return ma.size === mb.size && [...ma].every(([k, v]) => mb.get(k) === v)
}

function summarize(rows: Row[], currency: string) {
  const byOrigin: Record<ReceiptOrigin, OriginAmounts> = { CHARGES: zero(), POS: zero() }
  const others = new Map<string, CurrencyAmounts>()
  for (const r of rows) {
    const received = safe(r.received)
    const refunded = safe(r.refunded)
    const target = r.currency === currency ? byOrigin[r.origin] : others.get(r.currency) ?? { currency: r.currency, ...zero() }
    target.receivedCents += received
    target.refundedCents += refunded
    target.netCents = target.receivedCents - target.refundedCents
    if (r.currency !== currency) others.set(r.currency, target as CurrencyAmounts)
  }
  const receivedCents = byOrigin.CHARGES.receivedCents + byOrigin.POS.receivedCents
  const refundedCents = byOrigin.CHARGES.refundedCents + byOrigin.POS.refundedCents
  const otherCurrencies = [...others.values()].filter((o) => o.receivedCents || o.refundedCents).sort((x, y) => x.currency.localeCompare(y.currency))
  return { byOrigin, receivedCents, refundedCents, netCents: receivedCents - refundedCents, otherCurrencies }
}

async function readBoth(db: Db, orgId: string, scope: ReceiptScope, parallel: boolean, timeZone?: string) {
  const [source, currency] = await Promise.all([kpiSource(db, orgId), organizationCurrency(db, orgId)])
  const [legacy, ledger] = await Promise.all([
    source === 'LEGACY' || parallel ? legacyRows(db, orgId, scope, timeZone) : Promise.resolve(null),
    source === 'LEDGER' || parallel ? ledgerRows(db, orgId, scope, timeZone) : Promise.resolve(null),
  ])
  const selected = (source === 'LEDGER' ? ledger : legacy) ?? []
  const reconciled = legacy && ledger ? sameRows(legacy, ledger) : null
  if (reconciled === false) ledgerSignals.record('PARALLEL_DIVERGENCE', orgId)
  return { source, currency, selected, reconciled }
}

/** Totals in the organization's currency from the selected authority, with the parallel reconciliation result. */
export async function receiptsAuthority(db: Db, orgId: string, scope: ReceiptScope = {}, options: { parallel?: boolean } = {}): Promise<AuthorityTotals> {
  const { source, currency, selected, reconciled } = await readBoth(db, orgId, scope, options.parallel !== false)
  return { source, currency, reconciled, ...summarize(selected, currency) }
}

/** Same, per month in the given timezone (organization's). */
export async function receiptsAuthorityByMonth(db: Db, orgId: string, timeZone: string, options: { parallel?: boolean } = {}) {
  const { source, currency, selected, reconciled } = await readBoth(db, orgId, {}, options.parallel !== false, timeZone)
  const byMonth = new Map<string, Row[]>()
  for (const r of selected) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r])
  const months = new Map([...byMonth].map(([month, rows]) => [month, summarize(rows, currency)]))
  return { source, currency, reconciled, months, otherCurrencies: summarize(selected, currency).otherCurrencies }
}
