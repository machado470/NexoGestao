import { ConflictException, Injectable } from '@nestjs/common'
import { ChargeStatus, OperationalStateValue } from '@prisma/client'
import { CustomersService } from '../customers/customers.service'
import { AppointmentsService } from '../appointments/appointments.service'
import { ServiceOrdersService } from '../service-orders/service-orders.service'
import { FinanceService } from '../finance/finance.service'
import { PrismaService } from '../prisma/prisma.service'
import { WhatsAppService } from '../whatsapp/whatsapp.service'
import { RiskService } from '../risk/risk.service'
import { EnforcementEngineService } from '../governance/enforcement-engine.service'
import { GovernanceRunService } from '../governance/governance-run.service'

const DEMO_SCOPE = 'DEMO_BOOTSTRAP'

@Injectable()
export class DemoService {
  constructor(
    private readonly customers: CustomersService,
    private readonly appointments: AppointmentsService,
    private readonly serviceOrders: ServiceOrdersService,
    private readonly finance: FinanceService,
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppService,
    private readonly risk: RiskService,
    private readonly enforcementEngine: EnforcementEngineService,
    private readonly governanceRun: GovernanceRunService,
  ) {}

  /**
   * §38 (AUD-02) — the demonstration writes into the organization itself: customers, service orders, charges and a PAID
   * charge (a real receipt in the ledger and in the monthly result). Mandatory rule: historical results are preserved, so
   * it only runs in an organization without financial records, once (concurrent clicks: the unique idempotency record lets
   * one through). If the generation fails before writing any financial record the reservation is released for a retry.
   */
  async bootstrapLiveEnvironment(params: {
    orgId: string
    actorUserId: string | null
    actorPersonId: string | null
  }) {
    const history = await this.financialHistory(params.orgId)
    if (history) {
      throw new ConflictException({ code: 'DEMO_REQUIRES_EMPTY_ORGANIZATION', message: 'A demonstração só pode ser gerada em empresa sem movimento financeiro: ela lança cobranças e um recebimento fictícios no resultado do mês.' })
    }
    try {
      await this.prisma.idempotencyRecord.create({ data: { orgId: params.orgId, scope: DEMO_SCOPE, key: 'live', payloadHash: 'demo' } })
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException({ code: 'DEMO_ALREADY_GENERATED', message: 'A demonstração já foi gerada (ou está em andamento) para esta empresa.' })
      }
      throw error
    }
    try {
      const result = await this.generate(params)
      await this.prisma.idempotencyRecord.updateMany({ where: { orgId: params.orgId, scope: DEMO_SCOPE, key: 'live' }, data: { status: 'COMPLETED' } })
      return result
    } catch (error) {
      if (!(await this.financialHistory(params.orgId))) {
        await this.prisma.idempotencyRecord.deleteMany({ where: { orgId: params.orgId, scope: DEMO_SCOPE, key: 'live' } })
      } else {
        await this.prisma.idempotencyRecord.updateMany({ where: { orgId: params.orgId, scope: DEMO_SCOPE, key: 'live' }, data: { status: 'FAILED', errorCode: 'PARTIAL' } })
      }
      throw error
    }
  }

  /** Whether the organization already has any financial record (charge, payment, ledger entry, expense or POS sale). */
  private async financialHistory(orgId: string) {
    const [charges, payments, entries, expenses] = await Promise.all([
      this.prisma.charge.count({ where: { orgId }, take: 1 } as any),
      this.prisma.payment.count({ where: { orgId }, take: 1 } as any),
      this.prisma.financialReceiptEntry.count({ where: { orgId }, take: 1 } as any),
      this.prisma.expense.count({ where: { orgId }, take: 1 } as any),
    ])
    return charges + payments + entries + expenses > 0
  }

  private async generate(params: {
    orgId: string
    actorUserId: string | null
    actorPersonId: string | null
  }) {
    const now = new Date()
    const stamp = now.toISOString().slice(11, 19).replace(/:/g, '')

    const customer = await this.customers.create({
      orgId: params.orgId,
      createdBy: params.actorUserId,
      personId: params.actorPersonId,
      name: `Cliente Demo Oficial ${stamp}`,
      phone: '+5547999999999',
      email: `demo.oficial+${stamp}@nexogestao.app`,
      notes:
        'Gerado pelo bootstrap oficial para narrativa ponta a ponta (agenda → execução → cobrança → pagamento).',
    })

    const startsAt = new Date(now.getTime() - 2 * 60 * 60 * 1000)
    const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000)

    const appointment = await this.appointments.create({
      orgId: params.orgId,
      createdBy: params.actorUserId,
      personId: params.actorPersonId,
      customerId: customer.id,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      status: 'CONFIRMED',
      notes: 'Agendamento confirmado automaticamente pelo bootstrap oficial.',
    })

    const amountCents = 18900
    const dueDate = new Date(now.getTime() - 24 * 60 * 60 * 1000)

    const serviceOrder = await this.serviceOrders.create({
      orgId: params.orgId,
      createdBy: params.actorUserId,
      personId: params.actorPersonId,
      customerId: customer.id,
      appointmentId: appointment.id,
      title: 'Troca de peça e revisão preventiva (demo oficial)',
      description:
        'Ordem criada pelo bootstrap oficial para provar encadeamento operacional e financeiro.',
      priority: 4,
      amountCents,
      dueDate: dueDate.toISOString(),
    })

    await this.serviceOrders.update({
      orgId: params.orgId,
      updatedBy: params.actorUserId,
      personId: params.actorPersonId,
      id: serviceOrder.id,
      data: {
        status: 'DONE',
      },
    })

    const ensuredCharge = await this.serviceOrders.generateCharge({
      orgId: params.orgId,
      actorUserId: params.actorUserId,
      serviceOrderId: serviceOrder.id,
      amountCents,
      dueDate: dueDate.toISOString(),
    })

    let chargeId = ensuredCharge.chargeId ?? null

    if (!chargeId) {
      const fallbackCharge = await this.prisma.charge.findFirst({
        where: {
          orgId: params.orgId,
          serviceOrderId: serviceOrder.id,
          status: { in: [ChargeStatus.PENDING, ChargeStatus.OVERDUE, ChargeStatus.PAID] },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })

      chargeId = fallbackCharge?.id ?? null
    }

    if (!chargeId) {
      throw new Error('Falha ao gerar cobrança no bootstrap oficial.')
    }

    await this.finance.payCharge({
      orgId: params.orgId,
      chargeId,
      amountCents,
      method: 'PIX',
      actorUserId: params.actorUserId,
    })

    const readyOrderAmountCents = 27900
    const readyOrderDueDate = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000)
    const readyServiceOrder = await this.serviceOrders.create({
      orgId: params.orgId,
      createdBy: params.actorUserId,
      personId: params.actorPersonId,
      customerId: customer.id,
      title: 'Instalação concluída aguardando cobrança (demo)',
      description: 'Ordem concluída e pronta para cobrança pendente no fluxo de demonstração.',
      priority: 3,
      amountCents: readyOrderAmountCents,
      dueDate: readyOrderDueDate.toISOString(),
    })

    await this.serviceOrders.update({
      orgId: params.orgId,
      updatedBy: params.actorUserId,
      personId: params.actorPersonId,
      id: readyServiceOrder.id,
      data: {
        status: 'DONE',
      },
    })

    const pendingCharge = await this.serviceOrders.generateCharge({
      orgId: params.orgId,
      actorUserId: params.actorUserId,
      serviceOrderId: readyServiceOrder.id,
      amountCents: readyOrderAmountCents,
      dueDate: readyOrderDueDate.toISOString(),
    })

    const debtAmountCents = 34900
    const debtDueDate = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000)
    const debtServiceOrder = await this.serviceOrders.create({
      orgId: params.orgId,
      createdBy: params.actorUserId,
      personId: params.actorPersonId,
      customerId: customer.id,
      title: 'Manutenção com dívida em aberto (demo)',
      description: 'Ordem finalizada para simular cliente com dívida e cobrança vencida.',
      priority: 5,
      amountCents: debtAmountCents,
      dueDate: debtDueDate.toISOString(),
    })

    await this.serviceOrders.update({
      orgId: params.orgId,
      updatedBy: params.actorUserId,
      personId: params.actorPersonId,
      id: debtServiceOrder.id,
      data: {
        status: 'DONE',
      },
    })

    const overdueCharge = await this.serviceOrders.generateCharge({
      orgId: params.orgId,
      actorUserId: params.actorUserId,
      serviceOrderId: debtServiceOrder.id,
      amountCents: debtAmountCents,
      dueDate: debtDueDate.toISOString(),
    })

    await this.whatsapp.enqueueMessage({
      orgId: params.orgId,
      customerId: customer.id,
      toPhone: customer.phone,
      entityType: 'CHARGE',
      entityId: chargeId,
      messageType: 'PAYMENT_REMINDER',
      messageKey: `demo-official-payment:${params.orgId}:${chargeId}`,
      renderedText:
        'Demo oficial: pagamento registrado com sucesso. Timeline, risco e governança foram atualizados.',
    })

    const customerRisk = await this.risk.recalculateCustomerOperationalRisk(
      params.orgId,
      customer.id,
      'DEMO_BOOTSTRAP_OFFICIAL',
    )

    await this.governanceRun.startRun(params.orgId)
    const engineResult = await this.enforcementEngine.runForOrg(params.orgId)

    const agg = await this.prisma.person.aggregate({
      where: { orgId: params.orgId, active: true },
      _avg: { operationalRiskScore: true },
    })

    const institutionalRiskScore = Math.min(
      100,
      Math.max(0, Math.round(agg._avg.operationalRiskScore ?? 0)),
    )

    const openCorrectivesCount = await this.prisma.correctiveAction.count({
      where: {
        status: 'OPEN',
        person: { orgId: params.orgId },
      },
    })

    const governance = await this.governanceRun.finishWithAggregates({
      orgId: params.orgId,
      evaluated: engineResult.evaluated,
      warnings: engineResult.warnings,
      correctives: engineResult.correctivesCreated,
      institutionalRiskScore,
      restrictedCount: engineResult.restrictedCount,
      suspendedCount: engineResult.suspendedCount,
      openCorrectivesCount,
    })

    const persistedCharge = await this.prisma.charge.findUnique({
      where: { id: chargeId },
      select: { status: true, paidAt: true },
    })

    const personState = await this.prisma.person.findFirst({
      where: { orgId: params.orgId, id: params.actorPersonId ?? undefined },
      select: { operationalState: true, operationalRiskScore: true },
    })

    return {
      customerId: customer.id,
      appointmentId: appointment.id,
      serviceOrderId: serviceOrder.id,
      chargeId,
      pendingChargeId: pendingCharge.chargeId ?? null,
      overdueChargeId: overdueCharge.chargeId ?? null,
      chain: {
        serviceOrderStatus: 'DONE',
        chargeStatus: persistedCharge?.status ?? 'PAID',
        paidAt: persistedCharge?.paidAt ?? new Date(),
        customerRiskScore: customerRisk.score,
        governanceScore: governance.institutionalRiskScore,
        operationalState:
          (personState?.operationalState as OperationalStateValue | undefined) ??
          OperationalStateValue.NORMAL,
        operationalRiskScore: Number(personState?.operationalRiskScore ?? 0),
      },
      showcase: {
        customerWithDebt: customer.id,
        serviceOrderReadyId: readyServiceOrder.id,
        pendingChargeId: pendingCharge.chargeId ?? null,
        overdueChargeId: overdueCharge.chargeId ?? null,
        paidChargeId: chargeId,
      },
    }
  }
}
