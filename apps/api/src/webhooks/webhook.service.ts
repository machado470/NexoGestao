import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { CreateWebhookDto } from './dto/create-webhook.dto'
import { UpdateWebhookDto } from './dto/update-webhook.dto'
import { randomBytes } from 'crypto'
import { QueueService } from '../queue/queue.service'
import { QUEUE_NAMES, WEBHOOK_QUEUE_JOB_NAMES } from '../queue/queue.constants'
import { buildOperationalLogContext } from '../common/logging/operational-log-context'
import { webhookDispatchJobId } from './webhook-job-id'
import { validateWebhookUrl } from './webhook-http'
import type { ActorSession } from '../auth/actor-session'
import { assertActiveRole, assertIdentityVerified, lockOrganization } from '../auth/identity-gate'
import type { Prisma } from '@prisma/client'

const ENDPOINT_FIELDS = { id: true, url: true, active: true, events: true, createdAt: true, updatedAt: true } as const

/** Bem acima da soma das 5 tentativas da fila (cerca de 15 s de espera mais os envios). */
export const WEBHOOK_ORPHAN_AFTER_MS = 10 * 60_000

/**
 * Relógio do banco, lido já com a trava do endereço. A hora da admissão e a da alteração do endereço são comparadas para
 * saber a qual endereço uma entrega se refere; com um relógio só e sob a mesma trava, a ordem delas é a ordem real.
 */
const lockedNow = async (tx: Pick<Prisma.TransactionClient, '$queryRaw'>) => (await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`)[0].now

/** Só a origem vai para a Auditoria: caminho e parâmetros do endereço podem carregar credenciais. */
const urlOrigin = (url: string) => { try { return new URL(url).origin } catch { return null } }

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
  ) {}

  private get webhookEndpointDelegate(): any | null {
    const prismaAny = this.prisma as any
    return prismaAny.webhookEndpoint ?? null
  }

  private get webhookDeliveryDelegate(): any | null {
    const prismaAny = this.prisma as any
    return prismaAny.webhookDelivery ?? null
  }

  async createEndpoint(orgId: string, dto: CreateWebhookDto, actor: ActorSession) {
    const actorUserId = actor.userId
    validateWebhookUrl(dto.url)
    return this.prisma.$transaction(async tx => {
      await this.authorizeManager(tx, orgId, actor)
      await assertIdentityVerified(tx, orgId, actorUserId)
      const endpoint = await tx.webhookEndpoint.create({
        data: { orgId, url: dto.url, secret: randomBytes(32).toString('hex'), active: dto.active ?? true, events: dto.events },
        select: ENDPOINT_FIELDS,
      })
      await this.auditEndpoint(tx, orgId, actorUserId, 'WEBHOOK_CREATED', endpoint)
      return endpoint
    })
  }

  /** Espera qualquer mudança de acesso em andamento e reconfere quem pede: o papel pode ter mudado durante a espera. */
  private async authorizeManager(tx: Prisma.TransactionClient, orgId: string, actor: ActorSession) {
    await lockOrganization(tx, orgId)
    await assertActiveRole(tx, orgId, actor, ['ADMIN', 'MANAGER'])
  }

  private auditEndpoint(
    tx: Prisma.TransactionClient, orgId: string, actorUserId: string, action: string,
    endpoint: { id: string; url: string; active: boolean; events: unknown }, extra: Record<string, boolean> = {},
  ) {
    return tx.auditEvent.create({ data: {
      orgId, actorUserId, action, entityType: 'WEBHOOK_ENDPOINT', entityId: endpoint.id,
      metadata: { origin: urlOrigin(endpoint.url), active: endpoint.active, events: endpoint.events as Prisma.InputJsonValue, ...extra },
    } })
  }

  async listEndpoints(orgId: string) {
    const delegate = this.webhookEndpointDelegate
    if (!delegate) return []

    return delegate.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        url: true,
        active: true,
        events: true,
        createdAt: true,
        updatedAt: true,
      },
    })
  }

  async updateEndpoint(orgId: string, id: string, dto: UpdateWebhookDto, actor: ActorSession) {
    const actorUserId = actor.userId
    if (dto.url !== undefined) validateWebhookUrl(dto.url)
    return this.prisma.$transaction(async tx => {
      await this.authorizeManager(tx, orgId, actor)
      const existing = await tx.webhookEndpoint.findFirst({ where: { id, orgId }, select: { url: true } })
      if (!existing) throw new NotFoundException('Webhook endpoint não encontrado')
      // Desativar interrompe o envio de dados e nunca é barrado.
      const onlyDeactivates = dto.active === false && dto.url === undefined && dto.events === undefined
      if (!onlyDeactivates) await assertIdentityVerified(tx, orgId, actorUserId)
      await tx.$queryRaw`SELECT id FROM "WebhookEndpoint" WHERE id = ${id} AND "orgId" = ${orgId} FOR NO KEY UPDATE`
      const updatedAt = await lockedNow(tx)
      const changed = await tx.webhookEndpoint.updateMany({ where: { id, orgId }, data: { url: dto.url, events: dto.events, active: dto.active, updatedAt } })
      if (changed.count !== 1) throw new NotFoundException('Webhook endpoint não encontrado')
      const endpoint = await tx.webhookEndpoint.findFirstOrThrow({ where: { id, orgId }, select: ENDPOINT_FIELDS })
      await this.auditEndpoint(tx, orgId, actorUserId, 'WEBHOOK_UPDATED', endpoint, { urlChanged: endpoint.url !== existing.url })
      return endpoint
    })
  }

  async deleteEndpoint(orgId: string, id: string, actor: ActorSession) {
    const actorUserId = actor.userId
    return this.prisma.$transaction(async tx => {
      await this.authorizeManager(tx, orgId, actor)
      const existing = await tx.webhookEndpoint.findFirst({ where: { id, orgId }, select: ENDPOINT_FIELDS })
      const removed = existing ? await tx.webhookEndpoint.deleteMany({ where: { id, orgId } }) : { count: 0 }
      if (!existing || removed.count !== 1) throw new NotFoundException('Webhook endpoint não encontrado')
      await this.auditEndpoint(tx, orgId, actorUserId, 'WEBHOOK_DELETED', existing)
      return { deleted: true }
    })
  }

  async listDeliveries(orgId: string, query?: { eventType?: string; status?: string }) {
    const delegate = this.webhookDeliveryDelegate
    if (!delegate) return []

    return delegate.findMany({
      where: {
        endpoint: { orgId },
        ...(query?.eventType ? { eventType: query.eventType } : {}),
        ...(query?.status && ['PENDING', 'SUCCESS', 'FAILED'].includes(query.status)
          ? { status: query.status as 'PENDING' | 'SUCCESS' | 'FAILED' }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        endpoint: {
          select: {
            id: true,
            url: true,
          },
        },
      },
    })
  }

  async createPendingDelivery(input: {
    endpointId: string
    eventType: string
    payload: Record<string, any>
    idempotencyKey?: string
  }) {
    const delegate = this.webhookDeliveryDelegate
    if (!delegate) {
      return {
        id: `disabled-${Date.now()}`,
        endpointId: input.endpointId,
        eventType: input.eventType,
        payload: input.payload,
        status: 'FAILED',
        attempts: 0,
        disabled: true,
      }
    }

    if (input.idempotencyKey) return delegate.upsert({
      where: { endpointId_idempotencyKey: { endpointId: input.endpointId, idempotencyKey: input.idempotencyKey } },
      create: {
        endpointId: input.endpointId,
        eventType: input.eventType,
        payload: input.payload,
        idempotencyKey: input.idempotencyKey,
        status: 'PENDING',
      },
      update: {},
    })

    return delegate.create({
      data: {
        endpointId: input.endpointId,
        eventType: input.eventType,
        payload: input.payload,
        status: 'PENDING',
      },
    })
  }

  /**
   * Momento em que o envio é admitido, logo antes da chamada externa e sem transação aberta durante ela.
   * Entrega já confirmada não sai de novo. Endereço desligado ou alterado antes deste ponto vale; depois dele, o envio
   * em andamento não é cancelado. `admittedAt` identifica a tentativa: só ela pode gravar a própria falha.
   */
  async admitDelivery(deliveryId: string) {
    const delivery = await this.getDeliveryContext(deliveryId)
    if (!delivery || delivery.status === 'SUCCESS') return null
    const admitted = await this.prisma.$transaction(async tx => {
      // Espera uma alteração do endereço em andamento e lê o que ficou gravado.
      await tx.$queryRaw`SELECT id FROM "WebhookEndpoint" WHERE id = ${delivery.endpointId} FOR SHARE`
      const current = await tx.webhookEndpoint.findUnique({ where: { id: delivery.endpointId } })
      if (!current) return null
      const admittedAt = await lockedNow(tx)
      const claimed = await tx.webhookDelivery.updateMany({
        where: { id: deliveryId, status: { not: 'SUCCESS' } },
        data: { status: current.active ? 'PENDING' : 'FAILED', lastAttemptAt: admittedAt },
      })
      return current.active && claimed.count === 1 ? { endpoint: current, admittedAt } : null
    })
    return admitted ? { ...delivery, ...admitted } : null
  }

  /**
   * O destino confirmou. Vale sobre pendente ou falha: sucesso conhecido nunca é perdido nem reescrito.
   * Grava a hora da admissão, não a do fim da chamada: o endereço pode ter mudado enquanto ela esperava a resposta, e
   * essa entrega não diz nada sobre o endereço novo.
   */
  async recordSuccess(input: { deliveryId: string; attempts: number; admittedAt: Date }) {
    await this.webhookDeliveryDelegate?.updateMany({
      where: { id: input.deliveryId, status: { not: 'SUCCESS' } }, data: { attempts: input.attempts, status: 'SUCCESS', lastAttemptAt: input.admittedAt },
    })
  }

  /**
   * Falha de uma tentativa. Não rebaixa sucesso nem mexe em pedido mais novo: só grava se a entrega ainda for a desta
   * tentativa. Sem `admittedAt` (o job caiu antes de ser admitido ou em outro processo), vale o que é anterior ao fim do job.
   */
  async recordFailure(input: { deliveryId: string; attempts: number; final: boolean; admittedAt?: Date; finishedAt: Date }) {
    const updated = await this.webhookDeliveryDelegate?.updateMany({
      where: {
        id: input.deliveryId, status: 'PENDING',
        ...(input.admittedAt ? { lastAttemptAt: input.admittedAt } : { OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lte: input.finishedAt } }] }),
      },
      data: { attempts: input.attempts, status: input.final ? 'FAILED' : 'PENDING' },
    })
    return updated?.count === 1
  }

  async getDeliveryContext(deliveryId: string) {
    const delegate = this.webhookDeliveryDelegate
    if (!delegate) return null

    return delegate.findUnique({
      where: { id: deliveryId },
      include: {
        endpoint: true,
      },
    })
  }

  async getActiveEndpointsByEvent(orgId: string, eventType: string) {
    const delegate = this.webhookEndpointDelegate
    if (!delegate) return []

    const endpoints = await delegate.findMany({
      where: {
        orgId,
        active: true,
      },
      select: {
        id: true,
        events: true,
      },
    })

    return endpoints.filter((endpoint: any) => {
      const events = Array.isArray(endpoint.events) ? endpoint.events : []
      return events.includes(eventType)
    })
  }

  /**
   * Reenviar manda dados da empresa para fora de novo: exige administrador ativo, sessão vigente, e-mail comprovado e
   * endereço ligado. Registra o PEDIDO, não o envio: o resultado fica no estado da entrega. Só um pedido reserva a
   * entrega, porque a condição inclui o estado e o horário lidos. Devolve o horário que identifica esta reserva.
   * Entrega parada em PENDING tem resultado desconhecido: o destino pode já ter recebido (ver docs/operations/webhook-recuperacao-manual.md).
   */
  private async claimReplay(input: { orgId: string; actor: ActorSession }, delivery: { id: string; endpointId: string; eventType: string; status: 'FAILED' | 'PENDING'; lastAttemptAt?: Date | null }) {
    const claimedAt = new Date()
    await this.prisma.$transaction(async tx => {
      await lockOrganization(tx, input.orgId)
      await assertActiveRole(tx, input.orgId, input.actor, ['ADMIN'])
      await assertIdentityVerified(tx, input.orgId, input.actor.userId)
      const endpoint = await tx.webhookEndpoint.findFirst({ where: { id: delivery.endpointId, orgId: input.orgId }, select: { active: true } })
      if (!endpoint) throw new NotFoundException('Webhook delivery não encontrado')
      if (!endpoint.active) throw new ConflictException('Este webhook está desativado. Ative o endereço antes de reenviar.')
      const claimed = await tx.webhookDelivery.updateMany({
        where: { id: delivery.id, endpointId: delivery.endpointId, status: delivery.status, lastAttemptAt: delivery.lastAttemptAt ?? null },
        data: { status: 'PENDING', lastAttemptAt: claimedAt },
      })
      if (claimed.count !== 1) throw new ConflictException('Webhook delivery já possui replay/dispatch em andamento')
      await tx.auditEvent.create({ data: {
        orgId: input.orgId, actorUserId: input.actor.userId, action: 'WEBHOOK_REPLAY_REQUESTED',
        entityType: 'WEBHOOK_ENDPOINT', entityId: delivery.endpointId,
        metadata: { deliveryId: delivery.id, eventType: delivery.eventType, previousStatus: delivery.status },
      } })
    })
    return claimedAt
  }

  async replayFailedDelivery(input: {
    orgId: string
    deliveryId: string
    actor: ActorSession
  }) {
    const delivery = await this.getDeliveryContext(input.deliveryId)

    if (!delivery || delivery.endpoint?.orgId !== input.orgId) {
      throw new NotFoundException('Webhook delivery não encontrado')
    }

    if (delivery.status === 'SUCCESS') {
      this.logger.warn(JSON.stringify(buildOperationalLogContext({
        event: 'webhook.delivery.replay_blocked',
        orgId: input.orgId,
        deliveryId: delivery.id,
        webhookId: delivery.endpointId,
        errorCode: 'INVALID_STATUS',
        errorMessage: 'Webhook delivery em SUCCESS não permite replay',
      })))
      throw new BadRequestException('Webhook delivery em SUCCESS não permite replay')
    }

    // Pedido confirmado no banco que nunca chegou à fila (queda entre as duas etapas): pode ser pedido de novo.
    const stuckSince = new Date(delivery.lastAttemptAt ?? delivery.createdAt ?? Date.now()).getTime()
    const orphan = delivery.status === 'PENDING' && Date.now() - stuckSince > WEBHOOK_ORPHAN_AFTER_MS
    if (delivery.status !== 'FAILED' && !orphan) {
      this.logger.warn(JSON.stringify(buildOperationalLogContext({
        event: 'webhook.delivery.replay_blocked',
        orgId: input.orgId,
        deliveryId: delivery.id,
        webhookId: delivery.endpointId,
        errorCode: 'INVALID_STATUS',
        errorMessage: `Webhook delivery com status=${delivery.status} não permite replay`,
      })))
      throw new BadRequestException(`Webhook delivery com status=${delivery.status} não permite replay`)
    }

    const queueEnabled = await this.queueService.ensureEnabled()
    if (!queueEnabled) {
      throw new ServiceUnavailableException(
        'Fila de webhooks indisponível para replay',
      )
    }

    const jobId = webhookDispatchJobId(delivery.id)
    const queue = this.queueService.getQueue(QUEUE_NAMES.WEBHOOKS)
    const existingJob = await queue.getJob(jobId)
    const existingState = existingJob ? await existingJob.getState() : null
    // Só um job encerrado pode dar lugar ao pedido novo. Qualquer outro estado conta como envio em andamento.
    const finishedJob = existingState && ['failed', 'completed'].includes(existingState) ? existingJob : null
    if (existingState && existingState !== 'unknown' && !finishedJob) {
      throw new ConflictException('Webhook delivery já possui replay/dispatch em andamento')
    }

    const claimedAt = await this.claimReplay(input, delivery)

    try {
      // A fila guarda jobs que falharam. Com o mesmo identificador ela ignoraria o pedido novo, sem avisar.
      await finishedJob?.remove()
      await this.queueService.addJob(
        QUEUE_NAMES.WEBHOOKS,
        WEBHOOK_QUEUE_JOB_NAMES.DISPATCH,
        { deliveryId: delivery.id },
        {
          attempts: 5,
          backoff: { type: 'exponential', delay: 1_000, jitter: 0.3 },
          jobId,
        },
      )
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        // Não entrou na fila. Só desfaz esta reserva: um resultado gravado depois dela tem outro horário.
        await this.webhookDeliveryDelegate?.updateMany({
          where: { id: delivery.id, status: 'PENDING', lastAttemptAt: claimedAt }, data: { status: 'FAILED' },
        })
      }

      throw error
    }

    this.logger.log(JSON.stringify({
      ...buildOperationalLogContext({
        event: 'webhook.delivery.replay_requested',
        orgId: input.orgId,
        jobId,
        deliveryId: delivery.id,
        webhookId: delivery.endpointId,
      }),
      actorUserId: input.actor.userId,
      previousStatus: delivery.status,
      nextStatus: 'PENDING',
    }))

    return { ok: true, deliveryId: delivery.id, jobId, previousStatus: delivery.status, nextStatus: 'PENDING' as const }
  }
}
