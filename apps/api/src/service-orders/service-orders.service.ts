import {isQuoteTermsError,quoteTermsMessage} from "../common/quote-commercial-terms";
import { isBillableTreatment, ReturnBillingBlockedException } from '../common/billing-treatment'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { AUDIT_ACTIONS } from '../audit/audit.actions'
import {
  ServiceOrderStatus,
  Prisma,
  WhatsAppEntityType,
  WhatsAppMessageType,
} from '@prisma/client'
import { OperationalStateService } from '../people/operational-state.service'
import { FinanceService } from '../finance/finance.service'
import { AutomationService } from '../automation/automation.service'
import { NotificationsService } from '../notifications/notifications.service'
import { OnboardingService } from '../onboarding/onboarding.service'
import { WhatsAppService } from '../whatsapp/whatsapp.service'
import { AnalyticsService, UsageMetricEvent } from '../analytics/analytics.service'
import {
  ensureServiceOrderTransition,
} from '../common/domain/state-transitions'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { notificationRoutes } from '@nexogestao/common'
import { OutboxService } from '../outbox/outbox.service'
import { ServiceOrderReadService } from './service-order-read.service'

function normalizeText(v?: string): string | null {
  const s = (v ?? '').trim()
  return s ? s : null
}

function isStatus(v: any): v is ServiceOrderStatus {
  return (
    v === 'OPEN' ||
    v === 'ASSIGNED' ||
    v === 'IN_PROGRESS' ||
    v === 'DONE' ||
    v === 'CANCELED'
  )
}

function isTerminalStatus(status: ServiceOrderStatus): boolean {
  return status === 'DONE' || status === 'CANCELED'
}

function statusToAction(status: ServiceOrderStatus): string {
  switch (status) {
    case 'ASSIGNED':
      return 'SERVICE_ORDER_ASSIGNED'
    case 'IN_PROGRESS':
      return 'SERVICE_ORDER_STARTED'
    case 'DONE':
      return 'SERVICE_ORDER_COMPLETED'
    case 'CANCELED':
      return 'SERVICE_ORDER_CANCELED'
    case 'OPEN':
    default:
      return 'SERVICE_ORDER_UPDATED'
  }
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000)
}

function parseOptionalDate(label: string, value?: string): Date | null {
  if (typeof value !== 'string') return null

  const raw = value.trim()
  if (!raw) return null

  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`${label} inválido (use ISO)`)
  }

  return parsed
}

function parseExpectedUpdatedAt(value?: string): Date | null {
  if (!value) {
    throw new BadRequestException({
      code: 'EXPECTED_UPDATED_AT_REQUIRED',
      message: 'expectedUpdatedAt é obrigatório para atualizar ordem de serviço.',
    })
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException('expectedUpdatedAt inválido (use ISO)')
  }
  return parsed
}

function normalizeAmount(value?: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null

  const normalized = Math.floor(value)
  if (normalized <= 0) {
    throw new BadRequestException('amountCents inválido')
  }

  return normalized
}

function resolveDueDateForServiceOrder(params: {
  amountCents: number | null
  dueDate: Date | null
  referenceDate?: Date | null
}): Date | null {
  if (params.dueDate) return params.dueDate
  if (!params.amountCents || params.amountCents <= 0) return null

  const base = params.referenceDate ?? new Date()
  return addDays(base, 3)
}

function isUniqueConflict(err: any): boolean {
  return err?.code === 'P2002'
}

function buildServiceOrderIdempotencyKey(input: {
  orgId: string
  customerId: string
  title: string
  appointmentId?: string
  scheduledFor?: Date | null
  amountCents?: number | null
}): string {
  return [
    'service-order-create',
    input.orgId,
    input.customerId,
    input.title.trim().toLowerCase(),
    input.appointmentId ?? '-',
    input.scheduledFor?.toISOString() ?? '-',
    String(input.amountCents ?? '-'),
  ].join(':')
}

export { resolveServiceOrderOperationalDecision } from './service-order-read.service'
export type { ServiceOrderOperationalDecision } from './service-order-read.service'

@Injectable()
export class ServiceOrdersService {
  private readonly logger = new Logger(ServiceOrdersService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
    private readonly operationalState: OperationalStateService,
    private readonly finance: FinanceService,
    private readonly automation: AutomationService,
    private readonly notificationsService: NotificationsService,
    private readonly onboardingService: OnboardingService,
    private readonly whatsApp: WhatsAppService,
    private readonly analytics: AnalyticsService,
    private readonly idempotency: IdempotencyService,
    private readonly outbox: OutboxService,
    private readonly readService: ServiceOrderReadService,
  ) {}

  private async enqueueServiceOrderCreatedMessage(params: {
    orgId: string
    customerId: string
    serviceOrderId: string
    customerName: string
    customerPhone: string | null | undefined
    title: string
  }) {
    if (!params.customerPhone) return

    // F2 · Lote 7.1: o aviso ao cliente é secundário. A O.S. já foi gravada; uma falha do WhatsApp
    // (desativado no ambiente, provedor fora) não pode responder erro para uma operação concluída,
    // o que levaria a repetir o envio e duplicar a O.S. A falha fica registrada no log.
    try {
    await this.whatsApp.enqueueMessage({
      orgId: params.orgId,
      customerId: params.customerId,
      toPhone: params.customerPhone,
      entityType: WhatsAppEntityType.SERVICE_ORDER,
      entityId: params.serviceOrderId,
      messageType: WhatsAppMessageType.EXECUTION_CONFIRMATION,
      messageKey: `service_order_created:${params.serviceOrderId}`,
      renderedText: `Olá, ${params.customerName}! Sua ordem de serviço "${params.title}" foi criada com sucesso.`,
    })
    } catch (error) {
      this.logger.warn({
        event: 'service_order_whatsapp_enqueue_failed',
        producer: 'service_order_created',
        orgId: params.orgId,
        entityId: params.serviceOrderId,
        errorType: error instanceof Error ? error.name : 'UnknownError',
        errorCode: (error as any)?.response?.code ?? null,
      })
    }
  }

  private async enqueueServiceOrderDoneMessage(params: {
    orgId: string
    customerId: string
    serviceOrderId: string
    customerName: string
    customerPhone: string | null | undefined
    title: string
  }) {
    if (!params.customerPhone) return

    // F2 · Lote 7.1: o aviso ao cliente é secundário. A O.S. já foi gravada; uma falha do WhatsApp
    // (desativado no ambiente, provedor fora) não pode responder erro para uma operação concluída,
    // o que levaria a repetir o envio e duplicar a O.S. A falha fica registrada no log.
    try {
    await this.whatsApp.enqueueMessage({
      orgId: params.orgId,
      customerId: params.customerId,
      toPhone: params.customerPhone,
      entityType: WhatsAppEntityType.SERVICE_ORDER,
      entityId: params.serviceOrderId,
      messageType: WhatsAppMessageType.EXECUTION_CONFIRMATION,
      messageKey: `service_order_done:${params.serviceOrderId}`,
      renderedText: `Olá, ${params.customerName}! Sua ordem de serviço "${params.title}" foi concluída.`,
    })
    } catch (error) {
      this.logger.warn({
        event: 'service_order_whatsapp_enqueue_failed',
        producer: 'service_order_done',
        orgId: params.orgId,
        entityId: params.serviceOrderId,
        errorType: error instanceof Error ? error.name : 'UnknownError',
        errorCode: (error as any)?.response?.code ?? null,
      })
    }
  }

  private async syncOperationalForPeople(
    orgId: string,
    personIds: Array<string | null | undefined>,
  ) {
    const unique = Array.from(
      new Set(
        personIds.filter(
          (x): x is string => typeof x === 'string' && x.trim().length > 0,
        ),
      ),
    )

    if (unique.length === 0) return

    for (const pid of unique) {
      try {
        await this.operationalState.syncAndLogStateChange(orgId, pid)
      } catch (err) {
        console.warn(
          '[ServiceOrders] Falha ao sync operacional. orgId=%s personId=%s err=%s',
          orgId,
          pid,
          err instanceof Error ? err.message : String(err),
        )
      }
    }
  }

  async list(orgId: string, filters: Parameters<ServiceOrderReadService['list']>[1]) {
    return this.readService.list(orgId, filters)
  }

  async get(orgId: string, id: string) {
    return this.readService.get(orgId, id)
  }

  listAssigned(orgId: string, personId: string, page: number) {
    return this.readService.listAssigned(orgId, personId, page)
  }

  getAssigned(orgId: string, personId: string, id: string) {
    return this.readService.getAssigned(orgId, personId, id)
  }

  async create(params: {
    orgId: string
    createdBy: string | null
    personId: string | null
    customerId: string
    title: string
    description?: string
    priority?: number
    assignedToPersonId?: string
    appointmentId?: string
    scheduledFor?: string
    amountCents?: number
    dueDate?: string
    idempotencyKey?: string | null
  }) {
    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')
    if (!params.customerId) throw new BadRequestException('customerId é obrigatório')

    const title = (params.title ?? '').trim()
    if (!title) throw new BadRequestException('Título é obrigatório')

    const description = normalizeText(params.description)
    const scheduledFor = parseOptionalDate('scheduledFor', params.scheduledFor)
    const amountCents = normalizeAmount(params.amountCents)
    const dueDate = parseOptionalDate('dueDate', params.dueDate)
    const priority = typeof params.priority === 'number' ? params.priority : 2

    const customer = await this.prisma.customer.findFirst({
      where: { id: params.customerId, orgId: params.orgId },
      select: { id: true, name: true },
    })
    if (!customer) throw new BadRequestException('Cliente inválido')

    if (params.assignedToPersonId) {
      const person = await this.prisma.person.findFirst({
        where: { id: params.assignedToPersonId, orgId: params.orgId },
        select: { id: true },
      })
      if (!person) throw new BadRequestException('Responsável inválido')
    }

    if (params.appointmentId) {
      const appt = await this.prisma.appointment.findFirst({
        where: { id: params.appointmentId, orgId: params.orgId },
        select: { id: true, customerId: true, status: true },
      })
      if (!appt) throw new BadRequestException('Agendamento inválido')
      if (appt.customerId !== params.customerId) {
        throw new BadRequestException(
          'appointmentId deve pertencer ao mesmo customerId da ordem de serviço',
        )
      }
      if (appt.status === 'CANCELED' || appt.status === 'NO_SHOW') {
        throw new BadRequestException(
          `Não é permitido criar O.S. para agendamento em estado ${appt.status}`,
        )
      }
    }

    const idempotencyKey =
      params.idempotencyKey?.trim() ||
      buildServiceOrderIdempotencyKey({
      orgId: params.orgId,
      customerId: params.customerId,
      title,
      appointmentId: params.appointmentId,
      scheduledFor,
      amountCents,
    })

    const idem = await this.idempotency.begin({
      orgId: params.orgId,
      scope: 'service_orders.create',
      idempotencyKey,
      payload: {
        customerId: params.customerId,
        title,
        description,
        priority,
        assignedToPersonId: params.assignedToPersonId ?? null,
        appointmentId: params.appointmentId ?? null,
        scheduledFor: scheduledFor?.toISOString() ?? null,
        amountCents,
        dueDate: dueDate?.toISOString() ?? null,
      },
    })
    if (idem.mode === 'replay') {
      return idem.response as any
    }

    let created: any
    try {
      created = await this.prisma.serviceOrder.create({
        data: {
          orgId: params.orgId,
          customerId: params.customerId,
          idempotencyKey,
          title,
          description,
          priority,
          assignedToPersonId: params.assignedToPersonId ?? null,
          appointmentId: params.appointmentId ?? null,
          scheduledFor,
          amountCents,
          dueDate,
          status: params.assignedToPersonId ? 'ASSIGNED' : 'OPEN',
        },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          assignedTo: { select: { id: true, name: true } },
        },
      })
    } catch (err) {
      if (!isUniqueConflict(err)) {
        await this.idempotency.fail(idem.recordId, err?.code)
        throw err
      }
      const existing = await this.prisma.serviceOrder.findFirst({
        where: { orgId: params.orgId, idempotencyKey },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          assignedTo: { select: { id: true, name: true } },
        },
      })
      if (!existing) {
        await this.idempotency.fail(idem.recordId, err?.code)
        throw err
      }
      await this.idempotency.complete(idem.recordId, existing)
      return existing
    }

    const context = `Ordem de serviço criada: ${created.title} (cliente: ${created.customer.name})`

    await this.timeline.log({
      orgId: params.orgId,
      personId: params.personId,
      action: 'SERVICE_ORDER_CREATED',
      description: context,
      customerId: created.customerId,
      serviceOrderId: created.id,
      appointmentId: created.appointmentId ?? null,
      metadata: {
        serviceOrderId: created.id,
        customerId: created.customerId,
        appointmentId: created.appointmentId ?? null,
        responsibleId: created.assignedToPersonId ?? null,
        previousStatus: null,
        nextStatus: created.status,
      },
    })

    await this.audit.log({
      orgId: params.orgId,
      action: AUDIT_ACTIONS.SERVICE_ORDER_CREATED,
      actorUserId: params.createdBy,
      actorPersonId: params.personId,
      personId: params.personId,
      entityType: 'SERVICE_ORDER',
      entityId: created.id,
      context,
      metadata: {
        serviceOrderId: created.id,
        customerId: created.customerId,
        title: created.title,
        status: created.status,
      },
    })

    // F2 · Lote 11: avisa quem vai atender (antes: "Nova O.S." para quem acabou de criar). Falha no aviso não desfaz a O.S.
    try {
      await this.notificationsService.notifyPerson({
        orgId: created.orgId,
        personId: created.assignedToPersonId,
        actorUserId: params.createdBy,
        eventKey: `service-order.assigned:${created.id}:${created.assignedToPersonId}`,
        type: 'SERVICE_ORDER_ASSIGNED',
        title: 'O.S. atribuída a você',
        message: `"${created.title}" para ${created.customer.name}.`,
        source: 'service-orders',
        entityType: 'SERVICE_ORDER',
        entityId: created.id,
        routeHint: notificationRoutes.serviceOrder(created.id),
        metadata: { serviceOrderId: created.id },
        occurredAt: created.createdAt,
      })
    } catch (error) {
      this.logger.error({
        event: 'notification_producer_failed',
        producer: 'service-order.assigned',
        orgId: created.orgId,
        entityId: created.id,
        errorType: error instanceof Error ? error.name : 'UnknownError',
      })
    }

    await this.enqueueServiceOrderCreatedMessage({
      orgId: created.orgId,
      customerId: created.customerId,
      serviceOrderId: created.id,
      customerName: created.customer.name,
      customerPhone: created.customer.phone,
      title: created.title,
    })

    await this.onboardingService.completeOnboardingStep(
      params.orgId,
      'createService' as any,
    )

    void this.analytics.track({
      orgId: params.orgId,
      userId: params.createdBy ?? undefined,
      event:
        (UsageMetricEvent as any)?.SERVICE_ORDER_CREATED ??
        (UsageMetricEvent as any)?.LOGIN,
      metadata: {
        source: 'service_order_create',
        serviceOrderId: created.id,
        customerId: created.customerId,
      },
    })

    await this.syncOperationalForPeople(params.orgId, [
      params.personId,
      params.assignedToPersonId,
    ])

    await this.idempotency.complete(idem.recordId, created)
    return created
  }

  async update(params: {
    orgId: string
    updatedBy: string | null
    personId: string | null
    id: string
    idempotencyKey?: string | null
    data: {
      title?: string
      description?: string
      assignedToPersonId?: string
      status?: ServiceOrderStatus
      scheduledFor?: string
      appointmentId?: string
      amountCents?: number
      expectedUpdatedAt?: string
      // F2 · Lote 8: aceitos pelo DTO e enviados pela tela, mas antes ignorados pelo serviço.
      priority?: number
      dueDate?: string
      cancellationReason?: string
      outcomeSummary?: string
    }
  }) {
    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')
    if (!params.id) throw new BadRequestException('id é obrigatório')

    const before = await this.prisma.serviceOrder.findFirst({
      where: { id: params.id, orgId: params.orgId },
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        assignedTo: { select: { id: true, name: true } },
      },
    })
    if (!before) throw new NotFoundException('Ordem de serviço não encontrada')
    if (isTerminalStatus(before.status)) {
      throw new BadRequestException(
        `Ordem de serviço em estado terminal (${before.status}) não pode ser alterada`,
      )
    }

    const data: any = {}

    if (params.data.title !== undefined) {
      const v = (params.data.title ?? '').trim()
      if (!v) throw new BadRequestException('Título inválido')
      data.title = v
    }

    if (params.data.description !== undefined) {
      data.description = normalizeText(params.data.description)
    }

    if (params.data.assignedToPersonId !== undefined) {
      if (params.data.assignedToPersonId) {
        const person = await this.prisma.person.findFirst({
          where: { id: params.data.assignedToPersonId, orgId: params.orgId },
          select: { id: true },
        })
        if (!person) throw new BadRequestException('Responsável inválido')
        data.assignedToPersonId = params.data.assignedToPersonId
      } else {
        data.assignedToPersonId = null
      }
    }

    if (params.data.status !== undefined) {
      if (!isStatus(params.data.status)) {
        throw new BadRequestException('status inválido')
      }
      ensureServiceOrderTransition(before.status, params.data.status)
      data.status = params.data.status
    }

    if (params.data.scheduledFor !== undefined) {
      data.scheduledFor = parseOptionalDate('scheduledFor', params.data.scheduledFor)
    }

    // F2 · Lote 9 (aprovado em 23/12): O.S. atribuída que perde o responsável volta a aberta. O histórico fica na
    // linha do tempo; O.S. em execução ou concluída não retrocede.
    const resultingAssignee = data.assignedToPersonId !== undefined ? data.assignedToPersonId : before.assignedToPersonId
    const resultingStatus = data.status ?? before.status
    if (!resultingAssignee && resultingStatus === 'ASSIGNED') data.status = 'OPEN'

    // F2 · Lote 8: prioridade, prazo, motivo do cancelamento e resumo da conclusão passam a ser gravados.
    if (params.data.priority !== undefined) {
      if (!Number.isInteger(params.data.priority) || params.data.priority < 1 || params.data.priority > 5) {
        throw new BadRequestException('Prioridade deve ser de 1 a 5')
      }
      if (params.data.priority !== before.priority) data.priority = params.data.priority
    }
    if (params.data.dueDate !== undefined) {
      const due = parseOptionalDate('dueDate', params.data.dueDate)
      if ((due?.getTime() ?? null) !== (before.dueDate?.getTime() ?? null)) data.dueDate = due
    }
    if (data.status === 'CANCELED') {
      const reason = normalizeText(params.data.cancellationReason)
      if (!reason || reason.length < 3) {
        throw new BadRequestException({ code: 'SERVICE_ORDER_CANCELLATION_REASON_REQUIRED', message: 'Informe o motivo do cancelamento (mínimo de 3 caracteres).' })
      }
      data.cancellationReason = reason
    }
    if (data.status === 'DONE' && params.data.outcomeSummary !== undefined) {
      data.outcomeSummary = normalizeText(params.data.outcomeSummary)
    }
    // Início e fim reais da execução, antes só gravados pela rota de execução.
    if (data.status === 'IN_PROGRESS' && !before.startedAt) data.startedAt = new Date()
    if (data.status === 'DONE') {
      data.finishedAt = new Date()
      if (!before.startedAt) data.startedAt = data.finishedAt
    }

    if (params.data.appointmentId !== undefined) {
      if (before.appointmentId && before.appointmentId !== params.data.appointmentId) {
        throw new ConflictException('A ordem já tem um agendamento vinculado')
      }
      if (!before.appointmentId) {
        const appointment = await this.prisma.appointment.findFirst({
          where: { id: params.data.appointmentId, orgId: params.orgId, customerId: before.customerId },
          select: { status: true },
        })
        if (!appointment) throw new BadRequestException('Agendamento inválido para o cliente da ordem')
        if (appointment.status === 'CANCELED' || appointment.status === 'NO_SHOW') {
          throw new BadRequestException('Agendamento cancelado ou com não comparecimento não pode ser vinculado')
        }
        data.appointmentId = params.data.appointmentId
      }
    }

    if (params.data.amountCents !== undefined) {
      const quoted = await this.prisma.serviceQuoteOrder?.findFirst({where:{orgId:params.orgId,serviceOrderId:before.id},select:{amountCents:true}})
      if(quoted && params.data.amountCents !== quoted.amountCents) throw new BadRequestException(quoteTermsMessage)
      data.amountCents = quoted && params.data.amountCents === 0 ? 0 : normalizeAmount(params.data.amountCents)
    }

    if (Object.keys(data).length === 0) {
      if (params.data.appointmentId && params.data.appointmentId === before.appointmentId) return before
      throw new BadRequestException('Nenhum campo para atualizar')
    }

    let doneTransitionIdemRecordId: string | null = null
    let doneTransitionIdempotencyKey: string | null = null
    const isDoneTransition =
      data.status === 'DONE' && before.status !== 'DONE'

    if (isDoneTransition) {
      doneTransitionIdempotencyKey =
        params.idempotencyKey?.trim() ||
        ['service-order-done', params.orgId, params.id].join(':')

      const idem = await this.idempotency.begin({
        orgId: params.orgId,
        scope: 'service_orders.mark_done',
        idempotencyKey: doneTransitionIdempotencyKey,
        payload: {
          id: params.id,
          from: before.status,
          to: data.status,
          amountCents: data.amountCents ?? before.amountCents ?? null,
          ...(data.appointmentId ? { appointmentId: data.appointmentId } : {}),
        },
      })
      if (idem.mode === 'replay') {
        return idem.response as any
      }
      doneTransitionIdemRecordId = idem.recordId
    }

    const expectedUpdatedAt = parseExpectedUpdatedAt(params.data.expectedUpdatedAt)

    try {
      let updated: any
      if (isDoneTransition) {
      const result = await this.prisma.$transaction(async (tx) => {
        const mutation = await tx.serviceOrder.updateMany({
          where: {
            id: params.id,
            orgId: params.orgId,
            status: before.status,
            updatedAt: expectedUpdatedAt,
            ...(data.appointmentId ? { appointmentId: null } : {}),
          },
          data,
        })

        if (mutation.count !== 1) {
          const latest = await tx.serviceOrder.findFirst({
            where: { id: params.id, orgId: params.orgId },
            include: {
              customer: { select: { id: true, name: true, phone: true } },
              assignedTo: { select: { id: true, name: true } },
            },
          })

          if (!latest) {
            throw new NotFoundException('Ordem de serviço não encontrada')
          }

          if (latest.status === 'DONE' && (!data.appointmentId || latest.appointmentId === data.appointmentId)) {
            return { updated: latest, transitioned: false }
          }

          throw new ConflictException({
            code: 'SERVICE_ORDER_CONCURRENT_MODIFICATION',
            message:
              'Ordem de serviço sofreu mudança concorrente. Recarregue antes de concluir.',
            details: {
              serviceOrderId: latest.id,
              currentStatus: latest.status,
              currentUpdatedAt: latest.updatedAt,
            },
          })
        }

        const row = await tx.serviceOrder.findFirst({
          where: { id: params.id, orgId: params.orgId },
          include: {
            customer: { select: { id: true, name: true, phone: true } },
            assignedTo: { select: { id: true, name: true } },
          },
        })

        if (!row) {
          throw new NotFoundException('Ordem de serviço não encontrada')
        }
        // F2 · Lote 8: a visita vinculada em aberto é concluída com a O.S.
        await this.closeLinkedAppointment(tx, params.orgId, row.appointmentId, 'DONE')

        const timelineEvent = await this.timeline.logInTransaction({
          orgId: params.orgId,
          personId: params.personId,
          action: 'SERVICE_ORDER_COMPLETED',
          description: `Ordem de serviço concluída: ${row.title}`,
          customerId: row.customerId,
          serviceOrderId: row.id,
          appointmentId: row.appointmentId,
          metadata: {
            actorUserId: params.updatedBy ?? null,
            previousStatus: before.status,
            nextStatus: row.status,
            origin: 'operational',
          },
        }, tx)
        await this.outbox.enqueue(tx, {
          orgId: params.orgId,
          eventType: 'SERVICE_ORDER_COMPLETED',
          aggregateType: 'ServiceOrder',
          aggregateId: row.id,
          actorId: params.updatedBy,
          idempotencyKey: `service-order-completed:${doneTransitionIdempotencyKey!}`,
          payload: {
            timelineEventId: timelineEvent.id,
            serviceOrderId: row.id,
            customerId: row.customerId,
          },
        })

        return { updated: row, transitioned: true }
      })

      updated = result.updated
      if (!result.transitioned && doneTransitionIdemRecordId) {
        // F2 · Lote 8: se a cobrança falhou depois da conclusão, a repetição completa o faturamento (idempotente).
        await this.ensureDoneCharge(params.orgId, updated, params.updatedBy)
        await this.idempotency.complete(doneTransitionIdemRecordId, updated)
        return updated
      }
      } else {
        const mutation = await this.prisma.$transaction(async (tx) => {
          const changed = await tx.serviceOrder.updateMany({
            where: {
              id: params.id,
              orgId: params.orgId,
              updatedAt: expectedUpdatedAt,
              ...(data.appointmentId ? { appointmentId: null, status: before.status } : {}),
            },
            data,
          })
          // F2 · Lote 8: a O.S. cancelada libera a visita vinculada em aberto (e o horário do responsável).
          if (changed.count === 1 && data.status === 'CANCELED') {
            await this.closeLinkedAppointment(tx, params.orgId, before.appointmentId, 'CANCELED')
          }
          return changed
        })
        if (mutation.count !== 1) {
          const latest = await this.prisma.serviceOrder.findFirst({
            where: { id: params.id, orgId: params.orgId },
            include: {
              customer: { select: { id: true, name: true, phone: true } },
              assignedTo: { select: { id: true, name: true } },
            },
          })
          if (!latest) throw new NotFoundException('Ordem de serviço não encontrada')
          throw new ConflictException({
            code: 'SERVICE_ORDER_CONCURRENT_MODIFICATION',
            message:
              'Ordem de serviço foi alterada por outra operação. Recarregue antes de salvar.',
            details: {
              serviceOrderId: latest.id,
              currentStatus: latest.status,
              currentUpdatedAt: latest.updatedAt,
            },
          })
        }
        updated = await this.prisma.serviceOrder.findFirst({
          where: { id: params.id, orgId: params.orgId },
          include: {
            customer: { select: { id: true, name: true, phone: true } },
            assignedTo: { select: { id: true, name: true } },
          },
        })
        if (!updated) throw new NotFoundException('Ordem de serviço não encontrada')
      }

    const context = `Ordem de serviço atualizada: ${updated.title}`

    if (!isDoneTransition) await this.timeline.log({
      orgId: params.orgId,
      personId: params.personId,
      action: statusToAction(updated.status),
      description: context,
      customerId: updated.customerId,
      serviceOrderId: updated.id,
      appointmentId: updated.appointmentId ?? null,
      metadata: {
        serviceOrderId: updated.id,
        customerId: updated.customerId,
        appointmentId: updated.appointmentId ?? null,
        responsibleId: updated.assignedToPersonId ?? null,
        previousStatus: before.status,
        nextStatus: updated.status,
      },
    })

    if (data.status === 'DONE' && before.status !== 'DONE') {
      void this.analytics.track({
        orgId: params.orgId,
        userId: params.updatedBy ?? undefined,
        event:
          (UsageMetricEvent as any)?.SERVICE_ORDER_DONE ??
          (UsageMetricEvent as any)?.LOGIN,
        metadata: {
          source: 'service_order_update',
          serviceOrderId: updated.id,
          customerId: updated.customerId,
        },
      })

      await this.ensureDoneCharge(params.orgId, updated, params.updatedBy)

      // F2 · Lote 8: automações e mensagens não desfazem nem quebram a conclusão já gravada.
      await this.runSideEffect('service_order_done_automation', params.orgId, updated.id, () => this.automation.executeTrigger({
        orgId: params.orgId,
        trigger: 'SERVICE_ORDER_DONE',
        payload: {
          serviceOrderId: updated.id,
          customerId: updated.customerId,
          customerPhone: updated.customer?.phone ?? null,
          title: updated.title,
          status: updated.status,
          entityId: updated.id,
        },
      }))

      await this.enqueueServiceOrderDoneMessage({
        orgId: updated.orgId,
        customerId: updated.customerId,
        serviceOrderId: updated.id,
        customerName: updated.customer?.name ?? 'cliente',
        customerPhone: updated.customer?.phone,
        title: updated.title,
      })
    }

    await this.audit.log({
      orgId: params.orgId,
      action: AUDIT_ACTIONS.SERVICE_ORDER_UPDATED,
      actorUserId: params.updatedBy,
      actorPersonId: params.personId,
      personId: params.personId,
      entityType: 'SERVICE_ORDER',
      entityId: updated.id,
      context,
      metadata: {
        serviceOrderId: updated.id,
        before: {
          title: before.title,
          status: before.status,
          assignedToPersonId: before.assignedToPersonId,
        },
        after: {
          title: updated.title,
          status: updated.status,
          assignedToPersonId: updated.assignedToPersonId,
        },
        patch: data,
      },
    })

    await this.syncOperationalForPeople(params.orgId, [
      params.personId,
      before.assignedToPersonId,
      updated.assignedToPersonId,
    ])

    // F2 · Lote 11: nova pessoa responsável recebe o aviso (não quem fez a troca).
    if (updated.assignedToPersonId && updated.assignedToPersonId !== before.assignedToPersonId) {
      await this.runSideEffect('service_order_assigned_notification', params.orgId, updated.id, () => this.notificationsService.notifyPerson({
        orgId: params.orgId,
        personId: updated.assignedToPersonId,
        actorUserId: params.updatedBy,
        eventKey: `service-order.assigned:${updated.id}:${updated.assignedToPersonId}:${new Date(updated.updatedAt).getTime()}`,
        type: 'SERVICE_ORDER_ASSIGNED',
        title: 'O.S. atribuída a você',
        message: `"${updated.title}"${updated.customer?.name ? ` para ${updated.customer.name}` : ''}.`,
        source: 'service-orders',
        entityType: 'SERVICE_ORDER',
        entityId: updated.id,
        routeHint: notificationRoutes.serviceOrder(updated.id),
        metadata: { serviceOrderId: updated.id },
        occurredAt: new Date(updated.updatedAt),
      }))
    }

      if (doneTransitionIdemRecordId) {
        await this.idempotency.complete(doneTransitionIdemRecordId, updated)
      }

      return updated
    } catch (error: any) {
      if (doneTransitionIdemRecordId) {
        await this.idempotency.fail(doneTransitionIdemRecordId, error?.code)
      }
      if (data.appointmentId && isUniqueConflict(error) && error.meta?.target?.includes('appointmentId')) {
        throw new ConflictException('O agendamento já está vinculado a uma ordem de serviço')
      }
      if(isQuoteTermsError(error)) throw new BadRequestException(quoteTermsMessage)
      throw error
    }
  }

  /** Cobrança da O.S. concluída; idempotente no Financeiro, por isso segura na repetição. */
  private async ensureDoneCharge(orgId: string, order: any, actorUserId: string | null) {
    if (!isBillableTreatment(order.billingTreatment) || !order.amountCents || order.amountCents <= 0) return
    // F2 · Lote 8: a cobrança automática nascia com vencimento "agora" e aparecia vencida logo após a conclusão.
    // Usa a mesma regra da geração manual: o vencimento da O.S., se ainda futuro, ou três dias a partir de hoje.
    const now = new Date()
    const dueDate = resolveDueDateForServiceOrder({
      amountCents: order.amountCents,
      dueDate: order.dueDate && new Date(order.dueDate).getTime() > now.getTime() ? new Date(order.dueDate) : null,
      referenceDate: now,
    })
    try {
      await this.finance.ensureChargeForServiceOrderDone({
        orgId,
        serviceOrderId: order.id,
        customerId: order.customerId,
        amountCents: order.amountCents,
        dueDate,
        actorUserId,
      })
    } catch (error) {
      // A concurrent coverage decision may block billing after completion.
      if (!(error instanceof ReturnBillingBlockedException)) throw error
    }
  }

  /** Visita vinculada ainda aberta acompanha o encerramento da O.S. (mesma transação). */
  private async closeLinkedAppointment(tx: any, orgId: string, appointmentId: string | null | undefined, status: 'DONE' | 'CANCELED') {
    if (!appointmentId) return
    await tx.appointment.updateMany({
      where: { id: appointmentId, orgId, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
      data: { status },
    })
  }

  /** Efeito colateral depois do commit: falha vira log estruturado, nunca erro para o usuário. */
  private async runSideEffect(event: string, orgId: string, entityId: string, fn: () => Promise<unknown>) {
    try {
      await fn()
    } catch (error: any) {
      this.logger.warn({ event: `${event}_failed`, orgId, entityId, errorType: error?.name ?? 'Error', errorCode: error?.response?.code ?? error?.code ?? null })
    }
  }

  async generateCharge(params: {
    orgId: string
    actorUserId: string | null
    serviceOrderId: string
    amountCents?: number
    dueDate?: string
  }) {
    const os = await this.prisma.serviceOrder.findFirst({
      where: { id: params.serviceOrderId, orgId: params.orgId },
    })

    if (!os) throw new NotFoundException('Ordem de serviço não encontrada')

    const amountCents = normalizeAmount(params.amountCents) ?? os.amountCents
    if (!amountCents || amountCents <= 0) {
      throw new BadRequestException('Valor da O.S. não definido ou inválido')
    }

    const dueDate = resolveDueDateForServiceOrder({
      amountCents,
      dueDate: parseOptionalDate('dueDate', params.dueDate),
    })

    const result = await this.finance.ensureChargeForServiceOrderDone({
      orgId: params.orgId,
      serviceOrderId: os.id,
      customerId: os.customerId,
      amountCents,
      dueDate,
      actorUserId: params.actorUserId,
    })

    return result
  }
}
