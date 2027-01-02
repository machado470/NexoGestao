import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { createHash } from 'node:crypto'
import { Prisma, Notification } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { QueueService } from '../queue/queue.service'
import { QUEUE_NAMES } from '../queue/queue.constants'
import { isSafeNotificationRouteHint } from '@nexogestao/common'
import { NotificationPublishResult, NotificationPubSubService } from './notification-pubsub.service'
import { NOTIFICATION_TRANSPORT_KIND, NOTIFICATION_TRANSPORT_VERSION } from './notification-transport'
import { canReadFinance } from '../auth/finance-roles'

export type NotificationAudience =
  | { kind: 'user'; userId: string }
  | { kind: 'organization' }

export type CreateNotificationInput = {
  orgId: string
  eventKey: string
  type: string
  title: string
  message: string
  severity: string
  source: string
  audience: NotificationAudience
  entityType?: string
  entityId?: string
  routeHint?: string
  metadata?: Prisma.InputJsonValue
  occurredAt: Date
}

/** Notification types whose content is financial (amounts, charges, receipts, ledger) — the "finance" category. */
export const FINANCIAL_NOTIFICATION_TYPES: readonly string[] = ['PAYMENT_OVERDUE', 'PAYMENT_RECEIVED', 'CHARGE_OVERDUE', 'FINANCIAL_REPORT', 'FINANCIAL_LEDGER_ALERT']

/** F2 · Lote 11: avisos de trabalho recebido (O.S., visita, transferência) — aparecem em "Atendimentos". */
export const ASSIGNMENT_NOTIFICATION_TYPES: readonly string[] = ['SERVICE_ORDER_ASSIGNED', 'APPOINTMENT_ASSIGNED', 'RESPONSIBILITIES_TRANSFERRED']

const CATEGORY_TYPES: Record<string, string[]> = {
  appointments: ['APPOINTMENT_CONFIRMED', 'APPOINTMENT_NO_SHOW', 'SERVICE_ORDER_COMPLETED', ...ASSIGNMENT_NOTIFICATION_TYPES],
  finance: [...FINANCIAL_NOTIFICATION_TYPES],
  risk: ['RISK_LEVEL_CHANGED'],
}

/** Quantos avisos da empresa vale percorrer, no mínimo, à procura de uma página da pessoa. */
const RECENT_WINDOW = 1_000

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonicalize(item)]),
    )
  }
  return value instanceof Date ? value.toISOString() : value
}

function payloadHash(input: CreateNotificationInput, recipientIds: string[]) {
  const material = {
    type: input.type,
    title: input.title,
    message: input.message,
    severity: input.severity,
    source: input.source,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    routeHint: input.routeHint ?? null,
    metadata: input.metadata ?? null,
    occurredAt: input.occurredAt,
    audience: input.audience.kind === 'user'
      ? { kind: 'user', userId: input.audience.userId }
      : { kind: 'organization' },
    recipients: [...recipientIds].sort(),
  }
  return createHash('sha256').update(JSON.stringify(canonicalize(material))).digest('hex')
}

/**
 * §34 + proposta P6 (F2 · Lote 11): notificações financeiras só aparecem para quem lê o Financeiro HOJE. Se o papel
 * for rebaixado, deixam de aparecer na lista e no contador; nada é apagado.
 */
export function notificationRoleWhere(role: string | null | undefined): Prisma.NotificationWhereInput {
  return role === undefined || canReadFinance(role) ? {} : { type: { notIn: [...FINANCIAL_NOTIFICATION_TYPES] } }
}

export function notificationJobId(orgId: string, eventKey: string) {
  return createHash('sha256').update(`${orgId}\0${eventKey}`).digest('hex')
}

@Injectable()
export class NotificationsService {
  private readonly recipientPublishResults = new Map<string, NotificationPublishResult & { eventId: string }>()
  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
    private readonly transport: NotificationPubSubService,
  ) {}

  async enqueueNotification(input: CreateNotificationInput) {
    return this.queueService.addJob(
      QUEUE_NAMES.NOTIFICATIONS,
      'create-notification',
      input,
      { jobId: notificationJobId(input.orgId, input.eventKey) },
    )
  }

  async createNotificationNow(input: CreateNotificationInput): Promise<Notification> {
    if (!input.eventKey.trim()) throw new BadRequestException('eventKey é obrigatório')
    if (input.routeHint && !isSafeNotificationRouteHint(input.routeHint)) {
      throw new BadRequestException('routeHint não permitido')
    }

    const existing = await this.prisma.notification.findUnique({
      where: { orgId_eventKey: { orgId: input.orgId, eventKey: input.eventKey } },
      include: { recipients: { select: { userId: true } } },
    })
    if (existing) {
      // Organizational delivery is a snapshot: retries retain the recipients selected
      // by the winning request. Individual delivery must still resolve the requested
      // user, rather than being normalized with recipients already persisted.
      const recipientIds = input.audience.kind === 'organization'
        ? existing.recipients.map(({ userId }) => userId)
        : await this.resolveAudience(input.orgId, input.audience)
      const hash = payloadHash(input, recipientIds)
      const result = this.assertIdempotent(existing, hash)
      await this.publishRecipients(existing.orgId, existing.id, existing.createdAt)
      return result
    }

    const recipientIds = await this.resolveAudience(input.orgId, input.audience)
    const hash = payloadHash(input, recipientIds)

    try {
      const created = await this.prisma.notification.create({
        data: {
          orgId: input.orgId,
          eventKey: input.eventKey,
          payloadHash: hash,
          type: input.type,
          title: input.title,
          message: input.message,
          severity: input.severity,
          source: input.source,
          entityType: input.entityType,
          entityId: input.entityId,
          routeHint: input.routeHint,
          metadata: input.metadata,
          occurredAt: input.occurredAt,
          recipients: { create: recipientIds.map((userId) => ({ userId })) },
        },
        include: { recipients: { select: { id: true, userId: true, createdAt: true } } },
      })
      const persistedRecipients = Array.isArray(created.recipients) ? created.recipients : []
      await Promise.all(persistedRecipients.map(recipient => this.publishRecipient({
        version: NOTIFICATION_TRANSPORT_VERSION,
        kind: NOTIFICATION_TRANSPORT_KIND,
        eventId: recipient.id,
        orgId: created.orgId,
        userId: recipient.userId,
        notificationId: created.id,
        createdAt: recipient.createdAt.toISOString(),
      })))
      return created
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.prisma.notification.findUnique({
          where: { orgId_eventKey: { orgId: input.orgId, eventKey: input.eventKey } },
        })
        if (winner) {
          const result = this.assertIdempotent(winner, hash)
          await this.publishRecipients(winner.orgId, winner.id, winner.createdAt)
          return result
        }
      }
      throw error
    }
  }

  async createNotification(input: CreateNotificationInput) {
    return this.createNotificationNow(input)
  }

  /**
   * F2 · Lote 11 — aviso para a pessoa que recebeu um trabalho (O.S., visita, transferência). Não avisa quem fez a
   * própria ação nem pessoa sem usuário ativo (antes, "Nova O.S." e "Novo cliente" iam para quem tinha acabado de criar).
   */
  async notifyPerson(input: Omit<CreateNotificationInput, 'audience' | 'severity'> & { personId: string | null | undefined; actorUserId: string | null | undefined; severity?: string }): Promise<'SENT' | 'SKIPPED'> {
    if (!input.personId) return 'SKIPPED'
    const person = await this.prisma.person.findFirst({
      where: { id: input.personId, orgId: input.orgId, active: true },
      select: { userId: true, user: { select: { active: true } } },
    })
    const userId = person?.userId
    if (!userId || !person?.user?.active || userId === input.actorUserId) return 'SKIPPED'
    const { personId: _personId, actorUserId: _actor, severity, ...rest } = input
    await this.createNotificationNow({ ...rest, severity: severity ?? 'INFO', audience: { kind: 'user', userId } })
    return 'SENT'
  }

  async getNotifications(
    orgId: string,
    userId: string,
    params: { page?: number; limit?: number; category?: string; role?: string | null } = {},
  ) {
    const page = Math.max(1, params.page ?? 1)
    const limit = Math.max(1, Math.min(params.limit ?? 20, 50))
    const types = params.category && params.category !== 'all' ? CATEGORY_TYPES[params.category] : undefined
    if (params.category && params.category !== 'all' && !types) {
      throw new BadRequestException('Categoria de notificação inválida')
    }
    const visible: Prisma.NotificationWhereInput = {
      orgId,
      ...(types
        ? { type: { in: Object.keys(notificationRoleWhere(params.role)).length ? types.filter(type => !FINANCIAL_NOTIFICATION_TYPES.includes(type)) : types } }
        : notificationRoleWhere(params.role)),
    }
    const skip = (page - 1) * limit
    const received: Prisma.NotificationRecipientWhereInput = { userId, notification: visible }
    // Uma de cada vez: em paralelo, duas listas tomavam todas as conexões do processo e paravam as outras telas.
    const total = await this.prisma.notificationRecipient.count({ where: received })
    const items = skip >= total ? [] : await this.readPage(visible, received, userId, skip, Math.min(limit, total - skip))
    const unreadCount = await this.getUnreadCount(orgId, userId, params.role)
    return {
      items,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      unreadCount,
    }
  }

  /**
   * Uma página, da mais nova para a mais antiga. Mesma data não é ordem: sem o `id`, um aviso podia repetir ou sumir
   * entre duas páginas. Primeiro procura na faixa mais nova dos avisos da empresa, pelo índice de data: quem recebe a
   * maior parte deles acha a página ali, sem ordenar a própria lista inteira. Se a faixa não enche a página, os avisos da
   * pessoa são poucos ou antigos, e a leitura parte deles. O tamanho da faixa limita o que se perde nesse caso.
   */
  private async readPage(visible: Prisma.NotificationWhereInput, received: Prisma.NotificationRecipientWhereInput, userId: string, skip: number, take: number) {
    const shape = (notification: Notification, readAt: Date | null) => ({ ...notification, read: readAt !== null, readAt })
    const oldest = await this.prisma.notification.findFirst({
      where: visible, orderBy: { createdAt: 'desc' }, skip: Math.max(RECENT_WINDOW, 3 * (skip + take)), select: { createdAt: true },
    })
    const recent = await this.prisma.notification.findMany({
      where: { ...visible, ...(oldest ? { createdAt: { gte: oldest.createdAt } } : {}), recipients: { some: { userId } } },
      include: { recipients: { where: { userId }, select: { readAt: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take,
    })
    if (recent.length === take) return recent.map(({ recipients, ...notification }) => shape(notification, recipients[0]?.readAt ?? null))
    const rows = await this.prisma.notificationRecipient.findMany({
      where: received,
      include: { notification: true },
      orderBy: [{ notification: { createdAt: 'desc' } }, { notificationId: 'desc' }],
      skip,
      take,
    })
    return rows.map(({ notification, readAt }) => shape(notification, readAt))
  }

  getUnreadCount(orgId: string, userId: string, role?: string | null) {
    return this.prisma.notificationRecipient.count({
      where: { userId, readAt: null, notification: { orgId, ...notificationRoleWhere(role) } },
    })
  }

  async markAsRead(orgId: string, userId: string, notificationId: string) {
    const result = await this.prisma.notificationRecipient.updateMany({
      where: { notificationId, userId, notification: { orgId }, readAt: null },
      data: { readAt: new Date() },
    })
    if (result.count === 0) {
      const belongsToUser = await this.prisma.notificationRecipient.count({
        where: { notificationId, userId, notification: { orgId } },
      })
      if (!belongsToUser) throw new NotFoundException('Notificação não encontrada')
    }
    return { success: true }
  }

  async markAllAsRead(orgId: string, userId: string, role?: string | null) {
    const result = await this.prisma.notificationRecipient.updateMany({
      where: { userId, readAt: null, notification: { orgId, ...notificationRoleWhere(role) } },
      data: { readAt: new Date() },
    })
    return { success: true, updated: result.count }
  }

  private async resolveAudience(orgId: string, audience: NotificationAudience) {
    const users = await this.prisma.user.findMany({
      where: {
        orgId,
        active: true,
        ...(audience.kind === 'user' ? { id: audience.userId } : {}),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    })
    if (audience.kind === 'user' && users.length !== 1) {
      throw new BadRequestException('Destinatário deve ser um usuário ativo da organização')
    }
    if (users.length === 0) throw new BadRequestException('A notificação precisa de destinatários ativos')
    return users.map(({ id }) => id)
  }

  private assertIdempotent(existing: Notification, hash: string) {
    if (existing.payloadHash !== hash) {
      throw new ConflictException('eventKey já utilizado com payload ou audiência diferente')
    }
    return existing
  }

  private async publishRecipients(orgId: string, notificationId: string, fallbackCreatedAt: Date) {
    const recipients = await this.prisma.notificationRecipient.findMany({
      where: { notificationId, notification: { orgId } },
      select: { id: true, userId: true, createdAt: true },
    })
    await Promise.all((recipients ?? []).map(recipient => this.publishRecipient({
      version: NOTIFICATION_TRANSPORT_VERSION,
      kind: NOTIFICATION_TRANSPORT_KIND,
      eventId: recipient.id,
      orgId,
      userId: recipient.userId,
      notificationId,
      createdAt: (recipient.createdAt ?? fallbackCreatedAt ?? new Date(0)).toISOString(),
    })))
  }

  private async publishRecipient(event: Parameters<NotificationPubSubService['publish']>[0]) {
    const result = await this.transport.publish(event)
    const recipientResult = { eventId: event.eventId, ...result }
    this.recipientPublishResults.set(event.eventId, recipientResult)
    return recipientResult
  }
}
