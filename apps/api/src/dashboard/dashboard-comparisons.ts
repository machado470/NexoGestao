import { Prisma } from '@prisma/client'
import type { PrismaService } from '../prisma/prisma.service'
import { safeTimeZone } from '../common/finance/receipt-ledger'
import {
  monthToDateVsPrevious,
  percentChange,
  rollingDaysVsPrevious,
  serializeWindow,
  type EquivalentPeriods,
} from '../common/equivalent-periods'

/**
 * Dashboard Original V5 — real comparisons between equivalent periods in the
 * organization's timezone. Nothing here estimates or interpolates: a comparison
 * without a base (previous = 0) has `changePct: null`, and snapshot counts that
 * have no history are returned without a comparison.
 */
export type PerformanceDays = 7 | 30 | 90

type Db = Pick<PrismaService, 'organization' | 'customer' | 'serviceOrder' | 'payment' | '$queryRaw'>

export const ACTIVE_SERVICE_ORDER_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] as const

async function organizationClock(db: Pick<PrismaService, 'organization'>, orgId: string) {
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { timezone: true, currency: true } })
  const currency = String(org?.currency ?? 'BRL').trim().toUpperCase()
  return {
    timeZone: safeTimeZone(org?.timezone),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : 'BRL',
  }
}

const range = (window: { from: Date; to: Date }) => ({ gte: window.from, lt: window.to })

function comparison(current: number, previous: number, periods: EquivalentPeriods) {
  return {
    current,
    previous,
    changePct: percentChange(current, previous),
    currentPeriod: serializeWindow(periods.current),
    previousPeriod: serializeWindow(periods.previous),
  }
}

/**
 * Customers and service orders: month-to-date vs. the same elapsed span of the previous month,
 * plus the current snapshot of active orders (OPEN, ASSIGNED, IN_PROGRESS) and the overdue
 * orders of that same population, so ratios never mix populations.
 */
export async function readKpiComparison(db: Db, orgId: string, now = new Date()) {
  const { timeZone } = await organizationClock(db, orgId)
  const month = monthToDateVsPrevious(now, timeZone)
  const active = { orgId, status: { in: [...ACTIVE_SERVICE_ORDER_STATUSES] } }
  const [newCustomers, previousCustomers, activeOrders, overdueActiveOrders, openedOrders, previousOpenedOrders, completedOrders, previousCompletedOrders] = await Promise.all([
    db.customer.count({ where: { orgId, createdAt: range(month.current) } }),
    db.customer.count({ where: { orgId, createdAt: range(month.previous) } }),
    db.serviceOrder.count({ where: active }),
    db.serviceOrder.count({ where: { ...active, dueDate: { lt: now } } }),
    db.serviceOrder.count({ where: { orgId, createdAt: range(month.current) } }),
    db.serviceOrder.count({ where: { orgId, createdAt: range(month.previous) } }),
    db.serviceOrder.count({ where: { orgId, status: 'DONE', finishedAt: range(month.current) } }),
    db.serviceOrder.count({ where: { orgId, status: 'DONE', finishedAt: range(month.previous) } }),
  ])
  return {
    timezone: timeZone,
    generatedAt: now.toISOString(),
    basis: 'month_to_date_vs_previous_month_same_elapsed_time',
    newCustomers: comparison(newCustomers, previousCustomers, month),
    serviceOrders: {
      active: activeOrders,
      overdueActive: overdueActiveOrders,
      activeStatuses: [...ACTIVE_SERVICE_ORDER_STATUSES],
      opened: comparison(openedOrders, previousOpenedOrders, month),
      completed: comparison(completedOrders, previousCompletedOrders, month),
    },
  }
}

type DailyRow = { day: string; cents: bigint | number | null; payments: bigint | number }

/**
 * Payments registered (Payment.paidAt) in the organization currency: the last `days` civil days
 * until now, day by day, vs. the previous `days` days truncated to the same elapsed time.
 * Payments only — not sales and not invoicing.
 */
export async function readPerformance(db: Db, orgId: string, days: PerformanceDays, now = new Date()) {
  const { timeZone, currency } = await organizationClock(db, orgId)
  const periods = rollingDaysVsPrevious(now, timeZone, days)
  const [rows, previous] = await Promise.all([
    db.$queryRaw<DailyRow[]>(Prisma.sql`
      SELECT to_char((p."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date, 'YYYY-MM-DD') AS day,
        SUM(p."amountCents") AS cents, COUNT(*) AS payments
      FROM "Payment" p
      JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
      WHERE p."orgId" = ${orgId} AND upper(c.currency) = ${currency}
        AND p."paidAt" >= ${periods.current.from} AND p."paidAt" < ${periods.current.to}
      GROUP BY 1
    `),
    db.payment.aggregate({
      where: { orgId, paidAt: range(periods.previous), charge: { orgId, currency: { equals: currency, mode: 'insensitive' } } },
      _sum: { amountCents: true },
      _count: { _all: true },
    }),
  ])
  const byDay = new Map(rows.map(row => [row.day, { cents: Number(row.cents ?? 0), payments: Number(row.payments) }]))
  const daily = civilDays(periods.current.from, days, timeZone).map(date => ({
    date,
    receivedCents: byDay.get(date)?.cents ?? 0,
    payments: byDay.get(date)?.payments ?? 0,
  }))
  const currentTotal = daily.reduce((sum, day) => sum + day.receivedCents, 0)
  const previousTotal = previous._sum.amountCents ?? 0
  return {
    metric: 'payments_registered',
    timezone: timeZone,
    currency,
    days,
    generatedAt: now.toISOString(),
    current: { ...serializeWindow(periods.current), totalCents: currentTotal, payments: daily.reduce((sum, day) => sum + day.payments, 0) },
    previous: { ...serializeWindow(periods.previous), totalCents: previousTotal, payments: previous._count._all },
    changePct: percentChange(currentTotal, previousTotal),
    daily,
  }
}

/** Civil dates (YYYY-MM-DD) of `count` consecutive days starting at the civil day of `from`. */
export function civilDays(from: Date, count: number, timeZone: string) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const first = format.format(from)
  const base = Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1, Number(first.slice(8, 10)))
  return Array.from({ length: count }, (_, index) => new Date(base + index * 86_400_000).toISOString().slice(0, 10))
}
