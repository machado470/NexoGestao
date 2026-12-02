import {
  BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query,
  UnauthorizedException, UseGuards,
} from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator'
import { createHash } from 'crypto'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { refundedAmount } from '../common/finance/refunded-amount'
import { posReceiptTotals } from '../common/finance/pos-receipts'
import { kpiSource, ledgerTotals, type Period } from '../common/finance/receipt-ledger'
import { zonedMonthBounds } from '../common/zoned-month'

const INT_MAX = 2_147_483_647
const SAMPLE = 10

export class SettleReceiptDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string
  @IsInt() @Min(0) @Max(INT_MAX) feeCents!: number
  /** Date the money was credited (bank/acquirer statement), checked by the database against the receipt date. */
  @IsISO8601() settledAt!: string
  @IsOptional() @IsString() @MaxLength(120) reference?: string
}
export class VoidSettlementDto {
  @IsString() @MinLength(3) @MaxLength(200) reason!: string
}
export class KpiSourceDto {
  @IsIn(['LEDGER', 'LEGACY']) target!: 'LEDGER' | 'LEGACY'
}

type Discrepancy = { check: string; count: number; sample: string[] }
type OriginCompare = { legacy: { receivedCents: number; refundedCents: number }; ledger: { receivedCents: number; refundedCents: number }; matches: boolean }

/**
 * ADR 0005 phase 2 — unified receipts ledger. Entries are written by database triggers in the same transaction as their
 * source document (Payment, PaymentRefund and its reversal, PosPayment, confirmed PosRefund) or by the verified
 * backfill; this service only READS them, settles non-cash receipts manually and switches the KPI source after a clean
 * parallel reconciliation. Charge/Payment, the cash register and stock keep their authority.
 */
@Injectable()
export class FinancialLedgerService {
  constructor(private readonly prisma: PrismaService) {}

  private hash(value: unknown) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex')
  }

  private async period(orgId: string, month?: string): Promise<(Period & { month: string }) | undefined> {
    if (!month) return undefined
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } })
    try {
      const r = zonedMonthBounds(org?.timezone as string, month)
      return { gte: r.start, lt: r.end, month: r.month }
    } catch {
      throw new BadRequestException('Mês inválido. Use AAAA-MM.')
    }
  }

  /**
   * Parallel reconciliation: totals by the documents (the current KPI rules) versus totals by the ledger, plus
   * document-level checks over the whole history (missing entries, orphan entries, value/date/method/currency
   * mismatches, duplicates). MATCHED only when every comparison and check is clean.
   */
  async reconcile(orgId: string, month?: string) {
    const period = await this.period(orgId, month)
    const legacyCharges = await this.prisma.payment.aggregate({ where: { orgId, ...(period ? { paidAt: { gte: period.gte, lt: period.lt } } : {}) }, _sum: { amountCents: true } })
    const legacyChargeRefunds = await refundedAmount(this.prisma, { orgId, ...(period ? { paidAt: { gte: period.gte, lt: period.lt } } : {}) })
    const legacyPos = await posReceiptTotals(this.prisma, orgId, period)
    const ledger = await ledgerTotals(this.prisma, orgId, period)
    const compare = (legacy: { receivedCents: number; refundedCents: number }, l: { receivedCents: number; refundedCents: number }): OriginCompare => ({
      legacy, ledger: { receivedCents: l.receivedCents, refundedCents: l.refundedCents },
      matches: legacy.receivedCents === l.receivedCents && legacy.refundedCents === l.refundedCents,
    })
    const totals = {
      CHARGES: compare({ receivedCents: legacyCharges._sum.amountCents ?? 0, refundedCents: legacyChargeRefunds }, ledger.CHARGES),
      POS: compare({ receivedCents: legacyPos.receivedCents, refundedCents: legacyPos.refundedCents }, ledger.POS),
    }
    const checks = await this.documentChecks(orgId)
    const byCurrency = await this.prisma.$queryRaw<Array<{ currency: string; received: bigint; refunded: bigint }>>`
      SELECT currency,
             COALESCE(SUM(CASE WHEN kind = 'RECEIPT' THEN "amountCents" ELSE 0 END), 0)::bigint AS received,
             COALESCE(SUM(CASE WHEN kind = 'REFUND' THEN "amountCents" WHEN kind = 'REFUND_REVERSAL' THEN -"amountCents" ELSE 0 END), 0)::bigint AS refunded
      FROM "FinancialReceiptEntry" WHERE "orgId" = ${orgId}
        ${period ? Prisma.sql`AND "occurredAt" >= ${period.gte} AND "occurredAt" < ${period.lt}` : Prisma.empty}
      GROUP BY currency ORDER BY currency`
    const dimensions = await this.dimensionCompare(orgId, period)
    const matched = totals.CHARGES.matches && totals.POS.matches && checks.every((c) => c.count === 0)
      && dimensions.byMethod.every((m) => m.matches) && dimensions.byCurrencyCompare.every((c) => c.matches)
    return {
      status: matched ? ('MATCHED' as const) : ('DIVERGED' as const),
      scope: period ? { month: period.month } : { month: null },
      generatedAt: new Date().toISOString(),
      totals,
      checks,
      byCurrency: byCurrency.map((c) => ({ currency: c.currency, receivedCents: Number(c.received), refundedCents: Number(c.refunded) })),
      // §29: the same comparison by payment method and by currency (documents × ledger).
      byMethod: dimensions.byMethod,
      byCurrencyCompare: dimensions.byCurrencyCompare,
      policy:
        'Conciliação paralela: os totais pelos documentos (regra atual dos KPIs) são comparados aos totais do razão, e cada documento precisa ter exatamente uma entrada com o mesmo valor, data, forma e moeda. Divergência bloqueia a troca dos KPIs para o razão.',
    }
  }

  /**
   * §29 — documents × ledger by (origin, payment method) and by currency, with the same date rules as the KPIs:
   * payments by paidAt/createdAt, provider refunds by refundedAt minus reversals by reversedAt, POS refunds by
   * confirmedAt. Every pair must match.
   */
  private async dimensionCompare(orgId: string, period?: Period) {
    const within = (col: Prisma.Sql) => (period ? Prisma.sql`${col} >= ${period.gte} AND ${col} < ${period.lt}` : Prisma.sql`TRUE`)
    const legacy = await this.prisma.$queryRaw<Array<{ origin: string; method: string; currency: string; received: bigint; refunded: bigint }>>`
      SELECT origin, method, currency, SUM(received)::bigint AS received, SUM(refunded)::bigint AS refunded FROM (
        SELECT 'CHARGES' AS origin, p.method::text AS method, upper(c.currency) AS currency, p."amountCents"::bigint AS received, 0::bigint AS refunded
          FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId" WHERE p."orgId" = ${orgId} AND ${within(Prisma.sql`p."paidAt"`)}
        UNION ALL
        SELECT 'CHARGES', p.method::text, upper(r.currency), 0, r."amountCents"
          FROM "PaymentRefund" r JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId" WHERE r."orgId" = ${orgId} AND ${within(Prisma.sql`r."refundedAt"`)}
        UNION ALL
        SELECT 'CHARGES', p.method::text, upper(r.currency), 0, -r."amountCents"
          FROM "PaymentRefund" r JOIN "Payment" p ON p.id = r."paymentId" AND p."orgId" = r."orgId" WHERE r."orgId" = ${orgId} AND r."reversedAt" IS NOT NULL AND ${within(Prisma.sql`r."reversedAt"`)}
        UNION ALL
        SELECT 'POS', p.method::text, s.currency, p."amountCents", 0
          FROM "PosPayment" p JOIN "CashRegisterSession" s ON s.id = p."sessionId" AND s."orgId" = p."orgId" WHERE p."orgId" = ${orgId} AND ${within(Prisma.sql`p."createdAt"`)}
        UNION ALL
        SELECT 'POS', r.method::text, o.currency, 0, r."amountCents"
          FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId" WHERE r."orgId" = ${orgId} AND r.status = 'CONFIRMED' AND ${within(Prisma.sql`r."confirmedAt"`)}
      ) x GROUP BY 1, 2, 3`
    const ledger = await this.prisma.$queryRaw<Array<{ origin: string; method: string; currency: string; received: bigint; refunded: bigint }>>`
      SELECT origin::text AS origin, method::text AS method, currency,
             COALESCE(SUM(CASE WHEN kind = 'RECEIPT' THEN "amountCents" ELSE 0 END), 0)::bigint AS received,
             COALESCE(SUM(CASE WHEN kind = 'REFUND' THEN "amountCents" WHEN kind = 'REFUND_REVERSAL' THEN -"amountCents" ELSE 0 END), 0)::bigint AS refunded
      FROM "FinancialReceiptEntry" WHERE "orgId" = ${orgId} AND ${within(Prisma.sql`"occurredAt"`)} GROUP BY 1, 2, 3`
    const group = (rows: typeof legacy, key: (r: (typeof legacy)[number]) => string) => {
      const map = new Map<string, { receivedCents: number; refundedCents: number }>()
      for (const r of rows) {
        const k = key(r)
        const cur = map.get(k) ?? { receivedCents: 0, refundedCents: 0 }
        map.set(k, { receivedCents: cur.receivedCents + Number(r.received), refundedCents: cur.refundedCents + Number(r.refunded) })
      }
      return map
    }
    const compareBy = (key: (r: (typeof legacy)[number]) => string) => {
      const l = group(legacy, key)
      const g = group(ledger, key)
      return [...new Set([...l.keys(), ...g.keys()])].sort().map((k) => {
        const a = l.get(k) ?? { receivedCents: 0, refundedCents: 0 }
        const b = g.get(k) ?? { receivedCents: 0, refundedCents: 0 }
        return { key: k, legacy: a, ledger: b, matches: a.receivedCents === b.receivedCents && a.refundedCents === b.refundedCents }
      })
    }
    return {
      byMethod: compareBy((r) => `${r.origin}|${r.method}`).map(({ key, ...rest }) => ({ origin: key.split('|')[0], method: key.split('|')[1], ...rest })),
      byCurrencyCompare: compareBy((r) => r.currency).map(({ key, ...rest }) => ({ currency: key, ...rest })),
    }
  }

  /** Whole-history document checks (the period does not apply: a missing entry is a problem whatever its date). */
  private async documentChecks(orgId: string): Promise<Discrepancy[]> {
    const run = async (check: string, query: Prisma.Sql) => {
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>(query)
      const [{ n }] = await this.prisma.$queryRaw<Array<{ n: bigint }>>(Prisma.sql`SELECT COUNT(*) AS n FROM (${query}) x`)
      return { check, count: Number(n), sample: rows.slice(0, SAMPLE).map((r) => r.id) }
    }
    const entry = (type: string) => Prisma.sql`SELECT 1 FROM "FinancialReceiptEntry" e WHERE e."orgId" = ${orgId} AND e."sourceType"::text = ${type}`
    return Promise.all([
      run('CHARGE_PAYMENT_WITHOUT_ENTRY', Prisma.sql`SELECT p.id FROM "Payment" p WHERE p."orgId" = ${orgId} AND NOT EXISTS (${entry('CHARGE_PAYMENT')} AND e."sourceId" = p.id)`),
      run('CHARGE_REFUND_WITHOUT_ENTRY', Prisma.sql`SELECT r.id FROM "PaymentRefund" r WHERE r."orgId" = ${orgId} AND NOT EXISTS (${entry('CHARGE_REFUND')} AND e."sourceId" = r.id)`),
      run('CHARGE_REFUND_REVERSAL_WITHOUT_ENTRY', Prisma.sql`SELECT r.id FROM "PaymentRefund" r WHERE r."orgId" = ${orgId} AND r."reversedAt" IS NOT NULL AND NOT EXISTS (${entry('CHARGE_REFUND_REVERSAL')} AND e."sourceId" = r.id)`),
      run('POS_PAYMENT_WITHOUT_ENTRY', Prisma.sql`SELECT p.id FROM "PosPayment" p WHERE p."orgId" = ${orgId} AND NOT EXISTS (${entry('POS_PAYMENT')} AND e."sourceId" = p.id)`),
      run('POS_REFUND_WITHOUT_ENTRY', Prisma.sql`SELECT r.id FROM "PosRefund" r WHERE r."orgId" = ${orgId} AND r.status = 'CONFIRMED' AND NOT EXISTS (${entry('POS_REFUND')} AND e."sourceId" = r.id)`),
      // Entries whose source is gone or no longer matches (value, date, method, currency, state).
      run('ENTRY_WITHOUT_MATCHING_SOURCE', Prisma.sql`
        SELECT e.id FROM "FinancialReceiptEntry" e WHERE e."orgId" = ${orgId} AND NOT CASE e."sourceType"::text
          WHEN 'CHARGE_PAYMENT' THEN EXISTS (SELECT 1 FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
            WHERE p.id = e."sourceId" AND p."orgId" = e."orgId" AND p."amountCents" = e."amountCents" AND p."paidAt" = e."occurredAt" AND p.method = e.method AND upper(c.currency) = e.currency)
          WHEN 'CHARGE_REFUND' THEN EXISTS (SELECT 1 FROM "PaymentRefund" r WHERE r.id = e."sourceId" AND r."orgId" = e."orgId" AND r."amountCents" = e."amountCents" AND r."refundedAt" = e."occurredAt" AND upper(r.currency) = e.currency)
          WHEN 'CHARGE_REFUND_REVERSAL' THEN EXISTS (SELECT 1 FROM "PaymentRefund" r WHERE r.id = e."sourceId" AND r."orgId" = e."orgId" AND r."amountCents" = e."amountCents" AND r."reversedAt" = e."occurredAt" AND upper(r.currency) = e.currency)
          WHEN 'POS_PAYMENT' THEN EXISTS (SELECT 1 FROM "PosPayment" p WHERE p.id = e."sourceId" AND p."orgId" = e."orgId" AND p."amountCents" = e."amountCents" AND p."createdAt" = e."occurredAt" AND p.method = e.method)
          ELSE EXISTS (SELECT 1 FROM "PosRefund" r WHERE r.id = e."sourceId" AND r."orgId" = e."orgId" AND r.status = 'CONFIRMED' AND r."amountCents" = e."amountCents" AND r."confirmedAt" = e."occurredAt" AND r.method = e.method)
        END`),
      // A POS sale must never have a charge (the receipt would count twice).
      run('POS_SALE_WITH_CHARGE', Prisma.sql`SELECT c.id FROM "Charge" c JOIN "SalesOrder" o ON o.id = c."salesOrderId" AND o."orgId" = c."orgId" WHERE c."orgId" = ${orgId} AND o.channel = 'POS'`),
    ])
  }

  /** Gross sales, received, refunds, fees and net receipts by origin and currency (period by org timezone). */
  async summary(orgId: string, month?: string) {
    const period = await this.period(orgId, month)
    const p = (col: Prisma.Sql) => (period ? Prisma.sql`AND ${col} >= ${period.gte} AND ${col} < ${period.lt}` : Prisma.empty)
    const [moves, gross, fees, pending] = await Promise.all([
      this.prisma.$queryRaw<Array<{ origin: string; currency: string; received: bigint; refunded: bigint }>>`
        SELECT origin::text AS origin, currency,
               COALESCE(SUM(CASE WHEN kind = 'RECEIPT' THEN "amountCents" ELSE 0 END), 0)::bigint AS received,
               COALESCE(SUM(CASE WHEN kind = 'REFUND' THEN "amountCents" WHEN kind = 'REFUND_REVERSAL' THEN -"amountCents" ELSE 0 END), 0)::bigint AS refunded
        FROM "FinancialReceiptEntry" WHERE "orgId" = ${orgId} ${p(Prisma.sql`"occurredAt"`)} GROUP BY 1, 2`,
      // Gross sales: POS sales recorded (order totals); charges: charges settled by the received payments.
      this.prisma.$queryRaw<Array<{ currency: string; total: bigint; orders: bigint }>>`
        SELECT currency, COALESCE(SUM("totalCents"), 0)::bigint AS total, COUNT(*) AS orders FROM "SalesOrder"
        WHERE "orgId" = ${orgId} AND channel = 'POS' ${p(Prisma.sql`"createdAt"`)} GROUP BY currency`,
      // §33 — fees by settlement date with void reversal: a settlement counts (+) in the month of its settlement date,
      // whatever its current status, and a void counts (−) in the month it was voided. Voiding later never changes a
      // past month; without a period the two cancel out and the totals equal the ACTIVE settlements (as before).
      this.prisma.$queryRaw<Array<{ origin: string; currency: string; fees: bigint; settled: bigint; count: bigint; voidedFees: bigint; voidedNet: bigint; voidedCount: bigint }>>`
        SELECT x.origin, x.currency,
               COALESCE(SUM(x.fee) FILTER (WHERE x.sign = 1), 0)::bigint AS fees,
               COALESCE(SUM(x.net) FILTER (WHERE x.sign = 1), 0)::bigint AS settled,
               COUNT(*) FILTER (WHERE x.sign = 1) AS count,
               COALESCE(SUM(x.fee) FILTER (WHERE x.sign = -1), 0)::bigint AS "voidedFees",
               COALESCE(SUM(x.net) FILTER (WHERE x.sign = -1), 0)::bigint AS "voidedNet",
               COUNT(*) FILTER (WHERE x.sign = -1) AS "voidedCount"
        FROM (
          SELECT e.origin::text AS origin, e.currency, s."feeCents" AS fee, s."netCents" AS net, 1 AS sign
          FROM "ReceiptSettlement" s JOIN "FinancialReceiptEntry" e ON e.id = s."entryId" AND e."orgId" = s."orgId"
          WHERE s."orgId" = ${orgId} ${p(Prisma.sql`s."settledAt"`)}
          UNION ALL
          SELECT e.origin::text, e.currency, s."feeCents", s."netCents", -1
          FROM "ReceiptSettlement" s JOIN "FinancialReceiptEntry" e ON e.id = s."entryId" AND e."orgId" = s."orgId"
          WHERE s."orgId" = ${orgId} AND s.status = 'VOIDED' ${p(Prisma.sql`s."voidedAt"`)}
        ) x GROUP BY 1, 2`,
      this.prisma.$queryRaw<Array<{ origin: string; currency: string; amount: bigint; count: bigint }>>`
        SELECT e.origin::text AS origin, e.currency, COALESCE(SUM(e."amountCents"), 0)::bigint AS amount, COUNT(*) AS count
        FROM "FinancialReceiptEntry" e
        WHERE e."orgId" = ${orgId} AND e.kind = 'RECEIPT' AND e.method <> 'CASH' ${p(Prisma.sql`e."occurredAt"`)}
          AND NOT EXISTS (SELECT 1 FROM "ReceiptSettlement" s WHERE s."entryId" = e.id AND s.status = 'ACTIVE')
        GROUP BY 1, 2`,
    ])
    const keys = new Set<string>([...moves, ...fees, ...pending].map((r) => `${r.origin}|${r.currency}`))
    for (const g of gross) keys.add(`POS|${g.currency}`)
    const rows = [...keys].sort().map((key) => {
      const [origin, currency] = key.split('|')
      const m = moves.find((x) => x.origin === origin && x.currency === currency)
      const f = fees.find((x) => x.origin === origin && x.currency === currency)
      const pe = pending.find((x) => x.origin === origin && x.currency === currency)
      const g = origin === 'POS' ? gross.find((x) => x.currency === currency) : undefined
      const received = Number(m?.received ?? 0)
      const refunded = Number(m?.refunded ?? 0)
      const settledFees = Number(f?.fees ?? 0)
      const voidedFees = Number(f?.voidedFees ?? 0)
      const feeCents = settledFees - voidedFees
      return {
        origin, currency,
        grossSalesCents: origin === 'POS' ? Number(g?.total ?? 0) : received,
        receivedCents: received,
        refundedCents: refunded,
        netReceiptsCents: received - refunded,
        feesCents: feeCents,
        netAfterFeesCents: received - refunded - feeCents,
        settledNetCents: Number(f?.settled ?? 0) - Number(f?.voidedNet ?? 0),
        settlementsCount: Number(f?.count ?? 0),
        settlementFeesCents: settledFees,
        voidedFeesCents: voidedFees,
        voidedSettlementsCount: Number(f?.voidedCount ?? 0),
        pendingSettlementCents: Number(pe?.amount ?? 0),
        pendingSettlementCount: Number(pe?.count ?? 0),
      }
    })
    return {
      scope: period ? { month: period.month } : { month: null },
      kpiSource: await kpiSource(this.prisma, orgId),
      feesBasis: 'SETTLEMENT_DATE_WITH_VOID_REVERSAL' as const,
      rows,
      definitions: {
        grossSales: 'PDV: total das vendas registradas no período. Cobranças: valor das cobranças quitadas (recebido).',
        received: 'Valores recebidos (pagamentos de cobranças e do PDV) pela data do recebimento.',
        refunds: 'Estornos de cobranças e reembolsos confirmados do PDV, menos estornos revertidos.',
        fees: 'Taxas das liquidações manuais (Pix/cartão/transferência/outros) pela data da liquidação, menos as taxas das liquidações anuladas no mês da anulação (lançamento inverso): anular depois não muda um mês passado.',
        netReceipts: 'Recebido − reembolsos. Líquido após taxas: recebido − reembolsos − taxas.',
        pendingSettlement: 'Recebimentos não em dinheiro ainda sem liquidação manual.',
      },
    }
  }

  async entries(orgId: string, query: { month?: string; origin?: string; settlement?: string; page?: number }) {
    const period = await this.period(orgId, query.month)
    if (query.origin && !['CHARGES', 'POS'].includes(query.origin)) throw new BadRequestException('Origem inválida.')
    if (query.settlement && !['PENDING', 'SETTLED'].includes(query.settlement)) throw new BadRequestException('Filtro de liquidação inválido.')
    const page = Math.max(1, Math.trunc(Number(query.page) || 1))
    const where: Prisma.FinancialReceiptEntryWhereInput = {
      orgId,
      ...(period ? { occurredAt: { gte: period.gte, lt: period.lt } } : {}),
      ...(query.origin ? { origin: query.origin as 'CHARGES' | 'POS' } : {}),
      ...(query.settlement
        ? { kind: 'RECEIPT', method: { not: 'CASH' }, settlements: query.settlement === 'PENDING' ? { none: { status: 'ACTIVE' } } : { some: { status: 'ACTIVE' } } }
        : {}),
    }
    const [items, total] = await Promise.all([
      this.prisma.financialReceiptEntry.findMany({
        where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 50, take: 50,
        include: { settlements: { where: { status: 'ACTIVE' }, take: 1 } },
      }),
      this.prisma.financialReceiptEntry.count({ where }),
    ])
    return {
      items: items.map(({ settlements, ...e }) => ({
        id: e.id, origin: e.origin, sourceType: e.sourceType, sourceId: e.sourceId, kind: e.kind, method: e.method, amountCents: e.amountCents,
        currency: e.currency, occurredAt: e.occurredAt.toISOString(), recordedVia: e.recordedVia, chargeId: e.chargeId, salesOrderId: e.salesOrderId,
        settlement: settlements[0]
          ? { id: settlements[0].id, feeCents: settlements[0].feeCents, netCents: settlements[0].netCents, settledAt: settlements[0].settledAt.toISOString(), reference: settlements[0].reference }
          : null,
        settleable: e.kind === 'RECEIPT' && e.method !== 'CASH',
      })),
      total, page, pages: Math.max(1, Math.ceil(total / 50)),
    }
  }

  async settle(orgId: string, actorUserId: string, entryId: string, input: SettleReceiptDto) {
    const settledAt = new Date(input.settledAt)
    if (Number.isNaN(settledAt.getTime())) throw new BadRequestException('Data de liquidação inválida.')
    const reference = input.reference?.trim() || null
    const requestHash = this.hash([entryId, input.feeCents, settledAt.toISOString(), reference])
    const replay = async () => {
      const saved = await this.prisma.receiptSettlement.findUnique({ where: { orgId_entryKey: { orgId, entryKey: input.entryKey } } })
      if (!saved) return null
      if (saved.requestHash !== requestHash) throw new ConflictException('A chave desta liquidação já foi usada com outros dados.')
      return saved
    }
    if (await replay()) return this.entryView(orgId, entryId)
    const entry = await this.prisma.financialReceiptEntry.findFirst({ where: { id: entryId, orgId } })
    if (!entry) throw new NotFoundException('Recebimento não encontrado.')
    if (entry.kind !== 'RECEIPT' || entry.method === 'CASH') throw new BadRequestException('Somente recebimentos Pix, cartão, transferência ou outros são liquidados.')
    if (input.feeCents > entry.amountCents) throw new BadRequestException('A taxa não pode superar o valor recebido.')
    try {
      await this.prisma.$transaction(async (tx) => {
        const s = await tx.receiptSettlement.create({
          data: {
            orgId, entryId, grossCents: entry.amountCents, feeCents: input.feeCents, netCents: entry.amountCents - input.feeCents, settledAt, reference,
            entryKey: input.entryKey, requestHash, actorUserId,
          },
        })
        await tx.auditEvent.create({
          data: {
            orgId, actorUserId, action: 'RECEIPT_SETTLED', entityType: 'FinancialReceiptEntry', entityId: entryId, context: reference ?? 'Liquidação manual',
            metadata: { settlementId: s.id, grossCents: s.grossCents, feeCents: s.feeCents, netCents: s.netCents, settledAt: settledAt.toISOString(), method: entry.method },
          },
        })
      })
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        if (await replay()) return this.entryView(orgId, entryId)
        throw new ConflictException('Este recebimento já tem uma liquidação ativa. Anule-a antes de registrar outra.')
      }
      const text = error instanceof Error ? error.message : ''
      if (/Data de liquidação fora do intervalo/.test(text)) throw new BadRequestException('Data de liquidação fora do intervalo permitido (não antes do recebimento nem no futuro).')
      if (/one_active_per_entry|ReceiptSettlement_one_active/.test(text)) throw new ConflictException('Este recebimento já tem uma liquidação ativa.')
      throw error
    }
    return this.entryView(orgId, entryId)
  }

  async voidSettlement(orgId: string, actorUserId: string, settlementId: string, input: VoidSettlementDto) {
    const reason = input.reason.trim()
    if (reason.length < 3) throw new BadRequestException('Informe o motivo da anulação.')
    const current = await this.prisma.receiptSettlement.findFirst({ where: { id: settlementId, orgId } })
    if (!current) throw new NotFoundException('Liquidação não encontrada.')
    if (current.status === 'VOIDED') {
      if (current.voidReason === reason) return this.entryView(orgId, current.entryId)
      throw new ConflictException('Esta liquidação já foi anulada.')
    }
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.receiptSettlement.updateMany({
        where: { id: settlementId, orgId, status: 'ACTIVE' },
        data: { status: 'VOIDED', voidedAt: new Date(), voidedByUserId: actorUserId, voidReason: reason },
      })
      if (!changed.count) throw new ConflictException('A liquidação mudou durante a operação. Recarregue.')
      await tx.auditEvent.create({
        data: { orgId, actorUserId, action: 'RECEIPT_SETTLEMENT_VOIDED', entityType: 'FinancialReceiptEntry', entityId: current.entryId, context: reason, metadata: { settlementId } },
      })
    })
    return this.entryView(orgId, current.entryId)
  }

  private async entryView(orgId: string, entryId: string) {
    const entry = await this.prisma.financialReceiptEntry.findFirst({ where: { id: entryId, orgId }, include: { settlements: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } })
    if (!entry) throw new NotFoundException('Recebimento não encontrado.')
    return {
      id: entry.id, origin: entry.origin, sourceType: entry.sourceType, method: entry.method, amountCents: entry.amountCents, currency: entry.currency,
      occurredAt: entry.occurredAt.toISOString(),
      settlements: entry.settlements.map((s) => ({
        id: s.id, status: s.status, grossCents: s.grossCents, feeCents: s.feeCents, netCents: s.netCents, settledAt: s.settledAt.toISOString(),
        reference: s.reference, voidedAt: s.voidedAt?.toISOString() ?? null, voidReason: s.voidReason,
      })),
    }
  }

  async kpiSourceInfo(orgId: string) {
    const setting = await this.prisma.financialLedgerSetting.findUnique({ where: { orgId } })
    return {
      kpiSource: setting?.kpiSource ?? 'LEGACY',
      switchedAt: setting?.switchedAt.toISOString() ?? null,
      switchedByUserId: setting?.switchedByUserId ?? null,
      reconciliationSnapshot: setting?.reconciliationSnapshot ?? null,
    }
  }

  /**
   * Switches the financial KPIs between the documents (LEGACY) and the ledger. To LEDGER only when the whole-history
   * reconciliation is MATCHED (snapshot stored); a divergence blocks it and returns the report. Back to LEGACY at any
   * time (rollback; the ledger keeps being written). Idempotent.
   */
  async switchKpis(orgId: string, actorUserId: string, target: 'LEDGER' | 'LEGACY') {
    const current = await kpiSource(this.prisma, orgId)
    if (current === target) return this.kpiSourceInfo(orgId)
    let snapshot: Prisma.InputJsonValue | undefined
    if (target === 'LEDGER') {
      const report = await this.reconcile(orgId)
      if (report.status !== 'MATCHED') {
        await this.prisma.auditEvent.create({
          data: { orgId, actorUserId, action: 'LEDGER_KPI_SWITCH_BLOCKED', entityType: 'FinancialLedgerSetting', entityId: orgId, context: 'Conciliação divergente', metadata: JSON.parse(JSON.stringify({ totals: report.totals, checks: report.checks })) },
        })
        throw new ConflictException({ message: 'Conciliação divergente: os KPIs continuam pelos documentos até a divergência ser resolvida.', reconciliation: report })
      }
      snapshot = JSON.parse(JSON.stringify({ generatedAt: report.generatedAt, totals: report.totals, byCurrency: report.byCurrency }))
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.financialLedgerSetting.upsert({
        where: { orgId },
        create: { orgId, kpiSource: target, switchedByUserId: actorUserId, reconciliationSnapshot: snapshot },
        update: { kpiSource: target, switchedAt: new Date(), switchedByUserId: actorUserId, ...(snapshot ? { reconciliationSnapshot: snapshot } : {}) },
      })
      await tx.auditEvent.create({
        data: { orgId, actorUserId, action: 'LEDGER_KPI_SOURCE_CHANGED', entityType: 'FinancialLedgerSetting', entityId: orgId, context: `${current} → ${target}`, metadata: { from: current, to: target } },
      })
    })
    return this.kpiSourceInfo(orgId)
  }
}

@Controller('finance/ledger')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER')
export class FinancialLedgerController {
  constructor(private readonly ledger: FinancialLedgerService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub
    if (!id) throw new UnauthorizedException()
    return String(id)
  }
  @Get('summary') summary(@Org() org: string, @Query('month') month?: string) {
    return this.ledger.summary(org, month)
  }
  @Get('entries') entries(@Org() org: string, @Query('month') month?: string, @Query('origin') origin?: string, @Query('settlement') settlement?: string, @Query('page') page?: string) {
    return this.ledger.entries(org, { month, origin, settlement, page: page ? Number(page) : 1 })
  }
  @Get('reconciliation') reconcile(@Org() org: string, @Query('month') month?: string) {
    return this.ledger.reconcile(org, month)
  }
  @Post('entries/:id/settlements') settle(@Org() org: string, @User() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: SettleReceiptDto) {
    return this.ledger.settle(org, this.actor(user), id, body)
  }
  @Post('settlements/:id/void') void(@Org() org: string, @User() user: any, @Param('id', ParseUUIDPipe) id: string, @Body() body: VoidSettlementDto) {
    return this.ledger.voidSettlement(org, this.actor(user), id, body)
  }
  @Get('kpi-source') kpi(@Org() org: string) {
    return this.ledger.kpiSourceInfo(org)
  }
  @Post('kpi-source') @Roles('ADMIN') switch(@Org() org: string, @User() user: any, @Body() body: KpiSourceDto) {
    return this.ledger.switchKpis(org, this.actor(user), body.target)
  }
}
