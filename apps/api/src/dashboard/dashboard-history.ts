import { Prisma } from '@prisma/client'
import type { PrismaService } from '../prisma/prisma.service'

export type DashboardHistoryDays = 30 | 60 | 90

type HistoryRow = {
  week: string
  receivedCents: bigint
  appointments: bigint
  completedOrders: bigint
}

export async function readDashboardHistory(
  db: Pick<PrismaService, '$queryRaw'>,
  orgId: string,
  days: DashboardHistoryDays,
  includeFinance: boolean,
) {
  const rows = await db.$queryRaw<HistoryRow[]>(Prisma.sql`
    WITH period AS (
      SELECT timezone, (CURRENT_TIMESTAMP AT TIME ZONE timezone)::date - (${days}::int - 1) AS first_day
      FROM "Organization" WHERE id = ${orgId}
    ), bounds AS (
      SELECT *, (first_day::timestamp AT TIME ZONE timezone) AT TIME ZONE 'UTC' AS starts_at,
        (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AS ends_at
      FROM period
    ), events AS (
      SELECT p."paidAt" AS event_at, p."amountCents" AS cents, 0 AS appointments, 0 AS orders
      FROM "Payment" p
      JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
      CROSS JOIN bounds b
      WHERE ${includeFinance} AND p."orgId" = ${orgId} AND c.currency = 'BRL'
        AND p."paidAt" >= b.starts_at AND p."paidAt" <= b.ends_at
      UNION ALL
      SELECT a."startsAt", 0, 1, 0
      FROM "Appointment" a CROSS JOIN bounds b
      WHERE a."orgId" = ${orgId} AND a.status <> 'CANCELED'
        AND a."startsAt" >= b.starts_at AND a."startsAt" <= b.ends_at
      UNION ALL
      SELECT o."finishedAt", 0, 0, 1
      FROM "ServiceOrder" o CROSS JOIN bounds b
      WHERE o."orgId" = ${orgId} AND o.status = 'DONE'
        AND o."finishedAt" >= b.starts_at AND o."finishedAt" <= b.ends_at
    ), counts AS (
      SELECT (((e.event_at AT TIME ZONE 'UTC' AT TIME ZONE b.timezone)::date - b.first_day) / 7) AS bucket,
        SUM(e.cents) AS received, SUM(e.appointments) AS appointments, SUM(e.orders) AS orders
      FROM events e CROSS JOIN bounds b GROUP BY 1
    )
    SELECT to_char(b.first_day + bucket.number * 7, 'YYYY-MM-DD') AS week,
      COALESCE(c.received, 0) AS "receivedCents",
      COALESCE(c.appointments, 0) AS appointments,
      COALESCE(c.orders, 0) AS "completedOrders"
    FROM bounds b CROSS JOIN generate_series(0, (${days}::int - 1) / 7) AS bucket(number)
    LEFT JOIN counts c ON c.bucket = bucket.number
    ORDER BY bucket.number
  `)
  return rows.map(row => ({
    week: row.week,
    receivedCents: includeFinance ? Number(row.receivedCents) : null,
    appointments: Number(row.appointments),
    completedOrders: Number(row.completedOrders),
  }))
}
