import { BadRequestException, Body, Controller, Get, Injectable, Post, Query, UnauthorizedException, UseGuards } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { IsInt, Max, Min } from 'class-validator'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { csvRow } from '../common/csv'
import { localDateRange, localDateTime, safeTimeZone } from '../common/finance/receipt-ledger'
import { zonedMonthBounds } from '../common/zoned-month'
import { AUDIT_ACTIONS } from '../audit/audit.actions'
import { expenseCurrency } from '../expenses/expense-period'
import { organizationCurrency } from '../common/finance/receipts-authority'
import { openDisputes } from './payment-disputes.service'

/** Exports are bounded: a period of at most one year and at most this many rows (narrow the period beyond it). */
export const EXPORT_MAX_ROWS = 50_000
export const EXPORT_MAX_DAYS = 366
const BATCH = 2_000
const ALERT_SAMPLE = 20
/** §36 (G2): items per kind in the retroactive-changes report (the totals per affected month stay exact). */
export const RETROACTIVE_SAMPLE = 200
const DAY_MS = 86_400_000
export const ALERT_DEFAULTS = { settlementOverdueDays: 7, pendingRefundDays: 3 } as const

export class AlertSettingsDto {
  @IsInt() @Min(1) @Max(365) settlementOverdueDays!: number
  @IsInt() @Min(1) @Max(365) pendingRefundDays!: number
}

export type ExportScope = { month?: string; from?: string; to?: string }
const KIND_LABEL: Record<string, string> = { RECEIPT: 'Recebimento', REFUND: 'Reembolso/estorno', REFUND_REVERSAL: 'Reversão de estorno' }
const SOURCE_LABEL: Record<string, string> = {
  CHARGE_PAYMENT: 'Pagamento de cobrança', CHARGE_REFUND: 'Estorno de cobrança', CHARGE_REFUND_REVERSAL: 'Reversão de estorno de cobrança',
  POS_PAYMENT: 'Pagamento no PDV', POS_REFUND: 'Reembolso do PDV',
}
const METHOD_LABEL: Record<string, string> = { CASH: 'Dinheiro', PIX: 'Pix', CARD: 'Cartão', TRANSFER: 'Transferência', OTHER: 'Outro' }
const ORIGIN_LABEL: Record<string, string> = { CHARGES: 'Cobranças', POS: 'PDV' }
/** Decimal amount from integer cents, exact for any safe integer (never a binary-float artifact like 0.30000000000000004). */
export const decimal = (cents: number) => Number(`${cents < 0 ? '-' : ''}${Math.trunc(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`)

/**
 * §31 — accountant-facing exports of the receipts ledger (ADR 0005) and configurable financial alerts. Read-only over
 * entries and settlements: nothing here creates, changes or deletes a financial record. Dates in the exports are the
 * organization's local time; amounts are signed (refunds negative) in each row's own currency — never converted or
 * summed across currencies. User-typed text (references, reasons) goes through the CSV formula guard.
 */
@Injectable()
export class FinancialReportsService {
  /** Rows per database round trip (keyset pagination); lowered only in tests. */
  batchSize = BATCH
  constructor(private readonly prisma: PrismaService) {}

  private async timeZone(orgId: string) {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } })
    return safeTimeZone(org?.timezone)
  }

  /** A month (AAAA-MM) or an inclusive range of local dates; one of them is required (no unbounded export). */
  async scope(orgId: string, q: ExportScope) {
    const timeZone = await this.timeZone(orgId)
    if (q.month) {
      if (q.from || q.to) throw new BadRequestException('Informe um mês ou um intervalo de datas, não os dois.')
      try {
        const m = zonedMonthBounds(timeZone, q.month)
        return { timeZone, gte: m.start, lt: m.end, label: m.month }
      } catch {
        throw new BadRequestException('Mês inválido. Use AAAA-MM.')
      }
    }
    if (!q.from || !q.to) throw new BadRequestException('Informe o mês (AAAA-MM) ou as datas inicial e final (AAAA-MM-DD).')
    const r = localDateRange(q.from, q.to, timeZone)
    if (!r) throw new BadRequestException('Intervalo de datas inválido.')
    if (r.days > EXPORT_MAX_DAYS) throw new BadRequestException(`O intervalo máximo é de ${EXPORT_MAX_DAYS} dias.`)
    return { timeZone, gte: r.start, lt: r.end, label: `${q.from}_a_${q.to}` }
  }

  private file(lines: string[]) {
    // BOM so spreadsheet apps read UTF-8; CRLF per RFC 4180.
    return '﻿' + lines.join('\r\n') + '\r\n'
  }

  private async audit(orgId: string, actorUserId: string, kind: string, label: string, rows: number) {
    await this.prisma.auditEvent.create({
      data: { orgId, actorUserId, action: 'FINANCIAL_LEDGER_EXPORTED', entityType: 'FinancialReceiptEntry', entityId: orgId, context: `${kind} ${label}`, metadata: { kind, scope: label, rows, format: 'csv' } },
    })
  }

  private tooMany(count: number) {
    if (count > EXPORT_MAX_ROWS) throw new BadRequestException(`O período tem ${count} lançamentos; o limite por arquivo é ${EXPORT_MAX_ROWS}. Reduza o intervalo.`)
  }

  /** Ledger entries of the period (by occurrence date), keyset-paginated in batches, with the active settlement. */
  async entriesCsv(orgId: string, actorUserId: string, q: ExportScope & { origin?: string }) {
    if (q.origin && !['CHARGES', 'POS'].includes(q.origin)) throw new BadRequestException('Origem inválida.')
    const s = await this.scope(orgId, q)
    const where: Prisma.FinancialReceiptEntryWhereInput = { orgId, occurredAt: { gte: s.gte, lt: s.lt }, ...(q.origin ? { origin: q.origin as 'CHARGES' | 'POS' } : {}) }
    this.tooMany(await this.prisma.financialReceiptEntry.count({ where }))
    const lines = [csvRow([
      'Data (fuso da empresa)', 'Origem', 'Documento', 'Documento ID', 'Natureza', 'Forma', 'Moeda', 'Valor', 'Valor em centavos',
      'Liquidação', 'Data da liquidação', 'Taxa', 'Líquido liquidado', 'Referência', 'Registro', 'Cobrança ID', 'Pedido ID', 'Entrada ID',
    ])]
    let cursor: { occurredAt: Date; id: string } | null = null
    for (;;) {
      const batch: Array<Prisma.FinancialReceiptEntryGetPayload<{ include: { settlements: true } }>> = await this.prisma.financialReceiptEntry.findMany({
        where: cursor ? { AND: [where, { OR: [{ occurredAt: { gt: cursor.occurredAt } }, { occurredAt: cursor.occurredAt, id: { gt: cursor.id } }] }] } : where,
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        take: this.batchSize,
        include: { settlements: { where: { status: 'ACTIVE' }, take: 1 } },
      })
      for (const e of batch) {
        const signed = e.kind === 'REFUND' ? -e.amountCents : e.amountCents
        const st = e.settlements[0]
        const settleable = e.kind === 'RECEIPT' && e.method !== 'CASH'
        lines.push(csvRow([
          localDateTime(e.occurredAt, s.timeZone), ORIGIN_LABEL[e.origin] ?? e.origin, SOURCE_LABEL[e.sourceType] ?? e.sourceType, e.sourceId,
          KIND_LABEL[e.kind] ?? e.kind, METHOD_LABEL[e.method] ?? e.method, e.currency, decimal(signed), signed,
          st ? 'Liquidado' : settleable ? 'Pendente' : 'Não se aplica', st ? localDateTime(st.settledAt, s.timeZone) : '',
          st ? decimal(st.feeCents) : '', st ? decimal(st.netCents) : '', st?.reference ?? '', e.recordedVia, e.chargeId ?? '', e.salesOrderId ?? '', e.id,
        ]))
      }
      if (batch.length < this.batchSize) break
      const last = batch[batch.length - 1]
      cursor = { occurredAt: last.occurredAt, id: last.id }
    }
    await this.audit(orgId, actorUserId, 'entries', s.label, lines.length - 1)
    return { filename: `razao-recebimentos-${s.label}.csv`, rows: lines.length - 1, csv: this.file(lines) }
  }

  /**
   * Settlements of the period (by settlement date), active and voided, so the accountant sees corrections too; §33: plus
   * the voids made in the period of settlements from other periods, and the signed effect of each line on the period.
   */
  async settlementsCsv(orgId: string, actorUserId: string, q: ExportScope) {
    const s = await this.scope(orgId, q)
    const where: Prisma.ReceiptSettlementWhereInput = { orgId, settledAt: { gte: s.gte, lt: s.lt } }
    // §33 — voids made in the period of settlements from another period (the reversal of the ledger summary).
    const voidsElsewhere: Prisma.ReceiptSettlementWhereInput = {
      orgId, status: 'VOIDED', voidedAt: { gte: s.gte, lt: s.lt }, OR: [{ settledAt: { lt: s.gte } }, { settledAt: { gte: s.lt } }],
    }
    this.tooMany((await this.prisma.receiptSettlement.count({ where })) + (await this.prisma.receiptSettlement.count({ where: voidsElsewhere })))
    const inPeriod = (d: Date | null) => !!d && d >= s.gte && d < s.lt
    const lines = [csvRow([
      'Data da liquidação (fuso da empresa)', 'Situação', 'Origem', 'Forma', 'Moeda', 'Bruto', 'Taxa', 'Líquido', 'Referência',
      'Data do recebimento', 'Anulada em', 'Motivo da anulação', 'Entrada ID', 'Liquidação ID',
      // §33 (appended, signed): soma da coluna = taxas do período no resumo do razão (liquidações − anulações do período).
      'Efeito na taxa do período', 'Efeito no líquido liquidado do período',
    ])]
    let cursor: { settledAt: Date; id: string } | null = null
    for (;;) {
      const batch: Array<Prisma.ReceiptSettlementGetPayload<{ include: { entry: true } }>> = await this.prisma.receiptSettlement.findMany({
        where: cursor ? { AND: [where, { OR: [{ settledAt: { gt: cursor.settledAt } }, { settledAt: cursor.settledAt, id: { gt: cursor.id } }] }] } : where,
        orderBy: [{ settledAt: 'asc' }, { id: 'asc' }],
        take: this.batchSize,
        include: { entry: true },
      })
      for (const x of batch) {
        lines.push(csvRow([
          localDateTime(x.settledAt, s.timeZone), x.status === 'ACTIVE' ? 'Ativa' : 'Anulada', ORIGIN_LABEL[x.entry.origin] ?? x.entry.origin,
          METHOD_LABEL[x.entry.method] ?? x.entry.method, x.entry.currency, decimal(x.grossCents), decimal(x.feeCents), decimal(x.netCents), x.reference ?? '',
          localDateTime(x.entry.occurredAt, s.timeZone), x.voidedAt ? localDateTime(x.voidedAt, s.timeZone) : '', x.voidReason ?? '', x.entryId, x.id,
          decimal(inPeriod(x.voidedAt) ? 0 : x.feeCents), decimal(inPeriod(x.voidedAt) ? 0 : x.netCents),
        ]))
      }
      if (batch.length < this.batchSize) break
      const last = batch[batch.length - 1]
      cursor = { settledAt: last.settledAt, id: last.id }
    }
    let voidCursor: { voidedAt: Date; id: string } | null = null
    for (;;) {
      const batch: Array<Prisma.ReceiptSettlementGetPayload<{ include: { entry: true } }>> = await this.prisma.receiptSettlement.findMany({
        where: voidCursor ? { AND: [voidsElsewhere, { OR: [{ voidedAt: { gt: voidCursor.voidedAt } }, { voidedAt: voidCursor.voidedAt, id: { gt: voidCursor.id } }] }] } : voidsElsewhere,
        orderBy: [{ voidedAt: 'asc' }, { id: 'asc' }],
        take: this.batchSize,
        include: { entry: true },
      })
      for (const x of batch) {
        lines.push(csvRow([
          localDateTime(x.settledAt, s.timeZone), 'Anulação de liquidação de outro período', ORIGIN_LABEL[x.entry.origin] ?? x.entry.origin,
          METHOD_LABEL[x.entry.method] ?? x.entry.method, x.entry.currency, decimal(x.grossCents), decimal(x.feeCents), decimal(x.netCents), x.reference ?? '',
          localDateTime(x.entry.occurredAt, s.timeZone), localDateTime(x.voidedAt!, s.timeZone), x.voidReason ?? '', x.entryId, x.id,
          decimal(-x.feeCents), decimal(-x.netCents),
        ]))
      }
      if (batch.length < this.batchSize) break
      const last = batch[batch.length - 1]
      voidCursor = { voidedAt: last.voidedAt!, id: last.id }
    }
    await this.audit(orgId, actorUserId, 'settlements', s.label, lines.length - 1)
    return { filename: `liquidacoes-${s.label}.csv`, rows: lines.length - 1, csv: this.file(lines) }
  }

  async alertSettings(orgId: string) {
    const row = await this.prisma.financialAlertSetting.findUnique({ where: { orgId } })
    return {
      settlementOverdueDays: row?.settlementOverdueDays ?? ALERT_DEFAULTS.settlementOverdueDays,
      pendingRefundDays: row?.pendingRefundDays ?? ALERT_DEFAULTS.pendingRefundDays,
      configured: Boolean(row),
      updatedAt: row?.updatedAt.toISOString() ?? null,
    }
  }

  async updateAlertSettings(orgId: string, actorUserId: string, input: AlertSettingsDto) {
    const before = await this.alertSettings(orgId)
    await this.prisma.$transaction(async (tx) => {
      await tx.financialAlertSetting.upsert({
        where: { orgId },
        create: { orgId, settlementOverdueDays: input.settlementOverdueDays, pendingRefundDays: input.pendingRefundDays, updatedByUserId: actorUserId },
        update: { settlementOverdueDays: input.settlementOverdueDays, pendingRefundDays: input.pendingRefundDays, updatedByUserId: actorUserId },
      })
      await tx.auditEvent.create({
        data: {
          orgId, actorUserId, action: 'FINANCIAL_ALERT_SETTINGS_CHANGED', entityType: 'FinancialAlertSetting', entityId: orgId, context: 'Limites dos alertas financeiros',
          metadata: { before: { settlementOverdueDays: before.settlementOverdueDays, pendingRefundDays: before.pendingRefundDays }, after: { ...input } },
        },
      })
    })
    return this.alerts(orgId)
  }

  /**
   * Alerts with the organization's limits: non-cash receipts still unsettled after N days, and POS refunds (Pix, card,
   * transfer) still awaiting manual confirmation after M days. Totals per currency (never summed across currencies)
   * and the oldest items first.
   */
  retroactiveChanges(orgId: string, month?: string) {
    return retroactiveChanges(this.prisma, orgId, month)
  }

  async alerts(orgId: string, now = new Date()) {
    const settings = await this.alertSettings(orgId)
    const settlementCutoff = new Date(now.getTime() - settings.settlementOverdueDays * DAY_MS)
    const refundCutoff = new Date(now.getTime() - settings.pendingRefundDays * DAY_MS)
    const unsettled = Prisma.sql`e."orgId" = ${orgId} AND e.kind = 'RECEIPT' AND e.method <> 'CASH' AND e."occurredAt" < ${settlementCutoff}
      AND NOT EXISTS (SELECT 1 FROM "ReceiptSettlement" s WHERE s."entryId" = e.id AND s."orgId" = e."orgId" AND s.status = 'ACTIVE')`
    const pending = Prisma.sql`r."orgId" = ${orgId} AND r.status = 'PENDING_CONFIRMATION' AND r."createdAt" < ${refundCutoff}`
    // §36 (G4): active provider refunds of the charge payment behind each unsettled receipt (informative only: the item
    // stays in the alert — whether a refund closes the settlement is an owner decision, ADR 0007). POS receipts: unknown.
    const refunded = Prisma.sql`(SELECT COALESCE(SUM(r."amountCents"), 0) FROM "PaymentRefund" r
      WHERE e."sourceType" = 'CHARGE_PAYMENT' AND r."paymentId" = e."sourceId" AND r."orgId" = e."orgId" AND r."reversedAt" IS NULL)::bigint`
    const [sTotals, sItems, rTotals, rItems, disputes] = await Promise.all([
      this.prisma.$queryRaw<Array<{ currency: string; count: bigint; amount: bigint; oldest: Date; fullyRefunded: bigint }>>`
        SELECT e.currency, COUNT(*) AS count, COALESCE(SUM(e."amountCents"), 0)::bigint AS amount, MIN(e."occurredAt") AS oldest,
          COUNT(*) FILTER (WHERE ${refunded} >= e."amountCents") AS "fullyRefunded"
        FROM "FinancialReceiptEntry" e WHERE ${unsettled} GROUP BY e.currency ORDER BY e.currency`,
      this.prisma.$queryRaw<Array<{ id: string; origin: string; method: string; amountCents: number; currency: string; occurredAt: Date; refundedCents: bigint | null }>>`
        SELECT e.id, e.origin::text AS origin, e.method::text AS method, e."amountCents", e.currency, e."occurredAt",
          CASE WHEN e."sourceType" = 'CHARGE_PAYMENT' THEN ${refunded} END AS "refundedCents"
        FROM "FinancialReceiptEntry" e WHERE ${unsettled} ORDER BY e."occurredAt" ASC, e.id ASC LIMIT ${ALERT_SAMPLE}`,
      this.prisma.$queryRaw<Array<{ currency: string; count: bigint; amount: bigint; oldest: Date }>>`
        SELECT o.currency, COUNT(*) AS count, COALESCE(SUM(r."amountCents"), 0)::bigint AS amount, MIN(r."createdAt") AS oldest
        FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId" WHERE ${pending} GROUP BY o.currency ORDER BY o.currency`,
      this.prisma.$queryRaw<Array<{ id: string; salesOrderId: string; method: string; amountCents: number; currency: string; createdAt: Date }>>`
        SELECT r.id, r."salesOrderId", r.method::text AS method, r."amountCents", o.currency, r."createdAt"
        FROM "PosRefund" r JOIN "SalesOrder" o ON o.id = r."salesOrderId" AND o."orgId" = r."orgId" WHERE ${pending} ORDER BY r."createdAt" ASC, r.id ASC LIMIT ${ALERT_SAMPLE}`,
      // §36 (G1): open provider disputes (chargebacks), informative — no accounting effect (ADR 0007).
      openDisputes(this.prisma, orgId, ALERT_SAMPLE),
    ])
    const age = (d: Date) => Math.floor((now.getTime() - d.getTime()) / DAY_MS)
    const totals = (rows: Array<{ currency: string; count: bigint; amount: bigint; oldest: Date }>) => ({
      count: rows.reduce((n, r) => n + Number(r.count), 0),
      byCurrency: rows.map((r) => ({ currency: r.currency, count: Number(r.count), amountCents: Number(r.amount) })),
      oldestAt: rows.length ? new Date(Math.min(...rows.map((r) => r.oldest.getTime()))).toISOString() : null,
    })
    return {
      generatedAt: now.toISOString(),
      settings,
      overdueSettlements: {
        ...totals(sTotals),
        fullyRefundedCount: sTotals.reduce((n, r) => n + Number(r.fullyRefunded), 0),
        items: sItems.map((i) => {
          const refundedCents = i.refundedCents === null ? null : Number(i.refundedCents)
          return { entryId: i.id, origin: i.origin, method: i.method, amountCents: i.amountCents, currency: i.currency, occurredAt: i.occurredAt.toISOString(), ageDays: age(i.occurredAt),
            refundedCents, fullyRefunded: refundedCents !== null && refundedCents >= i.amountCents }
        }),
      },
      openDisputes: disputes,
      pendingRefunds: {
        ...totals(rTotals),
        items: rItems.map((i) => ({ refundId: i.id, salesOrderId: i.salesOrderId, method: i.method, amountCents: i.amountCents, currency: i.currency, createdAt: i.createdAt.toISOString(), ageDays: age(i.createdAt) })),
      },
    }
  }
}

export type RetroactiveItem = {
  kind: 'RECEIPT_ENTRY' | 'SETTLEMENT' | 'EXPENSE_CREATED' | 'EXPENSE_UPDATED' | 'EXPENSE_ARCHIVED' | 'EXPENSE_DELETED' | 'TIMEZONE_CHANGED'
  id: string; recordedAt: string; affectedMonth: string; amountCents: number | null; currency: string | null; detail: string
}

/**
 * §36 (G2) — read-only detection of changes recorded in a month that alter EARLIER months (no closing exists: ADR 0007).
 * Compares, in the organization's timezone, the month a record was made with the month it counts in: ledger entries
 * recorded live with an earlier date (backdated manual payments, late provider refunds), settlements credited in an
 * earlier month (ADR 0006 B), expenses created with an earlier date, audited expense edits/archives/deletions touching an
 * earlier month (audit starts with §36) and timezone changes (every month's bounds). Nothing is blocked or changed.
 */
export async function retroactiveChanges(prisma: PrismaService, orgId: string, month?: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } })
  const timeZone = safeTimeZone(org?.timezone)
  let range: ReturnType<typeof zonedMonthBounds>
  try { range = zonedMonthBounds(timeZone, month) } catch { throw new BadRequestException('Mês inválido. Use AAAA-MM.') }
  const orgCurrency = await organizationCurrency(prisma as any, orgId)
  const monthOf = (d: Date) => localDateTime(d, timeZone).slice(0, 7)
  const recorded = { gte: range.start, lt: range.end }
  const earlier = { lt: range.start }
  const take = RETROACTIVE_SAMPLE + 1
  const [entries, settlements, created, audits] = await Promise.all([
    prisma.financialReceiptEntry.findMany({ where: { orgId, recordedVia: 'LIVE', recordedAt: recorded, occurredAt: earlier },
      select: { id: true, kind: true, sourceType: true, method: true, amountCents: true, currency: true, occurredAt: true, recordedAt: true },
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }], take }),
    prisma.receiptSettlement.findMany({ where: { orgId, createdAt: recorded, settledAt: earlier },
      select: { id: true, feeCents: true, settledAt: true, createdAt: true, status: true, entry: { select: { currency: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take }),
    prisma.expense.findMany({ where: { orgId, createdAt: recorded, occurredAt: earlier },
      select: { id: true, title: true, amountCents: true, currency: true, occurredAt: true, createdAt: true, recurrence: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take }),
    prisma.auditEvent.findMany({ where: { orgId, createdAt: recorded, action: { in: [AUDIT_ACTIONS.EXPENSE_UPDATED, AUDIT_ACTIONS.EXPENSE_ARCHIVED, AUDIT_ACTIONS.EXPENSE_DELETED, AUDIT_ACTIONS.ORGANIZATION_SETTINGS_UPDATED] } },
      select: { id: true, action: true, entityId: true, metadata: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
  ])
  const items: RetroactiveItem[] = []
  for (const e of entries.slice(0, RETROACTIVE_SAMPLE)) items.push({ kind: 'RECEIPT_ENTRY', id: e.id, recordedAt: e.recordedAt.toISOString(), affectedMonth: monthOf(e.occurredAt),
    amountCents: e.kind === 'REFUND' ? -e.amountCents : e.amountCents, currency: e.currency, detail: SOURCE_LABEL[e.sourceType] ?? e.sourceType })
  for (const st of settlements.slice(0, RETROACTIVE_SAMPLE)) items.push({ kind: 'SETTLEMENT', id: st.id, recordedAt: st.createdAt.toISOString(), affectedMonth: monthOf(st.settledAt),
    amountCents: st.feeCents, currency: st.entry.currency, detail: st.status === 'VOIDED' ? 'Taxa de liquidação (já anulada)' : 'Taxa de liquidação' })
  for (const x of created.slice(0, RETROACTIVE_SAMPLE)) items.push({ kind: 'EXPENSE_CREATED', id: x.id, recordedAt: x.createdAt.toISOString(), affectedMonth: monthOf(x.occurredAt),
    amountCents: -x.amountCents, currency: expenseCurrency(x.currency, orgCurrency), detail: x.recurrence === 'MONTHLY' ? `Despesa recorrente (a partir deste mês): ${x.title}` : `Despesa: ${x.title}` })
  type State = { amountCents: number; currency: string | null; occurredAt: string; recurrence: string; isActive: boolean; endedAt: string | null; category: string; type: string; title: string; createdAt?: string }
  const FIN: Array<keyof State> = ['amountCents', 'currency', 'occurredAt', 'recurrence', 'isActive', 'endedAt', 'category', 'type']
  for (const a of audits) {
    const meta = (a.metadata ?? {}) as Record<string, any>
    if (a.action === AUDIT_ACTIONS.ORGANIZATION_SETTINGS_UPDATED) {
      if (meta.timezoneBefore) items.push({ kind: 'TIMEZONE_CHANGED', id: a.id, recordedAt: a.createdAt.toISOString(), affectedMonth: '*', amountCents: null, currency: null,
        detail: `Fuso alterado de ${meta.timezoneBefore} para ${meta.timezoneAfter}: limites de todos os meses` })
      continue
    }
    const before = meta.before as State | undefined, after = meta.after as State | null | undefined
    if (!before) continue
    // An expense created in this same month is already described once by its current state (EXPENSE_CREATED above, or
    // nothing if it was deleted): its edits do not add another effect on earlier months.
    if (before.createdAt && new Date(before.createdAt) >= range.start) continue
    // Only title/notes changed, or only the end of a recurrence (§35: ending never changes earlier months): nothing to list.
    if (after && !FIN.some((k) => before[k] !== after[k] && k !== 'isActive' && k !== 'endedAt')) continue
    // Earliest month the change can affect: the start of the expense before or after (a monthly expense counts from there).
    const from = [before, after].filter(Boolean).map((v) => monthOf(new Date((v as State).occurredAt))).sort()[0]
    if (from >= range.month) continue
    const kind = a.action === AUDIT_ACTIONS.EXPENSE_DELETED ? 'EXPENSE_DELETED' : a.action === AUDIT_ACTIONS.EXPENSE_ARCHIVED ? 'EXPENSE_ARCHIVED' : 'EXPENSE_UPDATED'
    if (kind === 'EXPENSE_ARCHIVED') continue // §35: archiving keeps every month up to the current one (audited, not listed)
    const delta = kind === 'EXPENSE_DELETED' ? before.amountCents : (after!.amountCents - before.amountCents)
    items.push({ kind, id: a.entityId ?? a.id, recordedAt: a.createdAt.toISOString(), affectedMonth: from,
      amountCents: kind === 'EXPENSE_DELETED' ? before.amountCents : -delta, currency: expenseCurrency((after ?? before).currency, orgCurrency),
      detail: `${kind === 'EXPENSE_DELETED' ? 'Despesa excluída' : before.recurrence === 'MONTHLY' || after?.recurrence === 'MONTHLY' ? 'Despesa recorrente editada (vale para todos os meses desde o início)' : 'Despesa editada'}: ${(after ?? before).title}` })
  }
  items.sort((x, y) => x.recordedAt.localeCompare(y.recordedAt) || x.id.localeCompare(y.id))
  const byAffectedMonth = new Map<string, number>()
  for (const i of items) byAffectedMonth.set(i.affectedMonth, (byAffectedMonth.get(i.affectedMonth) ?? 0) + 1)
  return {
    month: range.month, timezone: timeZone,
    basis: 'Registros feitos neste mês (fuso da empresa) que contam em meses anteriores. Somente leitura; nada é bloqueado (fechamento mensal: ADR 0007).',
    count: items.length,
    byAffectedMonth: [...byAffectedMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, count]) => ({ month: m, count })),
    truncated: [entries, settlements, created].some((rows) => rows.length > RETROACTIVE_SAMPLE),
    items,
  }
}

@Controller('finance/ledger')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER')
export class FinancialReportsController {
  constructor(private readonly reports: FinancialReportsService) {}
  private actor(user: any) {
    const id = user?.userId ?? user?.sub
    if (!id) throw new UnauthorizedException()
    return String(id)
  }
  @Get('exports/entries') entries(@Org() org: string, @User() user: any, @Query('month') month?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('origin') origin?: string) {
    return this.reports.entriesCsv(org, this.actor(user), { month, from, to, origin })
  }
  @Get('exports/settlements') settlements(@Org() org: string, @User() user: any, @Query('month') month?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.settlementsCsv(org, this.actor(user), { month, from, to })
  }
  /** §36 (G2): changes recorded in the month that alter earlier months (read-only). */
  @Get('retroactive-changes') retroactive(@Org() org: string, @Query('month') month?: string) {
    return this.reports.retroactiveChanges(org, month)
  }
  @Get('alerts') alerts(@Org() org: string) {
    return this.reports.alerts(org)
  }
  @Post('alerts/settings') @Roles('ADMIN') settings(@Org() org: string, @User() user: any, @Body() body: AlertSettingsDto) {
    return this.reports.updateAlertSettings(org, this.actor(user), body)
  }
}
