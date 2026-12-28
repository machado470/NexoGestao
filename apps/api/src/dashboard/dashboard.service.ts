import { BILLABLE_TREATMENTS } from '../common/billing-treatment'
import { monthIn, safeTimeZone, weekStartsIn, dayBoundsIn } from '../common/finance/receipt-ledger'
import { receiptsAuthority, receiptsAuthorityByMonth, organizationCurrency } from '../common/finance/receipts-authority'
import { Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { MemoryCacheService } from '../common/cache/memory-cache.service'
import { GovernanceReadService } from '../governance/governance-read.service'
import type { ExecutivePipelineContract, ExecutivePipelineStage } from './executive-pipeline.contract'

import { readDashboardHistory, type DashboardHistoryDays } from './dashboard-history'
import { readKpiComparison, readPerformance, type PerformanceDays } from './dashboard-comparisons'

const CACHE_TTL_METRICS = 300_000 // 5 minutos
const CACHE_TTL_CHARTS = 900_000 // 15 minutos

function calculatePercentageChange(current: number, previous: number) {
  if (previous === 0) return null

  return Number((((current - previous) / previous) * 100).toFixed(1))
}

function formatCents(cents: number, currency: string | null | undefined) {
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: currency || 'BRL' }).format(cents / 100)
  } catch {
    return 'Valor'
  }
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: MemoryCacheService,
    private readonly governanceRead: GovernanceReadService,
  ) {}

  /**
   * Returns facts and decisions separately. Entity records provide authoritative
   * volumes, but the domain currently has no policy that classifies the health
   * of an aggregate pipeline stage. Consequently every decision is explicitly
   * unavailable instead of being reconstructed from counts or entity statuses.
   */
  async getExecutivePipeline(orgId: string): Promise<ExecutivePipelineContract> {
    const [customers, appointments, serviceOrders, charges, payments] = await Promise.all([
      this.prisma.customer.aggregate({
        where: { orgId, active: true },
        _count: { _all: true },
        _max: { updatedAt: true },
      }),
      this.prisma.appointment.aggregate({
        where: { orgId },
        _count: { _all: true },
        _max: { updatedAt: true },
      }),
      this.prisma.serviceOrder.aggregate({
        where: { orgId },
        _count: { _all: true },
        _max: { updatedAt: true },
      }),
      this.prisma.charge.aggregate({
        where: { orgId },
        _count: { _all: true },
        _max: { updatedAt: true },
      }),
      this.prisma.payment.aggregate({
        where: { orgId },
        _count: { _all: true },
        _max: { paidAt: true },
      }),
    ])

    const unavailableReason =
      'Não existe política canônica para classificar o estado agregado desta etapa; o volume factual não determina normalidade, risco, bloqueio ou conclusão.'
    const stage = (
      input: Omit<ExecutivePipelineStage, 'state' | 'reason'>,
    ): ExecutivePipelineStage => ({ ...input, state: 'unavailable', reason: unavailableReason })
    const timestamp = (value: Date | null) => value?.toISOString() ?? null

    return {
      generatedAt: new Date().toISOString(),
      stages: [
        stage({ key: 'customers', label: 'Cliente', volume: customers._count._all, evidence: { source: 'CUSTOMER', description: 'Clientes ativos armazenados para o tenant autenticado.' }, referenceTimestamp: timestamp(customers._max.updatedAt), navigationTarget: '/customers' }),
        stage({ key: 'appointments', label: 'Agendamento', volume: appointments._count._all, evidence: { source: 'APPOINTMENT', description: 'Agendamentos armazenados para o tenant autenticado.' }, referenceTimestamp: timestamp(appointments._max.updatedAt), navigationTarget: '/appointments' }),
        stage({ key: 'service-orders', label: 'O.S.', volume: serviceOrders._count._all, evidence: { source: 'SERVICE_ORDER', description: 'Ordens de serviço armazenadas para o tenant autenticado.' }, referenceTimestamp: timestamp(serviceOrders._max.updatedAt), navigationTarget: '/service-orders' }),
        stage({ key: 'charges', label: 'Cobrança', volume: charges._count._all, evidence: { source: 'CHARGE', description: 'Cobranças armazenadas para o tenant autenticado.' }, referenceTimestamp: timestamp(charges._max.updatedAt), navigationTarget: '/finances?view=charges' }),
        stage({ key: 'payments', label: 'Pagamento', volume: payments._count._all, evidence: { source: 'PAYMENT', description: 'Pagamentos armazenados para o tenant autenticado.' }, referenceTimestamp: timestamp(payments._max.paidAt), navigationTarget: '/finances?view=paid' }),
      ],
    }
  }

  private async cachedFinancialRead<T>(orgId: string, key: string, load: () => Promise<T>, ttl: number): Promise<T> {
    // Refund rows are append-only. A shared DB revision invalidates financial
    // snapshots in every API replica without retaining a cache key per refund.
    // §29: receipts of every origin (charges, refunds, POS) invalidate the snapshot through the ledger entry count.
    // §30: switching the KPI authority (LEGACY ↔ LEDGER) also invalidates the snapshot.
    const [rows, reversed, receipts, setting] = await Promise.all([
      this.prisma.paymentRefund.count({ where: { orgId } }),
      this.prisma.paymentRefund.count({ where: { orgId, reversedAt: { not: null } } }),
      this.prisma.financialReceiptEntry?.count?.({ where: { orgId } }) ?? Promise.resolve(0),
      this.prisma.financialLedgerSetting?.findUnique?.({ where: { orgId }, select: { kpiSource: true, switchedAt: true } }) ?? Promise.resolve(null),
    ])
    const revision = `${rows}:${reversed}:${receipts}:${setting?.kpiSource ?? 'LEGACY'}:${setting?.switchedAt?.toISOString?.() ?? '-'}`
    const cached = this.cache.get<{ revision: string; value: T }>(key)
    if (cached && cached.revision !== revision) this.cache.delete(key)
    const snapshot = await this.cache.getOrSet(key, async () => ({ revision, value: await load() }), ttl)
    return snapshot.value
  }

  /** Mesmo recorte de fetchMetrics, sem razão, cobranças, governança ou dados pessoais. */
  async operationalCounts(orgId: string) {
    const [counts] = await this.prisma.$queryRaw<Array<{
      totalCustomers: number; openServiceOrders: number; overdueServiceOrders: number
      inProgressOrders: number; completedOrders: number
    }>>`
      SELECT (SELECT count(*)::int FROM "Customer" WHERE "orgId" = ${orgId} AND active) AS "totalCustomers",
        count(*) FILTER (WHERE status IN ('OPEN','ASSIGNED'))::int AS "openServiceOrders",
        count(*) FILTER (WHERE status IN ('OPEN','ASSIGNED','IN_PROGRESS')
          AND "dueDate" < ${new Date()})::int AS "overdueServiceOrders",
        count(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS "inProgressOrders",
        count(*) FILTER (WHERE status = 'DONE')::int AS "completedOrders"
      FROM "ServiceOrder" WHERE "orgId" = ${orgId}
    `
    return counts
  }

  async getMetrics(orgId: string) {
    return this.cachedFinancialRead(orgId, `dashboard:metrics:${orgId}`, () => this.fetchMetrics(orgId), CACHE_TTL_METRICS)
  }

  private async fetchMetrics(orgId: string) {
    const now = new Date()
    // §30 (R1): week boundaries in the organization's timezone (they followed the server's timezone).
    const org = await this.prisma.organization?.findUnique?.({ where: { id: orgId }, select: { timezone: true } })
    const weeks = weekStartsIn(now, safeTimeZone(org?.timezone))
    const startOfWeek = weeks.current
    const startOfPreviousWeek = weeks.previous
    const endOfPreviousComparablePeriod = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
    const currentPeriod = { gte: startOfWeek, lte: now }
    const previousPeriod = {
      gte: startOfPreviousWeek,
      lte: endOfPreviousComparablePeriod,
    }
    // §30 (R2): charge amounts are only added within the organization's currency (no conversion exists).
    const currency = await organizationCurrency(this.prisma, orgId)
    const inCurrency = { currency: { equals: currency, mode: 'insensitive' as const } }

    // Executa as consultas em lotes menores para não sobrecarregar a conexão com o banco
    const batch1 = await Promise.all([
      this.prisma.customer.count({ where: { orgId, active: true } }),
      this.prisma.customer.count({ where: { orgId } }),
      this.prisma.serviceOrder.count({ where: { orgId } }),
      this.prisma.serviceOrder.count({
        where: { orgId, status: { in: ['OPEN', 'ASSIGNED'] } },
      }),
      this.prisma.serviceOrder.count({
        where: {
          orgId,
          status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] },
          dueDate: { lt: now },
        },
      }),
    ])

    const batch2 = await Promise.all([
      this.prisma.charge.aggregate({
        where: { orgId, status: { in: ['PENDING', 'OVERDUE'] }, ...inCurrency },
        _sum: { amountCents: true },
      }),
      this.prisma.serviceOrder.count({
        where: { orgId, status: 'IN_PROGRESS' },
      }),
      this.prisma.serviceOrder.count({
        where: { orgId, status: 'DONE' },
      }),
      this.prisma.correctiveAction.count({
        where: { person: { orgId }, status: 'OPEN' },
      }),
      this.prisma.charge.count({ where: { orgId } }),
    ])

    const batch3 = await Promise.all([
      this.prisma.charge.aggregate({
        where: { orgId, ...inCurrency },
        _sum: { amountCents: true },
      }),
      this.governanceRead.getAutoScore(orgId),
      this.prisma.whatsAppMessage.count({ where: { orgId, status: 'FAILED' } }),
      this.prisma.whatsAppConversation.count({ where: { orgId, status: 'WAITING_OPERATOR' } }),
      this.prisma.charge.count({ where: { orgId, status: 'OVERDUE' } }),
    ])

    const comparisonBatch = await Promise.all([
      this.prisma.payment.count({ where: { orgId, paidAt: currentPeriod } }),
      this.prisma.serviceOrder.count({
        where: { orgId, status: 'DONE', finishedAt: currentPeriod },
      }),
      this.prisma.serviceOrder.count({
        where: { orgId, status: 'DONE', finishedAt: previousPeriod },
      }),
      this.prisma.charge.count({
        where: {
          orgId,
          status: { in: ['PENDING', 'OVERDUE'] },
          dueDate: currentPeriod,
        },
      }),
      this.prisma.charge.count({
        where: {
          orgId,
          status: { in: ['PENDING', 'OVERDUE'] },
          dueDate: previousPeriod,
        },
      }),
      this.prisma.whatsAppMessage.count({
        where: { orgId, status: 'FAILED', failedAt: currentPeriod },
      }),
      this.prisma.whatsAppMessage.count({
        where: { orgId, status: 'FAILED', failedAt: previousPeriod },
      }),
    ])

    const [totalCustomers, createdCustomers, totalServiceOrders, openServiceOrders, overdueServiceOrders] = batch1
    const [pendingPaymentsAgg, inProgressOrders, completedOrders, riskTickets, chargesGenerated] = batch2
    const [totalRevenue, autoScore, failedMessagesCount, customersNoResponseCount, ignoredChargesCount] = batch3
    const [paymentsReceivedCount, currentCompletedOrders, previousCompletedOrders, currentOverdueCharges, previousOverdueCharges, currentFailedMessages, previousFailedMessages] = comparisonBatch

    // §30 (R5): money received comes from the organization's financial authority (documents or receipts ledger, the
    // KPI source chosen by an ADMIN after a clean reconciliation), read in parallel against the other source.
    const end = (lte: Date) => new Date(lte.getTime() + 1)
    const [week, previous, all] = await Promise.all([
      receiptsAuthority(this.prisma, orgId, { period: { gte: currentPeriod.gte, lt: end(currentPeriod.lte) } }),
      receiptsAuthority(this.prisma, orgId, { period: { gte: previousPeriod.gte, lt: end(previousPeriod.lte) } }),
      receiptsAuthority(this.prisma, orgId),
    ])
    const weeklyRefunds = week.refundedCents
    const weeklyReceived = week.receivedCents
    // Reutiliza valores já calculados para evitar redundância
    const delayedOrders = overdueServiceOrders
    const pendingRevenue = pendingPaymentsAgg

    return {
      totalCustomers,
      createdCustomers,
      totalServiceOrders,
      openServiceOrders,
      overdueServiceOrders,
      weeklyRevenueInCents: weeklyReceived,
      refundedWeeklyAmountInCents: weeklyRefunds,
      netWeeklyRevenueInCents: weeklyReceived - weeklyRefunds,
      posNetWeeklyRevenueInCents: week.byOrigin.POS.netCents,
      paymentsReceivedCount,
      comparison: {
        revenueReceivedPct: calculatePercentageChange(week.netCents, previous.netCents),
        completedServiceOrdersPct: calculatePercentageChange(
          currentCompletedOrders,
          previousCompletedOrders,
        ),
        overdueChargesPct: calculatePercentageChange(
          currentOverdueCharges,
          previousOverdueCharges,
        ),
        failedMessagesPct: calculatePercentageChange(
          currentFailedMessages,
          previousFailedMessages,
        ),
      },
      pendingPaymentsInCents: pendingPaymentsAgg._sum.amountCents ?? 0,
      inProgressOrders,
      completedOrders,
      completedServices: completedOrders,
      chargesGenerated,
      delayedOrders,
      riskTickets,
      // Charges issued (not receipts) plus POS received, in the organization's currency.
      totalRevenueInCents: (totalRevenue._sum.amountCents ?? 0) + all.byOrigin.POS.receivedCents,
      // Net received of every origin (was: amount of PAID charges, which ignored partial payments).
      paidRevenueInCents: all.netCents,
      posNetRevenueInCents: all.byOrigin.POS.netCents,
      pendingRevenueInCents: pendingRevenue._sum.amountCents ?? 0,
      governance: autoScore,
      financialAuthority: {
        source: all.source,
        currency: all.currency,
        reconciled: [week, previous, all].some((t) => t.reconciled === false) ? false : all.reconciled,
        otherCurrencies: all.otherCurrencies,
      },
      whatsappSignals: {
        failedMessages: failedMessagesCount,
        customersNoResponse: customersNoResponseCount,
        ignoredCharges: ignoredChargesCount,
      },
    }
  }

  async getAlerts(orgId: string) {
    return this.cache.getOrSet(
      `dashboard:alerts:${orgId}`,
      () => this.fetchAlerts(orgId),
      CACHE_TTL_METRICS,
    )
  }

  private async fetchAlerts(orgId: string) {
    const now = new Date()
    // §31: "today" is the organization's calendar day (it followed the server's timezone), [start, end).
    const org = await this.prisma.organization?.findUnique?.({ where: { id: orgId }, select: { timezone: true } })
    const today = dayBoundsIn(now, safeTimeZone(org?.timezone))
    const todayStart = today.start
    const todayEnd = new Date(today.end.getTime() - 1)
    const unconfirmedAppointmentWindowEnd = new Date(now.getTime() + 48 * 60 * 60 * 1000)

    // Os mesmos filtros servem à amostra (take) e ao total: a contagem exibida nunca é o tamanho da amostra.
    const overdueOrdersWhere = {
      orgId,
      status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] },
      dueDate: { lt: now },
    } satisfies Prisma.ServiceOrderWhereInput
    const overdueChargesWhere = {
      orgId,
      status: { in: ['PENDING', 'OVERDUE'] },
      dueDate: { lt: now },
    } satisfies Prisma.ChargeWhereInput
    const todayAppointmentsWhere = {
      orgId,
      startsAt: { gte: todayStart, lte: todayEnd },
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
    } satisfies Prisma.AppointmentWhereInput
    const customersWithPendingWhere = {
      orgId,
      active: true,
      charges: { some: { status: { in: ['PENDING', 'OVERDUE'] } } },
    } satisfies Prisma.CustomerWhereInput
    const doneOrdersWithoutChargeWhere = {
      orgId,
      status: 'DONE',
      billingTreatment: { in: [...BILLABLE_TREATMENTS] },
      charges: { none: { orgId } },
    } satisfies Prisma.ServiceOrderWhereInput
    const failedMessagesWhere = { orgId, status: 'FAILED' } satisfies Prisma.WhatsAppMessageWhereInput
    const awaitingResponseWhere = { orgId, status: 'WAITING_OPERATOR' } satisfies Prisma.WhatsAppConversationWhereInput
    const unconfirmedAppointmentsWhere = {
      orgId,
      status: 'SCHEDULED',
      startsAt: { gte: now, lte: unconfirmedAppointmentWindowEnd },
    } satisfies Prisma.AppointmentWhereInput

    const [
      overdueOrders,
      overdueCharges,
      todayAppointments,
      customersWithPending,
      doneOrdersWithoutCharge,
      failedMessages,
      awaitingResponseConversations,
      unconfirmedAppointments,
      overdueOrdersTotal,
      overdueChargesTotal,
      todayAppointmentsTotal,
      customersWithPendingTotal,
      doneOrdersWithoutChargeTotal,
      failedMessagesTotal,
      awaitingResponseTotal,
      unconfirmedAppointmentsTotal,
    ] = await Promise.all([
      this.prisma.serviceOrder.findMany({
        where: overdueOrdersWhere,
        select: {
          id: true,
          title: true,
          dueDate: true,
          status: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: { dueDate: 'asc' },
        take: 10,
      }),
      this.prisma.charge.findMany({
        where: overdueChargesWhere,
        select: {
          id: true,
          amountCents: true,
          currency: true,
          dueDate: true,
          status: true,
          customer: { select: { id: true, name: true } },
          serviceOrderId: true,
          // F2 · Lote 13 (revisão Codex): com pagamento parcial, o vencido é o saldo (como no Financeiro).
          payments: { select: { amountCents: true } },
        },
        orderBy: { dueDate: 'asc' },
        take: 10,
      }).then(rows => rows.map(({ payments, ...charge }) => ({
        ...charge,
        amountCents: Math.max(0, charge.amountCents - (payments ?? []).reduce((sum, p) => sum + p.amountCents, 0)),
      }))),
      this.prisma.appointment.findMany({
        where: todayAppointmentsWhere,
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          notes: true,
          status: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: { startsAt: 'asc' },
        take: 10,
      }),
      this.prisma.customer.findMany({
        where: customersWithPendingWhere,
        select: {
          id: true,
          name: true,
          phone: true,
          charges: {
            where: { status: { in: ['PENDING', 'OVERDUE'] } },
            select: { amountCents: true, dueDate: true, status: true },
          },
        },
        take: 10,
      }),
      this.prisma.serviceOrder.findMany({
        where: doneOrdersWithoutChargeWhere,
        select: {
          id: true,
          title: true,
          amountCents: true,
          scheduledFor: true,
          finishedAt: true,
          createdAt: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: [{ finishedAt: 'desc' }, { createdAt: 'desc' }],
        take: 10,
      }),
      this.prisma.whatsAppMessage.findMany({
        where: failedMessagesWhere,
        select: {
          id: true,
          errorMessage: true,
          failedAt: true,
          createdAt: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: [{ failedAt: 'desc' }, { createdAt: 'desc' }],
        take: 2,
      }),
      this.prisma.whatsAppConversation.findMany({
        where: awaitingResponseWhere,
        select: {
          id: true,
          title: true,
          phone: true,
          waitingSince: true,
          lastInboundAt: true,
          lastMessageAt: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: [
          { waitingSince: 'asc' },
          { lastInboundAt: 'asc' },
          { lastMessageAt: 'asc' },
        ],
        take: 6,
      }),
      this.prisma.appointment.findMany({
        where: unconfirmedAppointmentsWhere,
        select: {
          id: true,
          startsAt: true,
          notes: true,
          customer: { select: { id: true, name: true } },
        },
        orderBy: { startsAt: 'asc' },
        take: 6,
      }),
      this.prisma.serviceOrder.count({ where: overdueOrdersWhere }),
      Promise.all([
        this.prisma.charge.aggregate({ where: overdueChargesWhere, _count: { _all: true }, _sum: { amountCents: true } }),
        this.prisma.payment.aggregate({ where: { orgId, charge: overdueChargesWhere }, _sum: { amountCents: true } }),
      ]).then(([charges, paid]) => ({
        _count: charges._count,
        // Saldo: valor das cobranças vencidas menos o já recebido delas (pagamento nunca passa do saldo).
        _sum: { amountCents: Math.max(0, (charges._sum.amountCents ?? 0) - (paid._sum.amountCents ?? 0)) },
      })),
      this.prisma.appointment.count({ where: todayAppointmentsWhere }),
      this.prisma.customer.count({ where: customersWithPendingWhere }),
      this.prisma.serviceOrder.aggregate({ where: doneOrdersWithoutChargeWhere, _count: { _all: true }, _sum: { amountCents: true } }),
      this.prisma.whatsAppMessage.count({ where: failedMessagesWhere }),
      this.prisma.whatsAppConversation.count({ where: awaitingResponseWhere }),
      this.prisma.appointment.count({ where: unconfirmedAppointmentsWhere }),
    ])

    const operationalQueue = [
      ...overdueOrders.slice(0, 2).map((order) => ({
        id: order.id,
        type: 'OVERDUE_SERVICE_ORDER',
        title: order.title,
        context: 'Prazo operacional vencido',
        serviceOrderId: order.id,
      })),
      ...overdueCharges.slice(0, 2).map((charge) => ({
        id: charge.id,
        type: 'OVERDUE_CHARGE',
        title: charge.customer.name,
        context: `${formatCents(charge.amountCents, charge.currency)} em cobrança vencida`,
        chargeId: charge.id,
        amountCents: charge.amountCents,
      })),
      ...failedMessages.slice(0, 2).map((message) => ({
        id: message.id,
        type: 'FAILED_MESSAGE',
        title: message.customer?.name ?? 'Mensagem WhatsApp',
        context: message.errorMessage ?? 'Falha retornada pelo backend',
        messageId: message.id,
      })),
      ...awaitingResponseConversations.slice(0, 2).map((conversation) => ({
        id: conversation.id,
        type: 'CUSTOMER_AWAITING_RESPONSE',
        title:
          conversation.customer?.name ||
          conversation.title?.trim() ||
          conversation.phone,
        context: 'Conversa aguardando resposta da operação',
        customerId: conversation.customer?.id,
        conversationId: conversation.id,
        lastMessageAt: conversation.lastMessageAt,
      })),
      ...unconfirmedAppointments.slice(0, 2).map((appointment) => ({
        id: appointment.id,
        type: 'UNCONFIRMED_APPOINTMENT',
        title:
          appointment.notes?.trim() ||
          `Agendamento com ${appointment.customer.name}`,
        context: 'Confirmação pendente nas próximas 48 horas',
        appointmentId: appointment.id,
        customerId: appointment.customer.id,
        startsAt: appointment.startsAt,
      })),
    ].slice(0, 6)

    return {
      operationalQueue,
      // A fila é uma amostra (2 por tipo, 6 no total); estes são os totais reais de cada tipo.
      operationalQueueTotals: {
        OVERDUE_SERVICE_ORDER: overdueOrdersTotal,
        OVERDUE_CHARGE: overdueChargesTotal._count._all,
        FAILED_MESSAGE: failedMessagesTotal,
        CUSTOMER_AWAITING_RESPONSE: awaitingResponseTotal,
        UNCONFIRMED_APPOINTMENT: unconfirmedAppointmentsTotal,
      },
      overdueOrders: {
        count: overdueOrdersTotal,
        items: overdueOrders,
      },
      overdueCharges: {
        count: overdueChargesTotal._count._all,
        totalAmountCents: overdueChargesTotal._sum.amountCents ?? 0,
        items: overdueCharges.map(({ currency: _currency, ...charge }) => charge),
      },
      todayServices: {
        count: todayAppointmentsTotal,
        items: todayAppointments.map((appointment) => ({
          id: appointment.id,
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt,
          status: appointment.status,
          notes: appointment.notes,
          customer: appointment.customer,
          label:
            appointment.notes?.trim() ||
            `Agendamento com ${appointment.customer.name}`,
        })),
      },
      customersWithPending: {
        count: customersWithPendingTotal,
        items: customersWithPending.map((customer) => ({
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
          pendingCharges: customer.charges.length,
          totalPendingCents: customer.charges.reduce(
            (sum, charge) => sum + (charge.amountCents ?? 0),
            0,
          ),
        })),
      },
      doneOrdersWithoutCharge: {
        count: doneOrdersWithoutChargeTotal._count._all,
        totalAmountCents: doneOrdersWithoutChargeTotal._sum.amountCents ?? 0,
        items: doneOrdersWithoutCharge.map((order) => {
          const referenceDate = order.finishedAt ?? order.createdAt
          const diffMs = now.getTime() - referenceDate.getTime()
          const daysWithoutCharge = Math.max(
            0,
            Math.floor(diffMs / (1000 * 60 * 60 * 24)),
          )

          return {
            id: order.id,
            title: order.title,
            amountCents: order.amountCents ?? 0,
            scheduledFor: order.scheduledFor,
            finishedAt: order.finishedAt,
            createdAt: order.createdAt,
            daysWithoutCharge,
            customer: order.customer,
          }
        }),
      },
    }
  }

  getHistory(orgId: string, days: DashboardHistoryDays, includeFinance: boolean) {
    return readDashboardHistory(this.prisma, orgId, days, includeFinance)
  }

  async getRevenueData(orgId: string) {
    return this.cachedFinancialRead(
      orgId, `dashboard:revenue:${orgId}`,
      () => this.fetchRevenueData(orgId),
      CACHE_TTL_CHARTS,
    )
  }

  /**
   * Last 12 months of received revenue. §29: months follow the organization's timezone and the payment date
   * (paidAt — the chart used createdAt and the server's timezone), and POS receipts are included.
   * §30: read from the organization's financial authority (documents or receipts ledger).
   */
  private async fetchRevenueData(orgId: string) {
    const org = await this.prisma.organization?.findUnique?.({ where: { id: orgId }, select: { timezone: true } })
    const timeZone = safeTimeZone(org?.timezone)
    const current = monthIn(new Date(), timeZone)
    const [cy, cm] = current.split('-').map(Number)
    const months = Array.from({ length: 12 }, (_, k) => {
      const d = new Date(Date.UTC(cy, cm - 1 - (11 - k), 15))
      return {
        key: d.toISOString().slice(0, 7),
        month: d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
      }
    })
    // §30 (R5/R2): received and refunded per month from the financial authority, in the organization's currency only.
    const authority = await receiptsAuthorityByMonth(this.prisma, orgId, timeZone)
    return months.map(({ key, month }) => {
      const m = authority.months.get(key)
      return {
        month,
        revenue: (m?.receivedCents ?? 0) / 100,
        refunded: (m?.refundedCents ?? 0) / 100,
        netRevenue: (m?.netCents ?? 0) / 100,
      }
    })
  }

  /** V5 — month-to-date comparisons (customers, service orders) in the organization timezone. */
  async getKpiComparison(orgId: string) {
    return readKpiComparison(this.prisma, orgId)
  }

  /** V5 — payments registered per civil day vs. the previous equivalent window. Finance roles only (controller). */
  async getPerformance(orgId: string, days: PerformanceDays) {
    return readPerformance(this.prisma, orgId, days)
  }

  async getCustomerGrowth(orgId: string) {
    return this.cache.getOrSet(
      `dashboard:growth:${orgId}`,
      () => this.fetchCustomerGrowth(orgId),
      CACHE_TTL_CHARTS,
    )
  }

  private async fetchCustomerGrowth(orgId: string) {
    const now = new Date()
    const months: Array<{
      month: string
      date: Date
      newCustomers: number
      totalCustomers: number
    }> = []

    for (let i = 11; i >= 0; i--) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const month = date.toLocaleDateString('pt-BR', {
        month: 'short',
        year: '2-digit',
      })
      months.push({ month, date, newCustomers: 0, totalCustomers: 0 })
    }

    const customers = await this.prisma.customer.findMany({
      where: {
        orgId,
        createdAt: { gte: new Date(now.getFullYear(), now.getMonth() - 11, 1) },
      },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
    })

    for (const customer of customers) {
      const customerMonth = new Date(
        customer.createdAt.getFullYear(),
        customer.createdAt.getMonth(),
        1,
      )

      const monthIndex = months.findIndex(
        entry =>
          entry.date.getFullYear() === customerMonth.getFullYear() &&
          entry.date.getMonth() === customerMonth.getMonth(),
      )

      if (monthIndex !== -1) {
        months[monthIndex].newCustomers += 1
      }
    }

    let cumulative = 0

    for (const month of months) {
      cumulative += month.newCustomers
      month.totalCustomers = cumulative
    }

    return months.map(month => ({
      month: month.month,
      newCustomers: month.newCustomers,
      totalCustomers: month.totalCustomers,
    }))
  }

  async getServiceOrdersStatus(orgId: string) {
    return this.cache.getOrSet(
      `dashboard:so-status:${orgId}`,
      () => this.fetchServiceOrdersStatus(orgId),
      CACHE_TTL_METRICS,
    )
  }

  private async fetchServiceOrdersStatus(orgId: string) {
    const [open, assigned, inProgress, completed, cancelled] = await Promise.all([
      this.prisma.serviceOrder.count({ where: { orgId, status: 'OPEN' } }),
      this.prisma.serviceOrder.count({ where: { orgId, status: 'ASSIGNED' } }),
      this.prisma.serviceOrder.count({ where: { orgId, status: 'IN_PROGRESS' } }),
      this.prisma.serviceOrder.count({ where: { orgId, status: 'DONE' } }),
      this.prisma.serviceOrder.count({ where: { orgId, status: 'CANCELED' } }),
    ])

    return {
      open,
      assigned,
      inProgress,
      completed,
      cancelled,
    }
  }

  async getChargesStatus(orgId: string) {
    return this.cache.getOrSet(
      `dashboard:charges-status:${orgId}`,
      () => this.fetchChargesStatus(orgId),
      CACHE_TTL_METRICS,
    )
  }

  private async fetchChargesStatus(orgId: string) {
    const [pending, paid, overdue, cancelled] = await Promise.all([
      this.prisma.charge.count({ where: { orgId, status: 'PENDING' } }),
      this.prisma.charge.count({ where: { orgId, status: 'PAID' } }),
      this.prisma.charge.count({ where: { orgId, status: 'OVERDUE' } }),
      this.prisma.charge.count({ where: { orgId, status: 'CANCELED' } }),
    ])

    return {
      pending,
      paid,
      overdue,
      cancelled,
    }
  }

  invalidateCache(orgId: string): void {
    this.cache.deleteByPrefix(`dashboard:metrics:${orgId}`)
    this.cache.deleteByPrefix(`dashboard:alerts:${orgId}`)
    this.cache.deleteByPrefix(`dashboard:revenue:${orgId}`)
    this.cache.deleteByPrefix(`dashboard:growth:${orgId}`)
    this.cache.deleteByPrefix(`dashboard:so-status:${orgId}`)
    this.cache.deleteByPrefix(`dashboard:charges-status:${orgId}`)
  }
}
