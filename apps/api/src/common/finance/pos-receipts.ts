import { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'

/**
 * ADR 0005 phase 1 — READ-ONLY composition of POS (counter) receipts into Finance reports. The POS cash register is the
 * authority of these receipts (PosPayment / PosRefund); Finance never writes them and they never become Charge/Payment.
 * A POS sale can never have a Charge (database guard), so adding both origins does not double count revenue.
 *
 * - received: POS payments by their recording time (cash already net of change).
 * - refunded: CONFIRMED POS refunds by their confirmation time (cash refunds are confirmed when recorded).
 * - pendingRefund: non-cash refunds awaiting manual confirmation — reported, NOT deducted until confirmed.
 */
export type PosReceiptTotals = {
  origin: 'POS'
  receivedCents: number
  paymentsCount: number
  refundedCents: number
  pendingRefundCents: number
  pendingRefundCount: number
  netCents: number
}
type Period = { gte: Date; lt: Date }

const safe = (value: bigint | number | null | undefined) => {
  const n = Number(value ?? 0)
  if (!Number.isSafeInteger(n)) throw new Error('Totais do PDV acima do limite seguro.')
  return n
}

export async function posReceiptTotals(db: Pick<PrismaService, '$queryRaw'>, orgId: string, period?: Period): Promise<PosReceiptTotals> {
  const inPeriod = (column: Prisma.Sql) => (period ? Prisma.sql`${column} >= ${period.gte} AND ${column} < ${period.lt}` : Prisma.sql`TRUE`)
  // One statement, one snapshot.
  const [row] = await db.$queryRaw<Array<{ received: bigint; payments: bigint; refunded: bigint; pending: bigint; pending_count: bigint }>>(Prisma.sql`
    SELECT
      (SELECT COALESCE(SUM(p."amountCents"), 0) FROM "PosPayment" p WHERE p."orgId" = ${orgId} AND ${inPeriod(Prisma.sql`p."createdAt"`)}) AS received,
      (SELECT COUNT(*) FROM "PosPayment" p WHERE p."orgId" = ${orgId} AND ${inPeriod(Prisma.sql`p."createdAt"`)}) AS payments,
      (SELECT COALESCE(SUM(r."amountCents"), 0) FROM "PosRefund" r
        WHERE r."orgId" = ${orgId} AND r.status = 'CONFIRMED' AND ${inPeriod(Prisma.sql`r."confirmedAt"`)}) AS refunded,
      (SELECT COALESCE(SUM(r."amountCents"), 0) FROM "PosRefund" r
        WHERE r."orgId" = ${orgId} AND r.status = 'PENDING_CONFIRMATION' AND ${inPeriod(Prisma.sql`r."createdAt"`)}) AS pending,
      (SELECT COUNT(*) FROM "PosRefund" r
        WHERE r."orgId" = ${orgId} AND r.status = 'PENDING_CONFIRMATION' AND ${inPeriod(Prisma.sql`r."createdAt"`)}) AS pending_count
  `)
  const receivedCents = safe(row?.received)
  const refundedCents = safe(row?.refunded)
  return {
    origin: 'POS',
    receivedCents,
    paymentsCount: safe(row?.payments),
    refundedCents,
    pendingRefundCents: safe(row?.pending),
    pendingRefundCount: safe(row?.pending_count),
    netCents: receivedCents - refundedCents,
  }
}

/** Per month in the organization's timezone (§29; UTC when the timezone is unknown). */
export async function posReceiptsByMonth(db: Pick<PrismaService, '$queryRaw'>, orgId: string, timeZone = 'UTC') {
  const rows = await db.$queryRaw<Array<{ month: string; received: bigint; refunded: bigint }>>(Prisma.sql`
    SELECT month, SUM(received) AS received, SUM(refunded) AS refunded FROM (
      SELECT to_char((p."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM') AS month, p."amountCents"::bigint AS received, 0::bigint AS refunded
        FROM "PosPayment" p WHERE p."orgId" = ${orgId}
      UNION ALL
      SELECT to_char((r."confirmedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}, 'YYYY-MM'), 0, r."amountCents"
        FROM "PosRefund" r WHERE r."orgId" = ${orgId} AND r.status = 'CONFIRMED'
    ) x GROUP BY month`)
  return new Map(rows.map((r) => [r.month, { receivedCents: safe(r.received), refundedCents: safe(r.refunded) }]))
}

/**
 * §29 — POS receipts of the sales of ONE identified customer (optional customer on the POS, §26): payments minus
 * confirmed refunds, optionally within a period. Anonymous sales never count for a customer.
 */
export async function posReceiptsForCustomer(db: Pick<PrismaService, '$queryRaw'>, orgId: string, customerId: string) {
  const [row] = await db.$queryRaw<Array<{ received: bigint; refunded: bigint }>>(Prisma.sql`
    SELECT
      (SELECT COALESCE(SUM(p."amountCents"), 0) FROM "PosPayment" p JOIN "SalesOrder" o ON o.id = p."salesOrderId" AND o."orgId" = p."orgId"
        WHERE p."orgId" = ${orgId} AND o."customerId" = ${customerId}) AS received,
      (SELECT COALESCE(SUM(r."amountCents"), 0) FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId"
        WHERE r."orgId" = ${orgId} AND o."customerId" = ${customerId} AND r.status = 'CONFIRMED') AS refunded`)
  return safe(row?.received) - safe(row?.refunded)
}
