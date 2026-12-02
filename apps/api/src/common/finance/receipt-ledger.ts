import { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'

/**
 * ADR 0005 phase 2 — read helpers of the unified receipts ledger (FinancialReceiptEntry). Amounts are positive; the
 * kind gives the sign: RECEIPT (+received), REFUND (+refunded), REFUND_REVERSAL (−refunded, the refund was undone).
 */
type Db = Pick<PrismaService, '$queryRaw'>
export type Period = { gte: Date; lt: Date }
export type OriginTotals = { receivedCents: number; refundedCents: number; netCents: number; receiptsCount: number }
export type LedgerTotals = { CHARGES: OriginTotals; POS: OriginTotals }

const safe = (value: bigint | number | null | undefined) => {
  const n = Number(value ?? 0)
  if (!Number.isSafeInteger(n)) throw new Error('Totais do razão acima do limite seguro.')
  return n
}
const zero = (): OriginTotals => ({ receivedCents: 0, refundedCents: 0, netCents: 0, receiptsCount: 0 })

export async function ledgerTotals(db: Db, orgId: string, period?: Period): Promise<LedgerTotals> {
  const where = period ? Prisma.sql`AND e."occurredAt" >= ${period.gte} AND e."occurredAt" < ${period.lt}` : Prisma.empty
  const rows = await db.$queryRaw<Array<{ origin: 'CHARGES' | 'POS'; received: bigint; refunded: bigint; receipts: bigint }>>(Prisma.sql`
    SELECT e.origin::text AS origin,
           COALESCE(SUM(CASE WHEN e.kind = 'RECEIPT' THEN e."amountCents" ELSE 0 END), 0)::bigint AS received,
           COALESCE(SUM(CASE WHEN e.kind = 'REFUND' THEN e."amountCents" WHEN e.kind = 'REFUND_REVERSAL' THEN -e."amountCents" ELSE 0 END), 0)::bigint AS refunded,
           COUNT(*) FILTER (WHERE e.kind = 'RECEIPT') AS receipts
    FROM "FinancialReceiptEntry" e WHERE e."orgId" = ${orgId} ${where}
    GROUP BY e.origin`)
  const totals: LedgerTotals = { CHARGES: zero(), POS: zero() }
  for (const r of rows) {
    const received = safe(r.received)
    const refunded = safe(r.refunded)
    totals[r.origin] = { receivedCents: received, refundedCents: refunded, netCents: received - refunded, receiptsCount: safe(r.receipts) }
  }
  return totals
}

/** Per month in the organization's timezone (§29; UTC when the timezone is unknown). */
export async function ledgerByMonth(db: Db, orgId: string, timeZone = 'UTC') {
  const rows = await db.$queryRaw<Array<{ month: string; origin: 'CHARGES' | 'POS'; received: bigint; refunded: bigint }>>(Prisma.sql`
    SELECT to_char((e."occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM') AS month, e.origin::text AS origin,
           COALESCE(SUM(CASE WHEN e.kind = 'RECEIPT' THEN e."amountCents" ELSE 0 END), 0)::bigint AS received,
           COALESCE(SUM(CASE WHEN e.kind = 'REFUND' THEN e."amountCents" WHEN e.kind = 'REFUND_REVERSAL' THEN -e."amountCents" ELSE 0 END), 0)::bigint AS refunded
    FROM "FinancialReceiptEntry" e WHERE e."orgId" = ${orgId}
    GROUP BY 1, 2`)
  const months = new Map<string, LedgerTotals>()
  for (const r of rows) {
    const m = months.get(r.month) ?? { CHARGES: zero(), POS: zero() }
    const received = safe(r.received)
    const refunded = safe(r.refunded)
    m[r.origin] = { receivedCents: received, refundedCents: refunded, netCents: received - refunded, receiptsCount: 0 }
    months.set(r.month, m)
  }
  return months
}

/** Which source the financial KPIs read: LEGACY (documents) until an ADMIN switches after a clean reconciliation. */
export async function kpiSource(db: Partial<Pick<PrismaService, 'financialLedgerSetting'>>, orgId: string): Promise<'LEGACY' | 'LEDGER'> {
  const setting = await db.financialLedgerSetting?.findUnique({ where: { orgId }, select: { kpiSource: true } })
  return setting?.kpiSource ?? 'LEGACY'
}

/** Organization timezone validated by Intl (falls back to UTC), and its "YYYY-MM" for an instant. */
export function safeTimeZone(timeZone: string | null | undefined) {
  try {
    if (timeZone) {
      new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(0))
      return timeZone
    }
  } catch {
    /* invalid IANA name */
  }
  return 'UTC'
}
export function monthIn(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date)
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`
}
