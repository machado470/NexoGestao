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

/** Wall-clock parts of an instant in a timezone. */
function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
  return { year: Number(get('year')), month: Number(get('month')), day: Number(get('day')), hour: Number(get('hour')), minute: Number(get('minute')), second: Number(get('second')), weekday }
}
/** Offset (ms) of the timezone at an instant: wall clock read as UTC minus the instant. */
function offsetAt(instant: number, timeZone: string) {
  const p = zonedParts(new Date(instant), timeZone)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000
}
/** The instant of 00:00 of a local calendar day in a timezone (DST-safe: the offset is re-read at the result). */
export function zonedMidnight(year: number, month: number, day: number, timeZone: string) {
  const wall = Date.UTC(year, month - 1, day)
  let instant = wall - offsetAt(wall, timeZone)
  const corrected = wall - offsetAt(instant, timeZone)
  if (corrected !== instant) instant = corrected
  return new Date(instant)
}
/**
 * §30 (R1) — start of the current week (Sunday 00:00, the dashboard's existing convention) in the organization's
 * timezone, and the start of the previous week. Before, the server's timezone defined the boundaries.
 */
export function weekStartsIn(now: Date, timeZone: string) {
  const p = zonedParts(now, timeZone)
  const local = (days: number) => {
    const d = new Date(Date.UTC(p.year, p.month - 1, p.day - p.weekday + days))
    return zonedMidnight(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), timeZone)
  }
  return { current: local(0), previous: local(-7) }
}

/** §31 — [start, end) of the local calendar day of an instant in a timezone (DST-safe; a day can be 23 or 25 h). */
export function dayBoundsIn(now: Date, timeZone: string) {
  const p = zonedParts(now, timeZone)
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1))
  return { start: zonedMidnight(p.year, p.month, p.day, timeZone), end: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), timeZone) }
}

/**
 * §31 — [start, end) for an inclusive range of local dates "YYYY-MM-DD" in a timezone. Null when a date is malformed,
 * does not exist or the range is reversed.
 */
export function localDateRange(from: string, to: string, timeZone: string) {
  const parse = (s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '')
    if (!m) return null
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
    const check = new Date(Date.UTC(y, mo - 1, d))
    return check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d && y >= 2000 ? check : null
  }
  const a = parse(from), b = parse(to)
  if (!a || !b || b < a) return null
  const after = new Date(b.getTime() + 86_400_000)
  return {
    start: zonedMidnight(a.getUTCFullYear(), a.getUTCMonth() + 1, a.getUTCDate(), timeZone),
    end: zonedMidnight(after.getUTCFullYear(), after.getUTCMonth() + 1, after.getUTCDate(), timeZone),
    days: Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1,
  }
}

/** §31 — "YYYY-MM-DD HH:mm:ss" wall clock of an instant in a timezone (for accountant-facing exports). */
export function localDateTime(date: Date, timeZone: string) {
  const p = zonedParts(date, timeZone)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${p.year}-${two(p.month)}-${two(p.day)} ${two(p.hour)}:${two(p.minute)}:${two(p.second)}`
}

/** §32 — calendar parts (year, month, day, hour, weekday 0 = Sunday) of an instant in a timezone. */
export function localParts(date: Date, timeZone: string) {
  return zonedParts(date, timeZone)
}

/** §32 — the instant of HH:00 of a local calendar day (DST-safe like `zonedMidnight`; day/month may overflow). */
export function zonedAt(year: number, month: number, day: number, hour: number, timeZone: string) {
  const wall = Date.UTC(year, month - 1, day, hour)
  let instant = wall - offsetAt(wall, timeZone)
  const corrected = wall - offsetAt(instant, timeZone)
  if (corrected !== instant) instant = corrected
  return new Date(instant)
}
