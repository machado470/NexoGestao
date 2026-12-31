import {isQuoteTermsError,quoteTermsMessage,quoteChargeTerms} from "../common/quote-commercial-terms";
import { authorNames } from '../common/commercial/authorship'
import { closingWritesEnabled } from '../common/commercial/closing-writes'
import { isBillableTreatment, isReturnBillingBlock, ReturnBillingBlockedException } from '../common/billing-treatment'
import { refundedAmount } from '../common/finance/refunded-amount'
import { type OrderMoney, readOrderMoney, readOrdersMoney } from '../common/finance/order-money'
import { adjustOrderCharge, assertNotSuspended, closeLinksIfSuspended, closePaymentLinks, lockSalesOrder, SUSPENDED_CHARGE } from './order-charges'
import { posReceiptTotals } from '../common/finance/pos-receipts'
import { monthIn, safeTimeZone } from '../common/finance/receipt-ledger'
import { organizationCurrency, receiptsAuthority, receiptsAuthorityByMonth } from '../common/finance/receipts-authority'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { csvRow } from '../common/csv'
import { zonedDayBounds } from '../common/zoned-day'
import { PrismaService } from '../prisma/prisma.service'
import { $Enums, Prisma, WhatsAppEntityType, WhatsAppMessageType } from '@prisma/client'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { ensureChargeTransition } from '../common/domain/state-transitions'
import {
  WhatsAppService,
  buildDeterministicMessageKey,
} from '../whatsapp/whatsapp.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { ChargesQueryDto } from './dto/charges-query.dto'
import { AnalyticsService, UsageMetricEvent } from '../analytics/analytics.service'
import { RequestContextService } from '../common/context/request-context.service'
import { MetricsService } from '../common/metrics/metrics.service'
import { OutboxService } from '../outbox/outbox.service'
import {
  OperationalExecutionStatus,
  buildOperationalResult,
} from '../common/operations/operational-result'


type CollectionPriority = 'HIGH' | 'MEDIUM' | 'LOW'
type CollectionAction =
  | 'SEND_PAYMENT_LINK'
  | 'SEND_REMINDER'
  | 'CALL_CUSTOMER'
  | 'REVIEW_CHARGE'
  | 'WAIT_FOR_DUE_DATE'
type CollectionRiskLevel = 'NORMAL' | 'WARNING' | 'RESTRICTED' | 'SUSPENDED'

function daysBetweenUtc(from: Date, to: Date) {
  const dayMs = 24 * 60 * 60 * 1000
  return Math.max(0, Math.floor((Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()) - Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())) / dayMs))
}

function asRiskLevel(value: unknown): CollectionRiskLevel | null {
  return value === 'NORMAL' || value === 'WARNING' || value === 'RESTRICTED' || value === 'SUSPENDED' ? value : null
}

function metadataValue(metadata: unknown, key: string): unknown {
  return metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>)[key] : undefined
}

@Injectable()
export class FinanceService {
  private readonly logger = new Logger(FinanceService.name)
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppService,
    private readonly timeline: TimelineService,
    private readonly analytics: AnalyticsService,
    private readonly requestContext: RequestContextService,
    private readonly idempotency: IdempotencyService,
    private readonly metrics: MetricsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  private assertAmountCents(amountCents: number) {
    if (!Number.isInteger(amountCents) || amountCents < 1 || amountCents > 2_147_483_647) {
      throw new BadRequestException('amountCents deve ser um inteiro entre 1 e 2147483647.')
    }
  }

  private logCritical(params: {
    level: 'log' | 'warn' | 'error'
    action: string
    entityId?: string | null
    message: string
    extra?: Record<string, unknown>
  }) {
    const payload = {
      requestId: this.requestContext.requestId,
      action: params.action,
      entityId: params.entityId ?? null,
      ...params.extra,
      message: params.message,
    }

    const line = JSON.stringify(payload)
    if (params.level === 'error') {
      this.logger.error(line)
      return
    }
    if (params.level === 'warn') {
      this.logger.warn(line)
      return
    }
    this.logger.log(line)
  }

  private async safeTimelineLog(input: Parameters<TimelineService['log']>[0]) {
    try {
      await this.timeline.log(input)
    } catch (error) {
      this.logCritical({
        level: 'error',
        action: input.action,
        entityId:
          input.chargeId ??
          input.serviceOrderId ??
          input.customerId ??
          null,
        message: 'Falha ao registrar timeline',
        extra: {
          orgId: input.orgId,
          error: error instanceof Error ? error.message : String(error),
        },
      })
    }
  }

  private buildOperationStatus(params: {
    status: OperationalExecutionStatus
    reason?: string | null
    idempotencyKey?: string | null
    executionKey?: string | null
  }) {
    this.metrics.increment(`financeOperationStatus:${params.status}`)
    return buildOperationalResult({
      status: params.status,
      reason: params.reason,
      idempotencyKey: params.idempotencyKey,
      executionKey: params.executionKey,
      requestId: this.requestContext.requestId,
      correlationId: this.requestContext.correlationId,
    })
  }

  private buildChargeCreateIdempotencyKey(input: {
    orgId: string
    customerId: string
    serviceOrderId?: string | null
    amountCents: number
    dueDate: Date
    notes?: string | null
  }): string {
    return [
      'charge-create',
      input.orgId,
      input.customerId,
      input.serviceOrderId ?? '-',
      String(input.amountCents),
      input.dueDate.toISOString(),
      (input.notes ?? '').trim().toLowerCase() || '-',
    ].join(':')
  }

  private async assertServiceOrderEligibleForCharge(params: {
    orgId: string
    serviceOrderId: string
    customerId?: string
  }) {
    const serviceOrder = await this.prisma.serviceOrder.findFirst({
      where: { id: params.serviceOrderId, orgId: params.orgId },
      select: { id: true, customerId: true, status: true, billingTreatment: true },
    })

    if (!serviceOrder) {
      throw new NotFoundException('Ordem de serviço não encontrada para a organização')
    }

    if (params.customerId && serviceOrder.customerId !== params.customerId) {
      throw new BadRequestException('Ordem de serviço não pertence ao cliente informado')
    }

    if (!isBillableTreatment(serviceOrder.billingTreatment)) throw new ReturnBillingBlockedException()

    if (serviceOrder.status === 'CANCELED') {
      throw new BadRequestException('Não é permitido gerar cobrança para O.S. cancelada')
    }

    if (serviceOrder.status !== 'DONE') {
      throw new BadRequestException(
        `Cobrança só pode ser gerada para O.S. finalizada (status atual: ${serviceOrder.status})`,
      )
    }

    return serviceOrder
  }

  private assertChargeStatusTransition(
    from: $Enums.ChargeStatus,
    to: $Enums.ChargeStatus,
  ) {
    ensureChargeTransition(from, to)
  }

  private parseExpectedUpdatedAt(value?: string | null): Date | null {
    if (!value) {
      throw new BadRequestException({
        code: 'EXPECTED_UPDATED_AT_REQUIRED',
        message: 'expectedUpdatedAt é obrigatório para atualizar cobrança.',
      })
    }
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('expectedUpdatedAt inválido (use ISO)')
    }
    return parsed
  }

  // =========================
  // OVERVIEW
  // =========================
  // Mesma regra de balanceCents de listCharges. Estorno afeta o caixa, sem reabrir dívida.
  async openBalances(orgId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId }, select: { currency: true, timezone: true },
    })
    if (!org) throw new NotFoundException('Organização não encontrada')
    const currency = org.currency.trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException('Moeda inválida')
    const { start } = zonedDayBounds(new Date(Date.now()), org.timezone)
    const [row] = await this.prisma.$queryRaw<Array<{
      pending: bigint; overdue: bigint; count: bigint; mixed: boolean
    }>>`
      WITH balances AS (
        SELECT c.currency, c."dueDate" < ${start} AS late,
          GREATEST(c."amountCents" - COALESCE(SUM(p."amountCents"), 0), 0) AS balance
        FROM "Charge" c LEFT JOIN "Payment" p
          ON p."chargeId" = c.id AND p."orgId" = c."orgId"
        WHERE c."orgId" = ${orgId} AND c.status IN ('PENDING', 'OVERDUE')
        GROUP BY c.id
      )
      SELECT COALESCE(SUM(balance) FILTER (WHERE currency = ${currency}), 0)::bigint AS pending,
        COALESCE(SUM(balance) FILTER (WHERE currency = ${currency} AND late), 0)::bigint AS overdue,
        COUNT(*) FILTER (WHERE currency = ${currency} AND late AND balance > 0) AS count,
        COALESCE(BOOL_OR(currency <> ${currency} AND balance > 0), false) AS mixed
      FROM balances
    `
    return {
      currency, mixed: row.mixed, pending: Number(row.pending),
      overdueCharges: { count: Number(row.count), totalAmountCents: Number(row.overdue) },
    }
  }

  async overview(orgId: string) {
    // §30 (R2): document amounts are only added within the organization's currency (no conversion exists); receipts in
    // other currencies are reported separately in `otherCurrencies`.
    const currency = await organizationCurrency(this.prisma, orgId)
    const inCurrency = { currency: { equals: currency, mode: 'insensitive' as const } }
    const [openAgg, overdueAgg, paidAgg] = await Promise.all([
      this.prisma.charge.aggregate({
        where: { orgId, status: 'PENDING', ...inCurrency },
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
      this.prisma.charge.aggregate({
        where: { orgId, status: 'OVERDUE', ...inCurrency },
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
      this.prisma.payment.aggregate({
        where: { orgId },
        _count: { _all: true },
        _sum: { amountCents: true },
      }),
    ])

    // ADR 0005 / §30 (R5): received amounts from the organization's financial authority (documents until an ADMIN
    // switched to the ledger after a clean reconciliation), with the other source read in parallel.
    const authority = await receiptsAuthority(this.prisma, orgId)
    // ADR 0005 phase 1: POS composition (pending refunds are reported, never deducted until confirmed).
    const legacyPos = await posReceiptTotals(this.prisma, orgId)
    const paidAmountCents = authority.byOrigin.CHARGES.netCents
    const pos = { ...legacyPos, ...authority.byOrigin.POS }
    return {
      openCount: openAgg._count._all ?? 0,
      openAmountCents: openAgg._sum.amountCents ?? 0,
      overdueCount: overdueAgg._count._all ?? 0,
      overdueAmountCents: overdueAgg._sum.amountCents ?? 0,
      paidCount: paidAgg._count._all ?? 0,
      paidAmountCents,
      posReceipts: pos,
      receivedByOrigin: [
        { origin: 'CHARGES' as const, netCents: paidAmountCents },
        { origin: 'POS' as const, netCents: pos.netCents },
      ],
      totalReceivedAmountCents: paidAmountCents + pos.netCents,
      kpiSource: authority.source,
      currency: authority.currency,
      otherCurrencies: authority.otherCurrencies,
      reconciled: authority.reconciled,
      // §29: current month in the organization's timezone (the same bucketing as revenue by month).
      currentMonth: monthIn(new Date(), safeTimeZone((await this.prisma.organization?.findUnique?.({ where: { id: orgId }, select: { timezone: true } }))?.timezone)),
    }
  }


  // =========================
  // OPERATIONAL COLLECTION QUEUE
  // =========================
  async getOperationalQueue(orgId: string, input?: { limit?: number }) {
    const limit = Math.min(Math.max(Number(input?.limit) || 50, 1), 50)
    const now = new Date()

    const charges = await this.prisma.charge.findMany({
      where: { orgId, status: { in: ['PENDING', 'OVERDUE'] } },
      include: {
        customer: true,
        serviceOrder: true,
        payments: { orderBy: { paidAt: 'desc' }, take: 5 },
      },
      orderBy: [{ dueDate: 'asc' }, { amountCents: 'desc' }],
      take: 200,
    })

    const customerIds = [...new Set(charges.map((item) => item.customerId).filter(Boolean))]
    const chargeIds = charges.map((item) => item.id)

    // O último de cada cliente e de cada cobrança, direto do índice. Antes vinham os 500 eventos e as 500 mensagens
    // mais recentes da empresa: numa carteira ativa, os clientes menos movimentados apareciam como "sem contato".
    const [customerSignals, chargeSignals] = await Promise.all([
      customerIds.length ? this.prisma.$queryRaw<Array<{ id: string; lastEventAt: Date | null; lastMessageAt: Date | null; riskLevel: string | null }>>`
        SELECT c.id,
          (SELECT e."createdAt" FROM "TimelineEvent" e WHERE e."orgId" = ${orgId} AND e."customerId" = c.id
            AND NOT starts_with(e."action", 'COLLECTION_') AND e."action" NOT IN ('RISK_UPDATED', 'CUSTOMER_OPERATIONAL_RISK_UPDATED')
            ORDER BY e."createdAt" DESC LIMIT 1) AS "lastEventAt",
          (SELECT m."createdAt" FROM "WhatsAppMessage" m WHERE m."orgId" = ${orgId} AND m."customerId" = c.id
            ORDER BY m."createdAt" DESC LIMIT 1) AS "lastMessageAt",
          (SELECT COALESCE(e."metadata"->>'nextState', e."metadata"->>'riskLevel') FROM "TimelineEvent" e
            WHERE e."orgId" = ${orgId} AND e."customerId" = c.id AND e."action" IN ('RISK_UPDATED', 'CUSTOMER_OPERATIONAL_RISK_UPDATED')
            ORDER BY e."createdAt" DESC LIMIT 1) AS "riskLevel"
        FROM unnest(${customerIds}::text[]) AS c(id)` : Promise.resolve([]),
      chargeIds.length ? this.prisma.$queryRaw<Array<{ id: string; lastReminderAt: Date | null; recommendation: unknown }>>`
        SELECT h.id,
          (SELECT e."createdAt" FROM "TimelineEvent" e WHERE e."orgId" = ${orgId} AND e."chargeId" = h.id
            AND e."action" IN ('CHARGE_REMINDER_SENT', 'COLLECTION_REMINDER_SENT') ORDER BY e."createdAt" DESC LIMIT 1) AS "lastReminderAt",
          (SELECT e."metadata" FROM "TimelineEvent" e WHERE e."orgId" = ${orgId} AND e."chargeId" = h.id
            AND e."action" = 'COLLECTION_ACTION_RECOMMENDED' ORDER BY e."createdAt" DESC LIMIT 1) AS recommendation
        FROM unnest(${chargeIds}::text[]) AS h(id)` : Promise.resolve([]),
    ])
    const signalsByCustomer = new Map(customerSignals.map((row) => [row.id, row] as const))
    const signalsByCharge = new Map(chargeSignals.map((row) => [row.id, row] as const))

    const ordersMoney = await readOrdersMoney(this.prisma, orgId, charges.flatMap((item) => item.salesOrderId ?? []))

    const riskWeight: Record<CollectionRiskLevel, number> = { NORMAL: 0, WARNING: 1, RESTRICTED: 2, SUSPENDED: 3 }
    const priorityWeight: Record<CollectionPriority, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 }

    const items = charges.map((charge: any) => {
      const dueDate = new Date(charge.dueDate)
      const isOverdue = dueDate.getTime() < now.getTime() || charge.status === 'OVERDUE'
      const daysOverdue = isOverdue ? daysBetweenUtc(dueDate, now) : 0
      const lastPaymentDate = charge.payments?.[0]?.paidAt ?? charge.paidAt ?? null
      const lastTimelineDate = signalsByCustomer.get(charge.customerId)?.lastEventAt ?? null
      const lastWhatsappDate = signalsByCustomer.get(charge.customerId)?.lastMessageAt ?? null
      const lastContactDate = [lastTimelineDate, lastWhatsappDate].filter(Boolean).sort((a: Date, b: Date) => b.getTime() - a.getTime())[0] ?? null
      const lastChargeReminderDate = signalsByCharge.get(charge.id)?.lastReminderAt ?? null
      const riskLevel = asRiskLevel(signalsByCustomer.get(charge.customerId)?.riskLevel)
      const riskScore = riskLevel ? riskWeight[riskLevel] : 0
      const noRecentContact = !lastContactDate || daysBetweenUtc(new Date(lastContactDate), now) >= 3

      let recommendedAction: CollectionAction = 'WAIT_FOR_DUE_DATE'
      const suspended = this.isSuspended(ordersMoney, charge)
      if (charge.amountCents <= 0 || !charge.customerId || suspended) recommendedAction = 'REVIEW_CHARGE'
      else if (isOverdue && (daysOverdue >= 7 || riskScore >= 2)) recommendedAction = 'CALL_CUSTOMER'
      else if (isOverdue && !lastChargeReminderDate) recommendedAction = 'SEND_PAYMENT_LINK'
      else if (isOverdue && noRecentContact) recommendedAction = 'SEND_REMINDER'
      else if (daysOverdue === 0 && dueDate.getTime() <= now.getTime() + 2 * 24 * 60 * 60 * 1000) recommendedAction = 'SEND_REMINDER'

      const priority: CollectionPriority = isOverdue && (charge.amountCents >= 100000 || daysOverdue >= 7 || riskScore >= 2) ? 'HIGH' : isOverdue || riskLevel === 'WARNING' ? 'MEDIUM' : 'LOW'
      const priorityReason = suspended ? 'Cobrança acima do valor do pedido: ajuste antes de cobrar' : isOverdue
        ? `${daysOverdue} dia(s) de atraso${riskLevel ? `, risco ${riskLevel}` : ''}`
        : `Cobrança a vencer em ${Math.max(0, daysBetweenUtc(now, dueDate))} dia(s)${riskLevel ? `, risco ${riskLevel}` : ''}`
      const recommendedActionTarget = recommendedAction === 'CALL_CUSTOMER' || recommendedAction === 'SEND_REMINDER' || recommendedAction === 'SEND_PAYMENT_LINK' ? 'CUSTOMER' : 'CHARGE'
      const paidAmountCents = (charge.payments ?? []).reduce((total: number, payment: any) => total + Number(payment.amountCents ?? 0), 0)
      const summary = { priority, priorityReason, daysOverdue, lastPaymentDate, lastContactDate, lastChargeReminderDate, riskLevel, recommendedAction, recommendedActionTarget, evaluatedAt: now }
      return { ...charge, paidAmountCents, balanceCents: Math.max(0, charge.amountCents - paidAmountCents), financialOperationalSummary: summary, nextBestCollectionAction: recommendedAction }
    }).sort((a: any, b: any) => {
      const sa = a.financialOperationalSummary
      const sb = b.financialOperationalSummary
      return (sb.daysOverdue > 0 ? 1 : 0) - (sa.daysOverdue > 0 ? 1 : 0)
        || b.amountCents - a.amountCents
        || (sb.riskLevel ? riskWeight[sb.riskLevel as CollectionRiskLevel] : 0) - (sa.riskLevel ? riskWeight[sa.riskLevel as CollectionRiskLevel] : 0)
        || (sa.lastContactDate ? 1 : 0) - (sb.lastContactDate ? 1 : 0)
        || priorityWeight[sb.priority as CollectionPriority] - priorityWeight[sa.priority as CollectionPriority]
    }).slice(0, limit)

    await Promise.all(items.map(async (item: any) => {
      const previous = signalsByCharge.get(item.id)?.recommendation
      const previousPriority = metadataValue(previous, 'priority')
      const previousAction = metadataValue(previous, 'recommendedAction')
      const summary = item.financialOperationalSummary
      if (previousPriority === summary.priority && previousAction === summary.recommendedAction) return
      await this.safeTimelineLog({
        orgId,
        action: 'COLLECTION_ACTION_RECOMMENDED',
        description: `Ação de cobrança recomendada: ${summary.recommendedAction}`,
        customerId: item.customerId,
        chargeId: item.id,
        serviceOrderId: item.serviceOrderId ?? undefined,
        metadata: { priority: summary.priority, recommendedAction: summary.recommendedAction, riskLevel: summary.riskLevel, daysOverdue: summary.daysOverdue },
      })
      if (previousPriority && previousPriority !== summary.priority) {
        await this.safeTimelineLog({
          orgId,
          action: 'COLLECTION_PRIORITY_CHANGED',
          description: `Prioridade de cobrança alterada para ${summary.priority}`,
          customerId: item.customerId,
          chargeId: item.id,
          serviceOrderId: item.serviceOrderId ?? undefined,
          metadata: { previousPriority, priority: summary.priority, recommendedAction: summary.recommendedAction },
        })
      }
    }))

    return { items, meta: { limit, total: items.length } }
  }

  /** Lote A: cobrança de pedido acima do que o cliente deve. Fica sem lembrete, link novo e recebimento manual até o ajuste. */
  private isSuspended(orders: Map<string, OrderMoney>, charge: { id: string; salesOrderId?: string | null }) {
    const active = charge.salesOrderId ? orders.get(charge.salesOrderId)?.charge : null
    return active?.id === charge.id && active.suspended
  }

  // =========================
  // LIST
  // =========================
  async listCharges(orgId: string, query?: ChargesQueryDto) {
    const page = Number(query?.page) || 1
    const limit = Number(query?.limit) || 20
    const skip = (page - 1) * limit

    const where: Prisma.ChargeWhereInput = { orgId }

    if (query?.status) {
      where.status = query.status
    }

    if (query?.serviceOrderId) {
      where.serviceOrderId = query.serviceOrderId
    }

    if (query?.customerId) {
      where.customerId = query.customerId
    }

    if (query?.q) {
      const q = String(query.q)
      where.OR = [
        // Parte do identificador da cobrança ou da O.S., como a busca da tela sempre aceitou.
        { id: { contains: q, mode: 'insensitive' } },
        { serviceOrderId: { contains: q, mode: 'insensitive' } },
        { serviceOrder: { title: { contains: q, mode: 'insensitive' } } },
        { notes: { contains: q, mode: 'insensitive' } },
        {
          customer: {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q, mode: 'insensitive' } },
            ],
          },
        },
      ]
    }

    const [items, total] = await Promise.all([
      this.prisma.charge.findMany({
        where,
        include: {
          customer: true,
          serviceOrder: true,
          payments: { select: { amountCents: true, paidAt: true, method: true, refunds: { select: { amountCents: true, reversedAt: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip,
      }),
      this.prisma.charge.count({ where }),
    ])

    const evaluatedAt = new Date()
    return {
      items: items.map((charge) => {
        const paidAmountCents = charge.payments.reduce((total, payment) => total + payment.amountCents, 0)
        const refundedAmountCents = charge.payments.reduce((sum, payment) => sum + (payment.refunds ?? []).reduce((value, refund) => value + (refund.reversedAt ? 0 : refund.amountCents), 0), 0)
        const daysOverdue = charge.status === 'OVERDUE' ? daysBetweenUtc(charge.dueDate, evaluatedAt) : null
        return {
          ...charge,
          paidAmountCents,
          refundedAmountCents,
          netReceivedAmountCents: paidAmountCents - refundedAmountCents,
          balanceCents: Math.max(0, charge.amountCents - paidAmountCents),
          daysOverdue,
          evaluatedAt,
        }
      }),
      meta: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    }
  }

  async getCharge(orgId: string, id: string) {
    const charge = await this.prisma.charge.findFirst({
      where: { id, orgId },
      include: { customer: true, serviceOrder: true, payments: { include: { refunds: { select: { amountCents: true, reversedAt: true } } } } },
    })

    if (!charge) throw new NotFoundException('Charge não encontrada')
    const paidAmountCents = charge.payments.reduce((total, payment) => total + payment.amountCents, 0)
    const refundedAmountCents = charge.payments.reduce((sum, payment) => sum + (payment.refunds ?? []).reduce((value, refund) => value + (refund.reversedAt ? 0 : refund.amountCents), 0), 0)
    const evaluatedAt = new Date()
    return {
      ...charge,
      paidAmountCents,
      refundedAmountCents,
      netReceivedAmountCents: paidAmountCents - refundedAmountCents,
      balanceCents: Math.max(0, charge.amountCents - paidAmountCents),
      daysOverdue: charge.status === 'OVERDUE' ? daysBetweenUtc(charge.dueDate, evaluatedAt) : null,
      evaluatedAt,
    }
  }

  /**
   * Lote A — o dinheiro de um pedido de venda: os seis valores, os pagamentos de todas as cobranças dele, os reembolsos e o
   * último link. Leitura própria: a carteira e o detalhe da cobrança continuam com o contrato que as telas já validam.
   */
  async orderSettlement(orgId: string, orderId: string) {
    const money = await readOrderMoney(this.prisma, orgId, orderId)
    if (!money) throw new NotFoundException('Pedido não encontrado nesta empresa.')
    const [payments, link] = await Promise.all([
      this.prisma.payment.findMany({
        where: { orgId, charge: { orgId, salesOrderId: orderId } },
        orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true, chargeId: true, amountCents: true, method: true, paidAt: true, externalRef: true,
          disputes: { where: { closedAt: null }, select: { id: true } },
          refunds: {
            orderBy: [{ refundedAt: 'desc' }, { id: 'desc' }],
            select: {
              id: true, amountCents: true, source: true, refundedAt: true, reason: true, actorUserId: true,
              reversedAt: true, reversalReason: true, reversedByUserId: true,
            },
          },
        },
      }),
      this.prisma.chargePaymentLink.findFirst({
        where: { orgId, charge: { orgId, salesOrderId: orderId } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { status: true, amountCents: true, expiresAt: true },
      }),
    ])
    const authors = await authorNames(this.prisma, orgId, payments.flatMap((payment) => payment.refunds.flatMap((refund) => [refund.actorUserId, refund.reversedByUserId])))
    return {
      orderId, money, link, manualRefundsEnabled: closingWritesEnabled(),
      payments: payments.map(({ externalRef, disputes, refunds, ...payment }) => {
        const refunded = refunds.reduce((sum, refund) => sum + (refund.reversedAt ? 0 : refund.amountCents), 0)
        return {
          ...payment,
          /** Recebido pelo Stripe: é reembolsado lá, e o aviso dele registra aqui. */
          provider: externalRef !== null,
          /** Contestação aberta no cartão: o cliente pode receber por ela. */
          disputed: disputes.length > 0,
          /** Quanto ainda cabe num reembolso manual deste pagamento. */
          refundableCents: externalRef === null ? Math.max(0, Math.min(money.toReturnCents, payment.amountCents - refunded)) : 0,
          refunds: refunds.map(({ actorUserId, reversedByUserId, ...refund }) => ({
            ...refund, author: authors.get(actorUserId ?? '') ?? null, reversedBy: authors.get(reversedByUserId ?? '') ?? null,
          })),
        }
      }),
    }
  }

  /** Lote A — cobranças abertas acima do que o pedido permite cobrar, com o valor correto de cada uma. */
  async suspendedCharges(orgId: string) {
    const candidates = await this.prisma.charge.findMany({
      where: {
        orgId, status: { in: ['PENDING', 'OVERDUE'] },
        // Só estes fatos deixam uma cobrança acima do correto: assim a leitura não percorre a carteira inteira.
        salesOrder: {
          is: { OR: [{ status: 'CANCELED' }, { returns: { some: {} } }, { cancellations: { some: {} } }, { charges: { some: { status: 'CANCELED', payments: { some: {} } } } }] },
        },
      },
      select: { id: true, salesOrderId: true, amountCents: true, currency: true },
    })
    const orders = await readOrdersMoney(this.prisma, orgId, candidates.flatMap((charge) => charge.salesOrderId ?? []))
    return candidates.flatMap((charge) => this.isSuspended(orders, charge)
      ? [{ chargeId: charge.id, orderId: charge.salesOrderId!, amountCents: charge.amountCents, correctCents: orders.get(charge.salesOrderId!)!.charge!.correctCents, currency: charge.currency }]
      : [])
  }

  async getPayment(orgId: string, id: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id, orgId },
      include: {
        charge: {
          include: { customer: true },
        },
      },
    })

    if (!payment) throw new NotFoundException('Pagamento não encontrado')
    return payment
  }

  // =========================
  // CREATE
  // =========================
  async createCharge(input: {
    commercialAdmission?: (tx: Prisma.TransactionClient) => Promise<unknown>
    orgId: string
    customerId: string
    amountCents: number
    dueDate: Date
    actorUserId?: string | null
    notes?: string | null
    serviceOrderId?: string | null
    /** Sales order origin (ECOM-13). Eligibility is enforced by the caller's commercialAdmission. */
    salesOrderId?: string | null
    /** Explicit charge currency for origins that record their own currency (sales orders). */
    currency?: string | null
    idempotencyKey?: string | null
  }) {
    this.assertAmountCents(input.amountCents)
    if (input.serviceOrderId && input.salesOrderId) {
      throw new BadRequestException('A cobrança deve ter uma única origem: O.S. ou pedido de venda.')
    }
    if (input.currency != null && !/^[A-Z]{3}$/.test(input.currency)) {
      throw new BadRequestException('Moeda inválida.')
    }
    this.logCritical({
      level: 'log',
      action: 'CREATE_CHARGE_START',
      entityId: input.serviceOrderId ?? input.customerId,
      message: 'Iniciando createCharge',
      extra: { orgId: input.orgId, customerId: input.customerId },
    })

    const customer = await this.prisma.customer.findFirst({
      where: { id: input.customerId, orgId: input.orgId },
      select: { id: true },
    })
    if (!customer) {
      throw new NotFoundException('Cliente não encontrado para a organização')
    }

    if (input.serviceOrderId) {
      const serviceOrder = await this.assertServiceOrderEligibleForCharge({
        orgId: input.orgId,
        serviceOrderId: input.serviceOrderId,
        customerId: input.customerId,
      })
      if (serviceOrder.customerId !== input.customerId) {
        throw new BadRequestException('serviceOrderId deve pertencer ao mesmo customerId')
      }
    }

    const quoteTerms = input.serviceOrderId ? await quoteChargeTerms(this.prisma,input.orgId,input.serviceOrderId,input.amountCents) : null

    const idempotencyKey =
      input.idempotencyKey?.trim() ||
      this.buildChargeCreateIdempotencyKey(input)
    const idemScope = 'finance.create_charge'
    const idemPayload = {
      customerId: input.customerId,
      amountCents: input.amountCents,
      dueDate: input.dueDate.toISOString(),
      notes: input.notes ?? null,
      serviceOrderId: input.serviceOrderId ?? null,
      ...(input.salesOrderId ? { salesOrderId: input.salesOrderId, currency: input.currency ?? null } : {}),
    }
    const idem = await this.idempotency.begin({
      orgId: input.orgId,
      scope: idemScope,
      idempotencyKey,
      payload: idemPayload,
    })
    if (idem.mode === 'replay') {
      return {
        ...(idem.response as any),
        operation: this.buildOperationStatus({
          status: 'duplicate',
          reason: 'idempotency_replay',
          idempotencyKey,
        }),
      }
    }
    const idemRecordId = idem.recordId
    try {
      let charge: any = null
      try {
        charge = await this.prisma.$transaction(async tx => {
          await input.commercialAdmission?.(tx)
          const created = await tx.charge.create({
            data: {
              orgId: input.orgId,
              customerId: input.customerId,
              idempotencyKey,
              amountCents: input.amountCents,
              dueDate: input.dueDate,
              status: 'PENDING',
              notes: input.notes ?? null,
              serviceOrderId: input.serviceOrderId ?? null,
              salesOrderId: input.salesOrderId ?? null,
              ...(quoteTerms ? {currency:quoteTerms.currency} : input.currency ? { currency: input.currency } : {}),
            },
            include: { customer: true },
          })
          const timelineEvent = await this.timeline.logInTransaction({
            orgId: input.orgId,
            action: 'CHARGE_CREATED',
            description: `Cobrança criada para ${created.customer?.name ?? 'cliente'}`,
            customerId: created.customerId,
            serviceOrderId: created.serviceOrderId,
            chargeId: created.id,
            metadata: { actorUserId: input.actorUserId ?? null, amountCents: created.amountCents, currency: created.currency, dueDate: created.dueDate.toISOString(), origin: 'operational' },
          }, tx)
          await this.outbox.enqueue(tx, {
            orgId: input.orgId,
            eventType: 'CHARGE_CREATED',
            aggregateType: 'Charge',
            aggregateId: created.id,
            actorId: input.actorUserId,
            idempotencyKey: `charge-created:${idempotencyKey}`,
            payload: { timelineEventId: timelineEvent.id, chargeId: created.id, customerId: created.customerId },
          })
          return created
        })
      } catch (err: any) {
        if (err?.code !== 'P2002') throw err
        const existing = await this.prisma.charge.findFirst({
          where: { orgId: input.orgId, idempotencyKey },
          include: { customer: true },
        })
        if (!existing) throw err
        const replayPayload = {
          ...existing,
          idempotent: true,
          operation: this.buildOperationStatus({
            status: 'duplicate',
            reason: 'duplicate_charge_prevented',
            idempotencyKey,
          }),
        }
        await this.idempotency.complete(idemRecordId, replayPayload)
        return replayPayload
      }

      let whatsappFallbackUsed = false
      if (charge.customer?.phone) {
        await this.sendChargeWhatsApp(charge.id).catch((err) => {
          whatsappFallbackUsed = true
          this.metrics.increment('integrationTemporaryFailures')
          this.logCritical({
            level: 'warn',
            action: 'WHATSAPP_SEND_CHARGE',
            entityId: charge.id,
            message: 'Falha de integração no envio de cobrança. Fluxo seguirá em modo degradado',
            extra: { error: err?.message ?? String(err) },
          })
        })
      }

      this.logCritical({
        level: whatsappFallbackUsed ? 'warn' : 'log',
        action: 'CREATE_CHARGE_RESULT',
        entityId: charge.id,
        message: whatsappFallbackUsed
          ? 'Cobrança criada com fallback de WhatsApp (mensagem em fila/pendente)'
          : 'Cobrança criada com sucesso',
        extra: { chargeId: charge.id, orgId: input.orgId },
      })

      void this.analytics.track({
        orgId: input.orgId,
        userId: input.actorUserId ?? undefined,
        event:
          (UsageMetricEvent as any)?.CHARGE_CREATED ??
          (UsageMetricEvent as any)?.LOGIN,
        metadata: {
          source: 'finance_create_charge',
          chargeId: charge.id,
          customerId: charge.customerId,
          serviceOrderId: charge.serviceOrderId,
        },
      })
      const result = {
        ...charge,
        idempotent: false,
        operation: this.buildOperationStatus({
          status: 'executed',
          reason: whatsappFallbackUsed ? 'charge_created_with_retry_scheduled' : 'charge_created',
          idempotencyKey,
        }),
        degraded: whatsappFallbackUsed
          ? {
              channel: 'whatsapp',
              reason: 'whatsapp_send_failed',
              fallback: 'message_queued',
              status: 'retry_scheduled' as OperationalExecutionStatus,
            }
          : null,
      }
      await this.idempotency.complete(idemRecordId, result)
      return result
    } catch (error: any) {
      await this.idempotency.fail(idemRecordId, error?.code)
      if (isQuoteTermsError(error)) throw new BadRequestException(quoteTermsMessage)
      if (isReturnBillingBlock(error)) throw new ReturnBillingBlockedException()
      throw error
    }
  }

  /** Grava a cobrança e, se ela é de um pedido, encerra na mesma transação os links emitidos pelo valor anterior. */
  private writeCharge(
    charge: { id: string; salesOrderId: string | null },
    actor: { orgId: string; actorUserId?: string | null },
    closesLinks: boolean,
    change: Prisma.ChargeUpdateManyArgs,
  ) {
    if (!charge.salesOrderId || !closesLinks) return this.prisma.charge.updateMany(change)
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.charge.updateMany(change)
      if (result.count === 1) await closePaymentLinks(tx, this.outbox, actor.orgId, charge.id, actor.actorUserId ?? null)
      return result
    })
  }

  /** Lote A: leva a cobrança suspensa ao valor correto do pedido. Repetir depois de ajustada não muda nada. */
  async reconcileCharge(input: { orgId: string; id: string; actorUserId: string | null; expectedChargeCents: number }) {
    const charge = await this.prisma.charge.findFirst({ where: { id: input.id, orgId: input.orgId }, select: { salesOrderId: true } })
    if (!charge) throw new NotFoundException('Charge não encontrada')
    const orderId = charge.salesOrderId
    if (!orderId) throw new BadRequestException('Só cobrança de pedido de venda é ajustada ao pedido.')
    const adjusted = await this.prisma.$transaction(async (tx) => {
      await lockSalesOrder(tx, input.orgId, orderId)
      const money = await readOrderMoney(tx, input.orgId, orderId)
      if (money?.charge?.id !== input.id) return null
      return this.adjustOrderCharge(tx, {
        orgId: input.orgId, orderId, actorUserId: input.actorUserId, reason: 'Ajuste ao valor atual do pedido', expectedChargeCents: input.expectedChargeCents,
      })
    })
    await adjusted?.announce()
    return this.orderSettlement(input.orgId, orderId)
  }

  /** Para o Comercial, dentro da transação do cancelamento ou da devolução, com o pedido travado. */
  adjustOrderCharge(tx: Prisma.TransactionClient, input: Parameters<typeof adjustOrderCharge>[2]) {
    return adjustOrderCharge(tx, { outbox: this.outbox, timeline: this.timeline }, input)
  }

  closeLinksIfSuspended(tx: Prisma.TransactionClient, orgId: string, money: OrderMoney, actorUserId: string) {
    return closeLinksIfSuspended(tx, this.outbox, orgId, money, actorUserId)
  }

  async updateCharge(input: {
    orgId: string
    id: string
    amountCents?: number
    dueDate?: Date
    status?: $Enums.ChargeStatus
    notes?: string | null
    actorUserId?: string | null
    expectedUpdatedAt?: string | null
  }) {
    if (input.amountCents !== undefined) this.assertAmountCents(input.amountCents)
    if (input.status === 'CANCELED') {
      throw new BadRequestException('Use o fluxo de cancelamento com motivo obrigatório.')
    }
    const charge = await this.prisma.charge.findFirst({
      where: { id: input.id, orgId: input.orgId },
      select: { id: true, status: true, amountCents: true, dueDate: true, paidAt: true, updatedAt: true, salesOrderId: true },
    })

    if (!charge) throw new NotFoundException('Charge não encontrada')
    if (['PAID', 'CANCELED'].includes(charge.status) && input.amountCents !== undefined && input.amountCents !== charge.amountCents) {
      throw new BadRequestException('O valor de uma cobrança paga ou cancelada não pode ser alterado.')
    }

    if (['PAID', 'CANCELED'].includes(charge.status) && input.dueDate !== undefined && input.dueDate.getTime() !== charge.dueDate?.getTime()) {
      throw new BadRequestException('O vencimento de uma cobrança encerrada não pode ser alterado.')
    }

    // F2 · Lote 7.1: com pagamento parcial, o novo valor precisa continuar acima do que já foi pago
    // (senão o saldo ficaria zerado ou negativo sem a cobrança ser quitada).
    if (input.amountCents !== undefined && input.amountCents !== charge.amountCents && charge.status !== 'PAID' && charge.status !== 'CANCELED') {
      const paid = (await this.prisma.payment.aggregate({ where: { orgId: input.orgId, chargeId: charge.id }, _sum: { amountCents: true } }))._sum.amountCents ?? 0
      if (paid > 0 && input.amountCents <= paid) {
        throw new BadRequestException({
          code: 'CHARGE_AMOUNT_BELOW_PAID',
          message: 'O novo valor precisa ser maior que o total já pago nesta cobrança.',
          details: { chargeId: charge.id, paidCents: paid },
        })
      }
    }

    const newAmount = input.amountCents !== undefined && input.amountCents !== charge.amountCents
    if (charge.salesOrderId && (newAmount || input.status === 'PAID')) {
      const money = await readOrderMoney(this.prisma, input.orgId, charge.salesOrderId)
      if (newAmount && money?.charge?.id === charge.id && input.amountCents! > money.charge.correctCents) {
        throw new BadRequestException({
          code: 'CHARGE_ABOVE_SALES_ORDER',
          message: 'O valor não pode passar do que o pedido ainda permite cobrar.',
          details: { chargeId: charge.id, correctCents: money.charge.correctCents },
        })
      }
      if (!newAmount) assertNotSuspended(money, charge.id)
    }

    if (input.status) {
      this.assertChargeStatusTransition(charge.status, input.status)
    }

    const expectedUpdatedAt = this.parseExpectedUpdatedAt(
      input.expectedUpdatedAt,
    )

    const mutation = await this.writeCharge(charge, input, newAmount || input.status === 'PAID', {
      where: {
        id: charge.id,
        orgId: input.orgId,
        updatedAt: expectedUpdatedAt,
      },
      data: {
        amountCents: input.amountCents,
        dueDate: input.dueDate,
        status: input.status,
        paidAt:
          input.status === 'PAID'
            ? (charge.paidAt ?? new Date())
            : input.status === 'PENDING' || input.status === 'OVERDUE'
              ? null
              : undefined,
        notes: input.notes,
      },
    })
    if (mutation.count !== 1) {
      const latest = await this.prisma.charge.findFirst({
        where: { id: charge.id, orgId: input.orgId },
        select: { id: true, status: true, updatedAt: true },
      })
      throw new ConflictException({
        code: 'CHARGE_CONCURRENT_MODIFICATION',
        message:
          'Cobrança foi alterada por outra operação. Recarregue antes de salvar.',
        details: latest ?? { chargeId: input.id },
      })
    }

    const updated = await this.prisma.charge.findFirst({
      where: { id: charge.id, orgId: input.orgId },
    })
    await this.safeTimelineLog({
      orgId: input.orgId,
      action: 'CHARGE_UPDATED',
      description: `Cobrança ${charge.id} atualizada`,
      chargeId: charge.id,
      metadata: {
        actorUserId: input.actorUserId ?? null,
        chargeId: charge.id,
        previousStatus: charge.status,
        nextStatus: input.status ?? charge.status,
        amountCents: input.amountCents,
        dueDate: input.dueDate?.toISOString() ?? null,
      },
    })
    return updated
  }

  private normalizeCancellationReason(reason: string) {
    const normalized = String(reason ?? '').trim()
    if (normalized.length < 3) {
      throw new BadRequestException('Motivo do cancelamento é obrigatório')
    }
    if (normalized.length > 1000) {
      throw new BadRequestException(
        'Motivo do cancelamento deve ter no máximo 1000 caracteres',
      )
    }
    return normalized
  }

  async cancelCharge(input: {
    orgId: string
    id: string
    actorUserId?: string | null
    cancellationReason: string
    expectedUpdatedAt?: string | null
  }) {
    const reason = this.normalizeCancellationReason(input.cancellationReason)
    const charge = await this.prisma.charge.findFirst({
      where: { id: input.id, orgId: input.orgId },
      select: {
        id: true,
        status: true,
        updatedAt: true,
        customerId: true,
        serviceOrderId: true,
        amountCents: true,
        canceledAt: true,
        canceledByUserId: true,
        cancellationReason: true,
        salesOrderId: true,
      },
    })

    if (!charge) throw new NotFoundException('Charge não encontrada')
    if (charge.status === 'PAID') {
      throw new BadRequestException('Cobrança paga não pode ser cancelada')
    }
    if (charge.status === 'CANCELED') {
      return { ...charge, idempotent: true }
    }

    // F2 · Lote 7.1: cobrança com pagamento parcial registrado não pode ser cancelada — o dinheiro
    // recebido ficaria sem dívida. Um pagamento concorrente muda a versão e o cancelamento abaixo falha.
    const paidCount = await this.prisma.payment.count({ where: { orgId: input.orgId, chargeId: charge.id } })
    if (paidCount > 0) {
      throw new BadRequestException({
        code: 'CHARGE_HAS_PAYMENTS',
        message: 'Cobrança com pagamento registrado não pode ser cancelada.',
        details: { chargeId: charge.id },
      })
    }

    this.assertChargeStatusTransition(charge.status, 'CANCELED')
    const expectedUpdatedAt = this.parseExpectedUpdatedAt(
      input.expectedUpdatedAt,
    )
    const canceledAt = new Date()

    const mutation = await this.writeCharge(charge, input, true, {
      where: {
        id: charge.id,
        orgId: input.orgId,
        updatedAt: expectedUpdatedAt,
      },
      data: {
        status: 'CANCELED',
        canceledAt,
        canceledByUserId: input.actorUserId ?? null,
        cancellationReason: reason,
      },
    })

    if (mutation.count !== 1) {
      const latest = await this.prisma.charge.findFirst({
        where: { id: charge.id, orgId: input.orgId },
        select: { id: true, status: true, updatedAt: true },
      })
      throw new ConflictException({
        code: 'CHARGE_CONCURRENT_MODIFICATION',
        message:
          'Cobrança foi alterada por outra operação. Recarregue antes de cancelar.',
        details: latest ?? { chargeId: input.id },
      })
    }

    const metadata = {
      chargeId: charge.id,
      customerId: charge.customerId,
      serviceOrderId: charge.serviceOrderId ?? null,
      amountCents: charge.amountCents,
      previousStatus: charge.status,
      nextStatus: 'CANCELED',
      cancellationReason: reason,
      canceledByUserId: input.actorUserId ?? null,
      canceledAt: canceledAt.toISOString(),
      actorUserId: input.actorUserId ?? null,
    }

    await this.safeTimelineLog({
      orgId: input.orgId,
      action: 'CHARGE_CANCELED',
      description: `Cobrança ${charge.id} cancelada`,
      customerId: charge.customerId,
      serviceOrderId: charge.serviceOrderId ?? null,
      chargeId: charge.id,
      metadata,
    })

    try {
      await this.audit.log({
        orgId: input.orgId,
        action: 'CHARGE_CANCELED',
        actorUserId: input.actorUserId ?? null,
        entityType: 'Charge',
        entityId: charge.id,
        context: 'Cobrança cancelada sem exclusão física',
        metadata,
      })
    } catch (error) {
      this.logCritical({
        level: 'error',
        action: 'CHARGE_CANCELED_AUDIT_FAILED',
        entityId: charge.id,
        message: 'Falha ao registrar auditoria de cancelamento de cobrança',
        extra: {
          orgId: input.orgId,
          error: error instanceof Error ? error.message : String(error),
        },
      })
    }

    return this.prisma.charge.findFirst({
      where: { id: charge.id, orgId: input.orgId },
    })
  }

  private parseManualPaymentDate(value?: string | null): Date {
    if (!value) return new Date()

    const paidAt = new Date(value)
    if (Number.isNaN(paidAt.getTime())) {
      throw new BadRequestException('paidAt inválido')
    }
    if (paidAt.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
      throw new BadRequestException('paidAt não pode estar no futuro')
    }

    return paidAt
  }

  // =========================
  // PAYMENT
  // =========================
  async payCharge(input: {
    commercialAdmission?: (tx: Prisma.TransactionClient) => Promise<unknown>
    orgId: string
    chargeId: string
    amountCents: number
    method: $Enums.PaymentMethod
    actorUserId?: string | null
    idempotencyKey?: string | null
    paidAt?: string | null
    notes?: string | null
    externalRef?: string
    currency?: string
  }) {
    // Reject tenant-forged identifiers before reserving an idempotency key. The
    // transaction repeats this lookup because it remains the authority for the
    // payment mutation and its tenant boundary.
    const visibleCharge = await this.prisma.charge.findFirst({
      where: { id: input.chargeId, orgId: input.orgId },
      select: { id: true, salesOrderId: true },
    })
    if (!visibleCharge) throw new NotFoundException('Charge não encontrada')
    const salesOrderId = visibleCharge.salesOrderId ?? null
    // Lote A: dinheiro de pedido que o provedor já recebeu é sempre registrado, uma única vez, mesmo com a cobrança
    // ajustada, paga ou cancelada depois. O que passar do devido vira saldo a devolver.
    const providerOrderPayment = Boolean(salesOrderId && input.externalRef)

    const paidAt = this.parseManualPaymentDate(input.paidAt)
    const notes = input.notes?.trim() || null
    if (notes && notes.length > 2000) {
      throw new BadRequestException('notes deve ter no máximo 2000 caracteres')
    }

    this.logCritical({
      level: 'log',
      action: 'PAY_CHARGE_START',
      entityId: input.chargeId,
      message: 'Iniciando payCharge',
      extra: { orgId: input.orgId, amountCents: input.amountCents, method: input.method },
    })

    const idempotencyKey =
      input.idempotencyKey?.trim() ||
      ['charge-pay', input.orgId, input.chargeId, input.method, String(input.amountCents)].join(':')
    const idem = await this.idempotency.begin({
      orgId: input.orgId,
      scope: 'finance.pay_charge',
      idempotencyKey,
      payload: {
        chargeId: input.chargeId,
        amountCents: input.amountCents,
        method: input.method,
        paidAt: input.paidAt ?? null,
        notes,
        ...(input.externalRef ? { externalRef: input.externalRef, currency: input.currency } : {}),
      },
    })
    if (idem.mode === 'replay') {
      return {
        ...(idem.response as any),
        operation: this.buildOperationStatus({
          status: 'duplicate',
          reason: 'idempotency_replay',
          idempotencyKey,
        }),
      }
    }

    const idemRecordId = idem.recordId

    try {
      const { charge, payment, idempotent } = await this.prisma.$transaction(
        async (tx) => {
      if (salesOrderId) await lockSalesOrder(tx, input.orgId, salesOrderId)
      const charge = await tx.charge.findFirst({
        where: { id: input.chargeId, orgId: input.orgId },
      })

      if (!charge) throw new NotFoundException('Charge não encontrada')
      if (input.currency && charge.currency.toLowerCase() !== input.currency.toLowerCase()) {
        throw new ConflictException('Moeda da cobrança alterada. Conciliação necessária.')
      }
      if (charge.status === 'CANCELED' && !providerOrderPayment) {
        throw new BadRequestException({
          code: 'CHARGE_STATE_INVALID_FOR_PAYMENT',
          message: 'Cobrança cancelada não pode receber novo pagamento.',
          details: { chargeId: input.chargeId, status: charge.status },
        })
      }
      if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
        throw new BadRequestException({
          code: 'PAYMENT_AMOUNT_INVALID',
          message: 'O valor do pagamento deve ser um inteiro positivo em centavos.',
        })
      }
      // F2 · Lote 7.1 — pagamentos parciais (aprovados pelo proprietário em 22/12/2026).
      // Saldo = valor da cobrança − soma dos pagamentos registrados (a mesma regra de balanceCents da
      // leitura; estorno afeta o caixa e não reabre a dívida). Nenhum pagamento pode passar do saldo.
      // Inteiros em centavos: nenhuma conversão de ponto flutuante.
      const closed = charge.status === 'PAID' || charge.status === 'CANCELED'
      let settles = true
      if (providerOrderPayment) {
        const recorded = await tx.payment.findFirst({ where: { orgId: input.orgId, externalRef: input.externalRef } })
        if (recorded && (recorded.chargeId !== charge.id || recorded.amountCents !== input.amountCents)) {
          throw new ConflictException('Referência de pagamento divergente. Conciliação necessária.')
        }
        if (recorded) return { charge, payment: recorded, idempotent: true }
        const paid = await tx.payment.aggregate({ where: { orgId: input.orgId, chargeId: charge.id }, _sum: { amountCents: true } })
        settles = !closed && (paid._sum.amountCents ?? 0) + input.amountCents >= charge.amountCents
      } else if (salesOrderId) {
        assertNotSuspended(await readOrderMoney(tx, input.orgId, salesOrderId), charge.id)
      }
      if (charge.status !== 'PAID' && !providerOrderPayment) {
        const paidSoFar = (await tx.payment.aggregate({
          where: { orgId: input.orgId, chargeId: charge.id },
          _sum: { amountCents: true },
        }))._sum.amountCents ?? 0
        const remainingCents = charge.amountCents - paidSoFar
        if (remainingCents <= 0 || input.amountCents > remainingCents) {
          throw new BadRequestException({
            code: 'PAYMENT_AMOUNT_EXCEEDS_BALANCE',
            message: 'O valor do pagamento não pode ser maior que o saldo da cobrança.',
            details: { chargeId: charge.id, remainingCents: Math.max(0, remainingCents) },
          })
        }
        settles = input.amountCents === remainingCents
      }

      // Concorrência: a versão lida (updatedAt) é condição da escrita. Dois pagamentos simultâneos leem
      // a mesma versão; só um grava e o outro recebe conflito, sem passar do saldo. Pagamento parcial
      // apenas avança a versão; o que quita o saldo muda a situação para PAID.
      const mutation = providerOrderPayment && closed ? { count: 1 } : await tx.charge.updateMany({
        where: {
          id: charge.id,
          orgId: input.orgId,
          status: { in: ['PENDING', 'OVERDUE'] },
          amountCents: charge.amountCents,
          updatedAt: charge.updatedAt,
          ...(input.currency ? { currency: charge.currency } : {}),
        },
        data: settles ? { status: 'PAID', paidAt } : { updatedAt: new Date() },
      })

      if (mutation.count !== 1) {
        if (providerOrderPayment) throw new ConflictException('Cobrança alterada durante o registro do pagamento. Repetir evento.')
        const alreadyPaid = await tx.charge.findFirst({
          where: { id: charge.id, orgId: input.orgId, status: 'PAID' },
        })

        if (!alreadyPaid) {
          throw new ConflictException(
            'Cobrança alterada por outra operação. Recarregue antes de registrar o pagamento.',
          )
        }

        const latestPayment = await tx.payment.findFirst({
          where: { orgId: input.orgId, chargeId: charge.id },
          orderBy: { createdAt: 'desc' },
        })

        if (!latestPayment) {
          throw new BadRequestException({
            code: 'CHARGE_ALREADY_PAID',
            message: 'Cobrança já está paga.',
            details: { chargeId: charge.id },
          })
        }

        if (input.externalRef && latestPayment.externalRef !== input.externalRef) {
          throw new ConflictException('Cobrança já liquidada por outro pagamento. Conciliação necessária.')
        }
        // Com pagamentos parciais, um novo pagamento manual numa cobrança já quitada não é repetição:
        // é recusado (a repetição verdadeira volta pela chave de idempotência, antes da transação).
        if (!input.externalRef) {
          throw new BadRequestException({
            code: 'CHARGE_ALREADY_PAID',
            message: 'Cobrança já está paga.',
            details: { chargeId: charge.id },
          })
        }
        return { charge: alreadyPaid, payment: latestPayment, idempotent: true }
      }

      await input.commercialAdmission?.(tx)
      const payment = await tx.payment.create({
        data: {
          orgId: input.orgId,
          chargeId: charge.id,
          amountCents: input.amountCents,
          method: input.method,
          paidAt,
          notes,
          ...(input.externalRef ? { externalRef: input.externalRef } : {}),
        },
      })

      const timelineEvent = await this.timeline.logInTransaction(
        {
          orgId: input.orgId,
          action: 'PAYMENT_RECEIVED',
          description: `Pagamento recebido para cobrança ${charge.id}`,
          customerId: charge.customerId,
          serviceOrderId: charge.serviceOrderId,
          chargeId: charge.id,
          metadata: {
            actorUserId: input.actorUserId ?? null,
            customerId: charge.customerId,
            serviceOrderId: charge.serviceOrderId,
            chargeId: charge.id,
            paymentId: payment.id,
            amountCents: input.amountCents,
            currency: charge.currency,
            method: input.method,
            paidAt: paidAt.toISOString(),
            notes,
            // Rastreabilidade do parcial: se este pagamento quitou a cobrança.
            settlesCharge: settles,
          },
        },
        tx,
      )

      await this.outbox.enqueue(tx, {
        orgId: input.orgId,
        eventType: 'PAYMENT_RECEIVED',
        aggregateType: 'Payment',
        aggregateId: payment.id,
        actorId: input.actorUserId,
        idempotencyKey: `payment-received:${idempotencyKey}`,
        occurredAt: paidAt,
        payload: {
          timelineEventId: timelineEvent.id,
          paymentId: payment.id,
          chargeId: charge.id,
          customerId: charge.customerId,
        },
      })

      if (salesOrderId) {
        await closePaymentLinks(tx, this.outbox, input.orgId, charge.id, input.actorUserId ?? null)
        await closeLinksIfSuspended(tx, this.outbox, input.orgId, await readOrderMoney(tx, input.orgId, salesOrderId), input.actorUserId ?? null)
      }

          return { charge, payment, idempotent: false }
      },
      )

      if (payment == null) {
        throw new BadRequestException('Pagamento não registrado')
      }

      if (idempotent) {
        const replayed = {
          ok: true,
          paymentId: payment.id,
          idempotent: true,
          operation: this.buildOperationStatus({
            status: 'duplicate',
            reason: 'payment_already_processed',
            idempotencyKey,
          }),
        }
        await this.idempotency.complete(idemRecordId, replayed)
        return replayed
      }

    let whatsappFallbackUsed = false
    // Cobrança já cancelada: o recibo diria "saldo em aberto" de uma cobrança que não existe mais. A empresa trata a devolução.
    if (charge.status !== 'CANCELED') await this.sendPaymentConfirmationWhatsApp(charge.id, payment.id).catch((err) => {
      whatsappFallbackUsed = true
      this.metrics.increment('integrationTemporaryFailures')
      this.logCritical({
        level: 'warn',
        action: 'WHATSAPP_SEND_PAYMENT_CONFIRMATION',
        entityId: charge.id,
        message: 'Falha de integração no envio do recibo. Fluxo principal seguirá',
        extra: { error: err?.message ?? String(err) },
      })
    })

    this.logCritical({
      level: whatsappFallbackUsed ? 'warn' : 'log',
      action: 'PAY_CHARGE_RESULT',
      entityId: charge.id,
      message: whatsappFallbackUsed
        ? 'Pagamento registrado com fallback de notificação WhatsApp'
        : 'Pagamento registrado com sucesso',
      extra: { paymentId: payment.id, orgId: input.orgId },
    })

    void this.analytics.track({
      orgId: input.orgId,
      userId: input.actorUserId ?? undefined,
      event:
        (UsageMetricEvent as any)?.CHARGE_PAID ??
        (UsageMetricEvent as any)?.LOGIN,
      metadata: {
        source: 'finance_pay_charge',
        chargeId: charge.id,
        paymentId: payment.id,
        customerId: charge.customerId,
      },
    })

      const result = {
        ok: true,
        paymentId: payment.id,
        idempotent: false,
        operation: this.buildOperationStatus({
          status: 'executed',
          reason: whatsappFallbackUsed
            ? 'payment_recorded_with_retry_scheduled'
            : 'payment_recorded',
          idempotencyKey,
        }),
        degraded: whatsappFallbackUsed
          ? {
              channel: 'whatsapp',
              reason: 'whatsapp_send_failed',
              fallback: 'message_queued',
              status: 'retry_scheduled' as OperationalExecutionStatus,
            }
          : null,
      }
      await this.idempotency.complete(idemRecordId, result)
      return result
    } catch (error: any) {
      await this.idempotency.fail(idemRecordId, error?.code)
      if (isQuoteTermsError(error)) throw new BadRequestException(quoteTermsMessage)
      if (isReturnBillingBlock(error)) throw new ReturnBillingBlockedException()
      throw error
    }
  }

  // =========================
  // SERVICE ORDER LINK
  // =========================
  async ensureChargeForServiceOrderDone(input: {
    orgId: string
    serviceOrderId: string
    customerId: string
    amountCents: number
    dueDate?: Date | null
    actorUserId?: string | null
  }) {
    if (!input.serviceOrderId) {
      throw new BadRequestException('serviceOrderId é obrigatório para vincular cobrança')
    }

    this.assertAmountCents(input.amountCents)

    const idemKey = [
      'service-order-charge-link',
      input.orgId,
      input.serviceOrderId,
      String(input.amountCents),
      input.dueDate?.toISOString() ?? '-',
    ].join(':')

    const idem = await this.idempotency.begin({
      orgId: input.orgId,
      scope: 'finance.ensure_charge_for_service_order_done',
      idempotencyKey: idemKey,
      payload: {
        serviceOrderId: input.serviceOrderId,
        customerId: input.customerId,
        amountCents: input.amountCents,
        dueDate: input.dueDate?.toISOString() ?? null,
      },
    })
    if (idem.mode === 'replay') {
      return idem.response as any
    }

    try {
      const serviceOrder = await this.assertServiceOrderEligibleForCharge({
      orgId: input.orgId,
      serviceOrderId: input.serviceOrderId,
      customerId: input.customerId,
    })

    const quoteTerms = await quoteChargeTerms(this.prisma,input.orgId,input.serviceOrderId,input.amountCents)

    const existing = await this.prisma.charge.findFirst({
      where: {
        orgId: input.orgId,
        serviceOrderId: input.serviceOrderId,
      },
    })

      if (existing) {
        const result = { created: false, chargeId: existing.id }
        await this.idempotency.complete(idem.recordId, result)
        return result
      }

      const created = await this.prisma.charge.create({
        data: {
          orgId: input.orgId,
          serviceOrderId: input.serviceOrderId,
          customerId: input.customerId,
          amountCents: input.amountCents,
          status: 'PENDING',
          dueDate: input.dueDate ?? new Date(),
          ...(quoteTerms ? {currency:quoteTerms.currency} : {}),
        },
      })
      const timelineMetadata = {
        actorUserId: input.actorUserId ?? null,
        serviceOrderId: created.serviceOrderId,
        chargeId: created.id,
        customerId: created.customerId,
        amountCents: created.amountCents,
        currency: created.currency,
      }

      await this.safeTimelineLog({
        orgId: input.orgId,
        action: 'CHARGE_CREATED',
        description: `Cobrança ${created.id} gerada para O.S. ${input.serviceOrderId}`,
        customerId: created.customerId,
        serviceOrderId: created.serviceOrderId,
        chargeId: created.id,
        metadata: timelineMetadata,
      })

      await this.safeTimelineLog({
        orgId: input.orgId,
        action: 'SERVICE_ORDER_CHARGE_CREATED',
        description: `Cobrança ${created.id} gerada para O.S. ${input.serviceOrderId}`,
        customerId: created.customerId,
        serviceOrderId: created.serviceOrderId,
        chargeId: created.id,
        metadata: timelineMetadata,
      })

      const result = { created: true, chargeId: created.id }
      await this.idempotency.complete(idem.recordId, result)
      return result
    } catch (error: any) {
      await this.idempotency.fail(idem.recordId, error?.code)
      if (isQuoteTermsError(error)) throw new BadRequestException(quoteTermsMessage)
      if (isReturnBillingBlock(error)) throw new ReturnBillingBlockedException()
      throw error
    }
  }

  // =========================
  // CRON SUPPORT
  // =========================
  async getAllOrgIds() {
    const orgs = await this.prisma.organization.findMany({
      select: { id: true },
    })
    return orgs.map((o) => o.id)
  }

  async automateOverdueLifecycle(orgId: string) {
    const organization = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } })
    if (!organization) throw new NotFoundException('Organização não encontrada')
    const now = new Date(Date.now())
    let todayStart: Date, tomorrowStart: Date
    try {
      const bounds = zonedDayBounds(now, organization.timezone)
      todayStart = bounds.start
      tomorrowStart = bounds.end
    } catch {
      throw new BadRequestException('Fuso horário da organização inválido. Revise as configurações.')
    }

    const dueToday = await this.prisma.charge.findMany({
      where: {
        orgId,
        status: 'PENDING',
        dueDate: { gte: todayStart, lt: tomorrowStart },
      },
    })

    for (const charge of dueToday) {
      await this.sendPaymentReminderWhatsApp(charge.id).catch((err) =>
        this.logger.error(`Erro ao enviar lembrete WhatsApp: ${err.message}`),
      )
    }

    const candidates = await this.prisma.charge.findMany({
      where: { orgId, status: 'PENDING', dueDate: { lt: todayStart } },
    })
    let updated = 0
    for (const candidate of candidates) {
      const input = {
        orgId, action: 'CHARGE_OVERDUE',
        description: `Cobrança ${candidate.id} vencida`,
        customerId: candidate.customerId, serviceOrderId: candidate.serviceOrderId, chargeId: candidate.id,
        metadata: {
          chargeId: candidate.id, customerId: candidate.customerId, serviceOrderId: candidate.serviceOrderId,
          amountCents: candidate.amountCents, dueDate: candidate.dueDate.toISOString(),
          previousStatus: 'PENDING', nextStatus: 'OVERDUE', timezone: organization.timezone, evaluatedAt: now.toISOString(),
        },
      }
      const event = await this.prisma.$transaction(async tx => {
        const changed = await tx.charge.updateMany({
          where: { id: candidate.id, orgId, status: 'PENDING', updatedAt: candidate.updatedAt, dueDate: { lt: todayStart } },
          data: { status: 'OVERDUE' },
        })
        if (changed.count !== 1) return null
        return this.timeline.logInTransaction(input, tx)
      })
      if (event) {
        updated++
        await this.timeline.dispatchPersistedEventWebhook(input, event.id)
      }
    }

    // Reminder policy is separate from evidence of a state transition.
    const overdue = await this.prisma.charge.findMany({ where: { orgId, status: 'OVERDUE' } })
    for (const charge of overdue) {
      await this.sendPaymentReminderWhatsApp(charge.id).catch((err) =>
        this.logger.error(`Erro overdue WhatsApp: ${err.message}`),
      )
    }

    return { ok: true, updated }
  }

  // =========================
  // STATS & REPORTS
  // =========================
  async exportChargesCsv(orgId: string, customerId?: string, actorUserId?: string, actorPersonId?: string) {
    if (customerId && !await this.prisma.customer.findFirst({ where: { id: customerId, orgId }, select: { id: true } })) throw new NotFoundException('Cliente não encontrado')
    const charges = await this.prisma.charge.findMany({
      where: { orgId, customer: { orgId }, ...(customerId ? { customerId } : {}) },
      include: { customer: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    })

    let csv = 'ID,Cliente,Valor,Moeda,Vencimento,Status,Criado Em\n'
    for (const c of charges) {
      csv += csvRow([c.id, c.customer?.name ?? '', c.amountCents / 100, c.currency ?? '', c.dueDate.toISOString(), c.status, c.createdAt.toISOString()]) + '\n'
    }
    if (actorUserId) await this.audit.log({
      orgId, actorUserId, actorPersonId, personId: actorPersonId, action: 'CHARGES_EXPORTED',
      entityType: customerId ? 'CUSTOMER' : 'ORGANIZATION', entityId: customerId ?? orgId,
      context: 'Exportação de cobranças gerada',
      metadata: { scope: customerId ? 'customer' : 'organization', format: 'csv', recordCount: charges.length },
    })
    return csv
  }

  async getChargeStats(orgId: string) {
    // §30 (R2): amounts in the organization's currency only; `currencies` still lists every persisted currency.
    // F2 · Lote 7.1: com pagamentos parciais, "a receber" e "vencido" são o SALDO (valor − pagamentos),
    // como em openBalances e na carteira; "recebido" é a soma dos pagamentos menos estornos, inclusive
    // de cobranças ainda abertas. Antes dos parciais, as duas leituras davam o mesmo número.
    const currency = await organizationCurrency(this.prisma, orgId)
    const [rows, received, denominations] = await Promise.all([
      this.prisma.$queryRaw<Array<{ status: string; count: bigint; balance: bigint }>>`
        WITH balances AS (
          SELECT c.status::text AS status,
            GREATEST(c."amountCents" - COALESCE(SUM(p."amountCents"), 0), 0)::bigint AS balance
          FROM "Charge" c LEFT JOIN "Payment" p ON p."chargeId" = c.id AND p."orgId" = c."orgId"
          WHERE c."orgId" = ${orgId} AND c.status IN ('PENDING', 'OVERDUE') AND upper(c.currency) = upper(${currency})
          GROUP BY c.id
        )
        SELECT status, COUNT(*)::bigint AS count, COALESCE(SUM(balance), 0)::bigint AS balance FROM balances GROUP BY status
      `,
      this.prisma.$queryRaw<Array<{ amount: bigint; charges: bigint; paidCharges: bigint }>>`
        SELECT COALESCE(SUM(p."amountCents"), 0)::bigint AS amount,
          COUNT(DISTINCT p."chargeId")::bigint AS charges,
          COUNT(DISTINCT p."chargeId") FILTER (WHERE c.status = 'PAID')::bigint AS "paidCharges"
        FROM "Payment" p JOIN "Charge" c ON c.id = p."chargeId" AND c."orgId" = p."orgId"
        WHERE p."orgId" = ${orgId} AND upper(c.currency) = upper(${currency})
      `,
      this.prisma.charge.findMany({ where: { orgId }, select: { currency: true }, distinct: ['currency'] }),
    ])
    const byStatus = (status: string) => rows.find(row => row.status === status)
    const pendingCount = Number(byStatus('PENDING')?.count ?? 0)
    const overdueCount = Number(byStatus('OVERDUE')?.count ?? 0)
    const receivedRow = received[0]
    return {
      currencies: denominations.map(item => item.currency),
      evaluatedAt: new Date(),
      operationalState: overdueCount >= 5 ? 'CRITICAL' : overdueCount > 0 ? 'RISK' : pendingCount > 0 ? 'ATTENTION' : 'NORMAL',
      pending: {
        count: pendingCount,
        amountCents: Number(byStatus('PENDING')?.balance ?? 0),
      },
      overdue: {
        count: overdueCount,
        amountCents: Number(byStatus('OVERDUE')?.balance ?? 0),
      },
      paid: {
        // Quantidade de cobranças com algum pagamento; quitadas à parte (partialCount = recebidas em parte).
        count: Number(receivedRow?.charges ?? 0),
        amountCents: Number(receivedRow?.amount ?? 0) - await refundedAmount(this.prisma, { orgId, currency }),
        settledCount: Number(receivedRow?.paidCharges ?? 0),
      },
    }
  }

  async getRevenueByMonth(orgId: string) {
    // §29: months follow the organization's timezone. §30: amounts from the financial authority (documents or ledger,
    // read in parallel) and only in the organization's currency (R2).
    const org = await this.prisma.organization?.findUnique?.({ where: { id: orgId }, select: { timezone: true } })
    const timeZone = safeTimeZone(org?.timezone)
    const authority = await receiptsAuthorityByMonth(this.prisma, orgId, timeZone)
    return [...authority.months.keys()].sort().map(month => {
      const m = authority.months.get(month)!
      const row = {
        month, amountCents: m.byOrigin.CHARGES.receivedCents, refundedAmountCents: m.byOrigin.CHARGES.refundedCents, netAmountCents: m.byOrigin.CHARGES.netCents,
        posAmountCents: m.byOrigin.POS.receivedCents, posRefundedAmountCents: m.byOrigin.POS.refundedCents, posNetAmountCents: m.byOrigin.POS.netCents,
        totalNetAmountCents: m.netCents,
      }
      return authority.source === 'LEDGER' ? { ...row, kpiSource: 'LEDGER' as const } : row
    })
  }

  async createAutomationCharge(_data: Record<string, string | number | boolean | null>) {
    throw new ServiceUnavailableException('Criação automática de cobranças indisponível neste ambiente.')
  }

  async sendPaymentReminder(data: Record<string, string | number | boolean | null>) {
    const orgId = typeof data?.orgId === 'string' ? data.orgId.trim() : ''
    const chargeId = typeof data?.chargeId === 'string' ? data.chargeId.trim() : ''
    if (!orgId || !chargeId) throw new BadRequestException('Lembrete financeiro exige orgId e chargeId válidos.')
    const result = await this.sendPaymentReminderWhatsApp(chargeId, orgId)
    if (result.status === 'skipped' && result.reason === 'charge_missing') {
      throw new NotFoundException('Cobrança não encontrada nesta organização.')
    }
    return result
  }

  // =========================
  // WHATSAPP INTEGRATION
  // =========================
  private formatCurrency(cents: number, currency = 'BRL') {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency,
    }).format(cents / 100)
  }

  private formatDate(date: Date, timeZone: string) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone }).format(date)
  }

  private async chargeSuspended(charge: { id: string; orgId: string; salesOrderId: string | null }) {
    if (!charge.salesOrderId) return false
    const active = (await readOrderMoney(this.prisma, charge.orgId, charge.salesOrderId))?.charge
    return active?.id === charge.id && active.suspended
  }

  async sendChargeWhatsApp(chargeId: string) {
    const charge = await this.prisma.charge.findUnique({
      where: { id: chargeId },
      include: { customer: true, org: { select: { timezone: true } } },
    })

    if (!charge || !charge.customer?.phone) return
    if (await this.chargeSuspended(charge)) return { status: 'skipped' as const, reason: 'charge_suspended' as const }

    const amount = this.formatCurrency(charge.amountCents, charge.currency)
    const dueDate = this.formatDate(charge.dueDate, charge.org.timezone)
    const text = `Olá, ${charge.customer.name}! Segue a sua cobrança no valor de ${amount}, com vencimento em ${dueDate}.`

    // Lote L: o resultado volta ao chamador (o executor distingue o envio pulado pela porta comercial).
    return this.whatsapp.enqueueMessage({
      orgId: charge.orgId,
      customerId: charge.customerId,
      toPhone: charge.customer.phone,
      entityType: WhatsAppEntityType.CHARGE,
      entityId: charge.id,
      messageType: WhatsAppMessageType.PAYMENT_LINK,
      messageKey: buildDeterministicMessageKey({
        entityType: WhatsAppEntityType.CHARGE,
        entityId: charge.id,
        messageType: WhatsAppMessageType.PAYMENT_LINK,
      }),
      renderedText: text,
    })
  }

  /**
   * F2 · Lote 8: um recibo por pagamento. Pagamento parcial informa o valor recebido e o saldo; o que zera o saldo
   * informa a quitação. Sem `paymentId` (chamadas antigas), mantém a chave única por cobrança.
   */
  async sendPaymentConfirmationWhatsApp(chargeId: string, paymentId?: string) {
    const charge = await this.prisma.charge.findUnique({
      where: { id: chargeId },
      include: { customer: true },
    })

    if (!charge || !charge.customer?.phone) return

    const amount = this.formatCurrency(charge.amountCents, charge.currency)
    let text = `Olá, ${charge.customer.name}! Registramos um pagamento referente à cobrança de ${amount}. Consulte os detalhes do recebimento com a empresa.`
    if (paymentId) {
      const [payment, paid] = await Promise.all([
        this.prisma.payment.findFirst({ where: { id: paymentId, orgId: charge.orgId, chargeId: charge.id }, select: { amountCents: true } }),
        this.prisma.payment.aggregate({ where: { orgId: charge.orgId, chargeId: charge.id }, _sum: { amountCents: true } }),
      ])
      if (payment) {
        const received = this.formatCurrency(payment.amountCents, charge.currency)
        const balance = Math.max(0, charge.amountCents - (paid._sum.amountCents ?? 0))
        text = balance === 0
          ? `Olá, ${charge.customer.name}! Recebemos ${received}. A cobrança de ${amount} está quitada. Obrigado!`
          : `Olá, ${charge.customer.name}! Recebemos ${received} referente à cobrança de ${amount}. Saldo em aberto: ${this.formatCurrency(balance, charge.currency)}.`
      }
    }

    await this.whatsapp.enqueueMessage({
      orgId: charge.orgId,
      customerId: charge.customerId,
      toPhone: charge.customer.phone,
      entityType: WhatsAppEntityType.CHARGE,
      entityId: charge.id,
      messageType: WhatsAppMessageType.RECEIPT,
      messageKey: paymentId
        ? `${buildDeterministicMessageKey({ entityType: WhatsAppEntityType.CHARGE, entityId: charge.id, messageType: WhatsAppMessageType.RECEIPT })}:payment:${paymentId}`
        : buildDeterministicMessageKey({
            entityType: WhatsAppEntityType.CHARGE,
            entityId: charge.id,
            messageType: WhatsAppMessageType.RECEIPT,
          }),
      renderedText: text,
    })
  }

  async sendPaymentReminderWhatsApp(chargeId: string, orgId?: string) {
    const charge = orgId
      ? await this.prisma.charge.findFirst({ where: { id: chargeId, orgId }, include: { customer: true, org: { select: { timezone: true } } } })
      : await this.prisma.charge.findUnique({ where: { id: chargeId }, include: { customer: true, org: { select: { timezone: true } } } })
    if (!charge) return { status: 'skipped' as const, reason: 'charge_missing' }
    if (!['PENDING', 'OVERDUE'].includes(charge.status)) return { status: 'skipped' as const, reason: 'charge_closed' }
    if (!charge.customer?.phone) return { status: 'skipped' as const, reason: 'missing_phone' }
    if (await this.chargeSuspended(charge)) return { status: 'skipped' as const, reason: 'charge_suspended' as const }

    const amount = this.formatCurrency(charge.amountCents, charge.currency)
    const dueDate = this.formatDate(charge.dueDate, charge.org.timezone)
    // F2 · Lote 13 (revisão Codex): com pagamento parcial, o lembrete separa o valor original, o já recebido e o
    // saldo, para o cliente não pagar de novo a parte recebida.
    const paidCents = (await this.prisma.payment.aggregate({ where: { orgId: charge.orgId, chargeId: charge.id }, _sum: { amountCents: true } }))._sum.amountCents ?? 0
    const text = paidCents > 0
      ? `Olá, ${charge.customer.name}! Lembramos que sua cobrança de ${amount} vence em ${dueDate}. Já recebemos ${this.formatCurrency(paidCents, charge.currency)}; saldo em aberto: ${this.formatCurrency(Math.max(0, charge.amountCents - paidCents), charge.currency)}.`
      : `Olá, ${charge.customer.name}! Lembramos que sua cobrança de ${amount} vence em ${dueDate}.`

    const result = await this.whatsapp.enqueueMessage({
      orgId: charge.orgId,
      customerId: charge.customerId,
      toPhone: charge.customer.phone,
      entityType: WhatsAppEntityType.CHARGE,
      entityId: charge.id,
      messageType: WhatsAppMessageType.PAYMENT_REMINDER,
      messageKey: buildDeterministicMessageKey({
        entityType: WhatsAppEntityType.CHARGE,
        entityId: charge.id,
        messageType: WhatsAppMessageType.PAYMENT_REMINDER,
      }),
      renderedText: text,
    })
    // Lote K (I-2): sem o módulo WhatsApp (`enforce`), o lembrete é pulado; não é falha transitória.
    if (result && 'commercialSkipped' in result && result.commercialSkipped) return { status: 'skipped' as const, reason: 'commercial_module' as const }
    if (!result?.message?.id) throw new ServiceUnavailableException('Não foi possível confirmar o enfileiramento do lembrete.')
    return { status: result.created ? 'queued' as const : 'duplicate' as const, messageId: result.message.id }
  }

  async remindChargeInOrg(orgId: string, chargeId: string) {
    const charge = await this.prisma.charge.findFirst({
      where: { id: chargeId, orgId },
      select: { id: true, orgId: true, status: true, salesOrderId: true },
    })
    if (!charge) throw new NotFoundException('Charge não encontrada')
    if (charge.status !== 'PENDING' && charge.status !== 'OVERDUE') {
      throw new BadRequestException({
        code: 'CHARGE_STATE_INVALID_FOR_REMINDER',
        message: 'Somente cobranças pendentes ou vencidas podem receber lembretes.',
        details: { chargeId: charge.id, status: charge.status },
      })
    }
    if (await this.chargeSuspended(charge)) throw new BadRequestException({ ...SUSPENDED_CHARGE, details: { chargeId: charge.id } })
    await this.sendPaymentReminderWhatsApp(charge.id)
  }
}
