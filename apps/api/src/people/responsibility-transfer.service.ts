import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common'
import { NotificationsService } from '../notifications/notifications.service'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { assessResponsibleVisits, verdictReason, type AvailabilityReason } from '../appointments/appointment-availability'

const OPEN_ORDERS = ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] as const
const OPEN_VISITS = ['SCHEDULED', 'CONFIRMED'] as const
const MAX_ITEMS = 500

type VisitPlan = { id: string; startsAt: Date; endsAt: Date; customerName: string; reason: AvailabilityReason | 'CONFLICT' | null }

/**
 * F2 · Lote 9 — transferência de responsabilidades (desligamento, ausência longa, redistribuição).
 * Leva as O.S. em aberto e as visitas futuras de uma pessoa para outra (ou para "sem responsável", que aparece na
 * triagem). Visitas passam pela disponibilidade real do destino (jornada, ausências, capacidade e conflito); as que
 * não cabem só vão para "sem responsável" se isso for pedido — nada some. Transação com as duas pessoas travadas,
 * cada item muda só se ainda estiver com a origem e em aberto; tudo fica na linha do tempo e na auditoria.
 */
@Injectable()
export class ResponsibilityTransferService {
  private readonly logger = new Logger(ResponsibilityTransferService.name)
  constructor(private readonly prisma: PrismaService, @Optional() private readonly notifications?: NotificationsService) {}

  private async load(db: any, orgId: string, fromPersonId: string, now: Date) {
    const [orders, visits] = await Promise.all([
      db.serviceOrder.findMany({
        where: { orgId, assignedToPersonId: fromPersonId, status: { in: [...OPEN_ORDERS] } },
        select: { id: true, title: true, status: true, dueDate: true, customerId: true, customer: { select: { name: true } } },
        orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
        take: MAX_ITEMS + 1,
      }),
      db.appointment.findMany({
        where: { orgId, assignedToPersonId: fromPersonId, status: { in: [...OPEN_VISITS] }, endsAt: { gt: now } },
        select: { id: true, startsAt: true, endsAt: true, customerId: true, customer: { select: { name: true } } },
        orderBy: { startsAt: 'asc' },
        take: MAX_ITEMS + 1,
      }),
    ])
    if (orders.length > MAX_ITEMS || visits.length > MAX_ITEMS) {
      throw new BadRequestException(`Mais de ${MAX_ITEMS} itens pendentes: transfira em partes pela O.S. e pela Agenda.`)
    }
    return { orders, visits }
  }

  private async planVisits(db: any, orgId: string, targetPersonId: string | null, visits: any[]): Promise<VisitPlan[]> {
    if (!targetPersonId || !visits.length) return visits.map(v => ({ id: v.id, startsAt: v.startsAt, endsAt: v.endsAt, customerName: v.customer?.name ?? '', reason: null }))
    // F2 · Lote 13 (revisão Codex): conflitos de horário são identificados ANTES da capacidade. Visita que vai ficar
    // sem responsável não pode ocupar vaga do destino e barrar outra que caberia.
    const clashes = await db.appointment.findMany({
      where: { orgId, assignedToPersonId: targetPersonId, status: { not: 'CANCELED' }, OR: visits.map(v => ({ startsAt: { lt: v.endsAt }, endsAt: { gt: v.startsAt } })) },
      select: { startsAt: true, endsAt: true },
    })
    const clashing = visits.map(v => clashes.some((c: any) => c.startsAt < v.endsAt && c.endsAt > v.startsAt))
    const candidates = visits.filter((_, index) => !clashing[index])
    const assessed = await assessResponsibleVisits(db, orgId, targetPersonId, candidates.map(v => ({ startsAt: v.startsAt, endsAt: v.endsAt })))
    if (!assessed) throw new BadRequestException('Pessoa de destino inválida para esta empresa.')
    let next = 0
    return visits.map((v, index) => {
      const base = { id: v.id, startsAt: v.startsAt, endsAt: v.endsAt, customerName: v.customer?.name ?? '' }
      if (clashing[index]) return { ...base, reason: 'CONFLICT' as const }
      return { ...base, reason: verdictReason(assessed.results[next++]) }
    })
  }

  private async target(db: any, orgId: string, fromPersonId: string, targetPersonId?: string | null) {
    if (!targetPersonId) return null
    if (targetPersonId === fromPersonId) throw new BadRequestException('Escolha outra pessoa como destino.')
    const target = await db.person.findFirst({ where: { id: targetPersonId, orgId }, select: { id: true, name: true, active: true, dailyServiceOrderCapacity: true } })
    if (!target) throw new BadRequestException('Pessoa de destino inválida para esta empresa.')
    if (!target.active) throw new BadRequestException('A pessoa de destino está inativa.')
    return target
  }

  async preview(orgId: string, fromPersonId: string, targetPersonId?: string | null) {
    const now = new Date()
    const source = await this.prisma.person.findFirst({ where: { id: fromPersonId, orgId }, select: { id: true, name: true, active: true } })
    if (!source) throw new NotFoundException('Pessoa não encontrada')
    const target = await this.target(this.prisma, orgId, fromPersonId, targetPersonId)
    const { orders, visits } = await this.load(this.prisma, orgId, fromPersonId, now)
    const plan = await this.planVisits(this.prisma, orgId, target?.id ?? null, visits)
    const targetOpenOrders = target ? await this.prisma.serviceOrder.count({ where: { orgId, assignedToPersonId: target.id, status: { in: [...OPEN_ORDERS] } } }) : null
    return {
      source,
      target: target ? { id: target.id, name: target.name, openServiceOrders: targetOpenOrders, dailyServiceOrderCapacity: target.dailyServiceOrderCapacity } : null,
      serviceOrders: orders.map((o: any) => ({ id: o.id, title: o.title, status: o.status, dueDate: o.dueDate, customerName: o.customer?.name ?? '', overdue: Boolean(o.dueDate && o.dueDate < now) })),
      appointments: plan.map(v => ({ id: v.id, startsAt: v.startsAt, endsAt: v.endsAt, customerName: v.customerName, blockedReason: v.reason })),
      blockedAppointments: plan.filter(v => v.reason).length,
    }
  }

  async transfer(params: {
    orgId: string
    fromPersonId: string
    targetPersonId?: string | null
    unassignConflicts?: boolean
    actorUserId: string | null
    actorPersonId: string | null
  }) {
    const { orgId, fromPersonId } = params
    const targetPersonId = params.targetPersonId || null
    const result = await this.prisma.$transaction(async (tx: any) => {
      // Trava as duas pessoas em ordem estável (a mesma trava das marcações e das séries).
      for (const id of [fromPersonId, targetPersonId].filter((v): v is string => Boolean(v)).sort()) {
        const rows = await tx.$queryRaw`SELECT id FROM "Person" WHERE id = ${id} AND "orgId" = ${orgId} FOR NO KEY UPDATE`
        if (!rows.length) throw new NotFoundException('Pessoa não encontrada')
      }
      const now = new Date()
      const target = await this.target(tx, orgId, fromPersonId, targetPersonId)
      const { orders, visits } = await this.load(tx, orgId, fromPersonId, now)
      const plan = await this.planVisits(tx, orgId, target?.id ?? null, visits)
      const blocked = plan.filter(v => v.reason)
      if (blocked.length && !params.unassignConflicts) {
        throw new ConflictException({
          code: 'RESPONSIBILITY_TRANSFER_BLOCKED',
          message: `${blocked.length} visita(s) não cabem na agenda do destino. Escolha outra pessoa ou deixe essas visitas sem responsável.`,
          details: { appointments: blocked.map(v => ({ id: v.id, reason: v.reason })) },
        })
      }
      const moved = { serviceOrders: 0, appointments: 0, unassignedAppointments: 0, skipped: 0 }
      const events: Prisma.TimelineEventCreateManyInput[] = []
      for (const order of orders) {
        // F2 · Lote 9 (aprovado): sem destino, a O.S. atribuída volta a aberta; em execução continua em execução.
        const reopen = !target && order.status === 'ASSIGNED'
        const changed = await tx.serviceOrder.updateMany({
          where: { id: order.id, orgId, assignedToPersonId: fromPersonId, status: reopen ? 'ASSIGNED' : { in: [...OPEN_ORDERS] } },
          data: { assignedToPersonId: target?.id ?? null, ...(reopen ? { status: 'OPEN' } : {}) },
        })
        if (!changed.count) { moved.skipped++; continue }
        moved.serviceOrders++
        events.push({ orgId, action: 'RESPONSIBILITY_TRANSFERRED', personId: params.actorPersonId, customerId: order.customerId, serviceOrderId: order.id,
          description: target ? `O.S. transferida para ${target.name}` : 'O.S. deixada sem responsável',
          metadata: { fromPersonId, toPersonId: target?.id ?? null, actorUserId: params.actorUserId, entity: 'SERVICE_ORDER', ...(reopen ? { previousStatus: 'ASSIGNED', nextStatus: 'OPEN' } : {}) } })
      }
      for (const visit of plan) {
        const source = visits.find((v: any) => v.id === visit.id)
        const destination = visit.reason ? null : target?.id ?? null
        const changed = await tx.appointment.updateMany({
          where: { id: visit.id, orgId, assignedToPersonId: fromPersonId, status: { in: [...OPEN_VISITS] } },
          data: { assignedToPersonId: destination },
        })
        if (!changed.count) { moved.skipped++; continue }
        if (destination) moved.appointments++
        else moved.unassignedAppointments++
        events.push({ orgId, action: 'RESPONSIBILITY_TRANSFERRED', personId: params.actorPersonId, customerId: source?.customerId, appointmentId: visit.id,
          description: destination ? `Visita transferida para ${target!.name}` : 'Visita deixada sem responsável',
          metadata: { fromPersonId, toPersonId: destination, actorUserId: params.actorUserId, entity: 'APPOINTMENT', ...(visit.reason ? { blockedReason: visit.reason } : {}) } })
      }
      if (events.length) await tx.timelineEvent.createMany({ data: events })
      await tx.auditEvent.create({
        data: {
          orgId, action: 'RESPONSIBILITIES_TRANSFERRED', actorUserId: params.actorUserId, actorPersonId: params.actorPersonId,
          entityType: 'Person', entityId: fromPersonId, context: target ? 'Responsabilidades transferidas' : 'Responsabilidades deixadas sem responsável',
          metadata: { fromPersonId, toPersonId: target?.id ?? null, ...moved, blocked: blocked.map(v => ({ id: v.id, reason: v.reason })) },
        },
      })
      return { fromPersonId, toPersonId: target?.id ?? null, moved }
    })
    // F2 · Lote 11: um aviso único para quem recebeu o trabalho (não um por item), depois de gravado.
    if (this.notifications && result.toPersonId && (result.moved.serviceOrders || result.moved.appointments)) {
      const parts = [result.moved.serviceOrders ? `${result.moved.serviceOrders} O.S.` : null, result.moved.appointments ? `${result.moved.appointments} visita(s)` : null].filter(Boolean)
      try {
        await this.notifications.notifyPerson({
          orgId, personId: result.toPersonId, actorUserId: params.actorUserId,
          eventKey: `responsibilities.transferred:${fromPersonId}:${result.toPersonId}:${Date.now()}`,
          type: 'RESPONSIBILITIES_TRANSFERRED', title: 'Trabalho transferido para você', message: `${parts.join(' e ')} passaram para você.`,
          source: 'people', entityType: 'Person', entityId: result.toPersonId, metadata: { fromPersonId, ...result.moved }, occurredAt: new Date(),
        })
      } catch (error) {
        this.logger.warn({ event: 'responsibility_transfer_notification_failed', orgId, errorType: error instanceof Error ? error.name : 'Error' })
      }
    }
    return result
  }
}
