import { Injectable, BadRequestException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type AuditEventFilters = {
  orgId: string
  entityType?: string
  entityId?: string
  action?: string
  actorPersonId?: string
  from?: string
  to?: string
}

const MAX_EXPORT_ROWS = 5000

function csvCell(value: string | null) {
  const text = value ?? ''
  const safe = /^[\s\p{Cf}]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" + text : text
  return '"' + safe.replace(/"/g, '""') + '"'
}

type ActorRef = { actorPersonId?: string | null; actorUserId?: string | null; person?: { name: string } | null }
type Actor = { id: string; name: string; userId: string | null }

@Injectable()
export class AuditAdminService {
  constructor(private readonly prisma: PrismaService) {}

  private getDateRange(from?: string, to?: string) {
    const gte = from ? new Date(from) : undefined
    const lte = to ? new Date(to) : undefined
    if ((gte && Number.isNaN(gte.getTime())) || (lte && Number.isNaN(lte.getTime()))) {
      throw new BadRequestException('Informe datas válidas para o período')
    }
    if (gte && lte && gte > lte) {
      throw new BadRequestException('A data inicial deve ser anterior ou igual à data final')
    }
    return gte || lte ? { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) } : undefined
  }

  /**
   * Muitos registros guardam só o usuário que agiu (`actorUserId`). O nome sai da pessoa ligada a ele na MESMA empresa;
   * sem essa ligação, o autor continua não identificado: nada é presumido.
   */
  private async actorLookup(orgId: string, refs: ActorRef[]) {
    const missing = refs.filter((ref) => !ref.person)
    const personIds = [...new Set(missing.flatMap((ref) => (ref.actorPersonId ? [ref.actorPersonId] : [])))]
    const userIds = [...new Set(missing.flatMap((ref) => (!ref.actorPersonId && ref.actorUserId ? [ref.actorUserId] : [])))]
    const people: Actor[] = personIds.length || userIds.length
      ? await this.prisma.person.findMany({ where: { orgId, OR: [{ id: { in: personIds } }, { userId: { in: userIds } }] }, select: { id: true, name: true, userId: true } })
      : []
    const byId = new Map(people.map((person) => [person.id, person]))
    const byUser = new Map(people.flatMap((person) => (person.userId ? [[person.userId, person] as const] : [])))
    return (ref: ActorRef) => (ref.actorPersonId ? byId.get(ref.actorPersonId) : ref.actorUserId ? byUser.get(ref.actorUserId) : undefined)
  }

  private actorName(ref: ActorRef, actor: Actor | undefined) {
    return ref.person?.name ?? actor?.name ?? (ref.actorPersonId || ref.actorUserId ? 'Ator não identificado' : 'Sistema')
  }

  private async eventFilter(params: AuditEventFilters): Promise<Prisma.AuditEventWhereInput> {
    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')
    const where: Prisma.AuditEventWhereInput = { orgId: params.orgId }

    if (params.entityType) where.entityType = params.entityType
    if (params.entityId) where.entityId = params.entityId
    if (params.action) where.action = params.action
    const dateRange = this.getDateRange(params.from, params.to)
    if (dateRange) where.createdAt = dateRange

    if (params.actorPersonId) {
      const actor = await this.prisma.person.findFirst({ where: { id: params.actorPersonId, orgId: params.orgId }, select: { userId: true } })
      where.OR = [{ actorPersonId: params.actorPersonId }, ...(actor?.userId ? [{ actorPersonId: null, actorUserId: actor.userId }] : [])]
    }

    return where
  }

  async listEvents(params: AuditEventFilters & { page?: number; limit?: number }) {
    const page = Number(params.page) || 1
    const requestedLimit = Number(params.limit) || 50
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(requestedLimit) || requestedLimit < 1) {
      throw new BadRequestException('Página e limite devem ser números inteiros positivos')
    }
    const limit = Math.min(requestedLimit, 100)
    const skip = (page - 1) * limit
    if (!Number.isSafeInteger(skip)) {
      throw new BadRequestException('Página fora do intervalo permitido')
    }
    const where = await this.eventFilter(params)

    const [events, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        include: {
          person: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.auditEvent.count({ where }),
    ])

    const actorOf = await this.actorLookup(params.orgId, events)
    return {
      data: events.map((event) => {
        const actor = actorOf(event)
        return { ...event, actorPersonId: event.actorPersonId ?? actor?.id ?? null, actorName: this.actorName(event, actor) }
      }),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    }
  }

  async exportEvents(params: AuditEventFilters) {
    const events = await this.prisma.auditEvent.findMany({
      where: await this.eventFilter(params),
      select: {
        id: true, createdAt: true, action: true, entityType: true, entityId: true,
        actorPersonId: true, actorUserId: true, person: { select: { name: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_EXPORT_ROWS + 1,
    })
    if (events.length > MAX_EXPORT_ROWS) {
      throw new BadRequestException('O recorte tem mais de 5.000 registros. Reduza o período ou aplique outros filtros.')
    }
    const actorOf = await this.actorLookup(params.orgId, events)
    const rows = events.map(event => [
      event.id, event.createdAt.toISOString(), event.action, event.entityType, event.entityId,
      this.actorName(event, actorOf(event)),
    ].map(csvCell).join(','))
    return {
      csv: ['ID,Data e hora (UTC),Ação,Tipo de entidade,ID da entidade,Ator', ...rows].join('\r\n'),
    }
  }

  async getEventDetail(orgId: string, eventId: string) {
    if (!orgId) throw new BadRequestException('orgId é obrigatório')
    if (!eventId) throw new BadRequestException('eventId é obrigatório')

    const event = await this.prisma.auditEvent.findFirst({
      where: { id: eventId, orgId },
      include: {
        person: { select: { id: true, name: true, email: true } },
      },
    })

    if (!event) {
      return null
    }

    const actor = (await this.actorLookup(orgId, [event]))(event)
    return { ...event, actorPersonId: event.actorPersonId ?? actor?.id ?? null, actorName: this.actorName(event, actor) }
  }

  async getSummary(params: {
    orgId: string
    from?: string
    to?: string
  }) {
    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')

    const where: any = { orgId: params.orgId }

    const dateRange = this.getDateRange(params.from, params.to)
    if (dateRange) where.createdAt = dateRange

    const [byAction, byActor, total] = await Promise.all([
      this.prisma.auditEvent.groupBy({
        by: ['action'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
      this.prisma.auditEvent.groupBy({
        by: ['actorPersonId', 'actorUserId'],
        where,
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
      }),
      this.prisma.auditEvent.count({ where }),
    ])

    // A mesma pessoa pode ter registros com e sem `actorPersonId`: as contagens se somam.
    const actorOf = await this.actorLookup(params.orgId, byActor)
    const totals = new Map<string | null, { actorPersonId: string | null; actorName: string | null; count: number }>()
    for (const item of byActor) {
      const actor = actorOf(item)
      const id = item.actorPersonId ?? actor?.id ?? null
      const known = totals.get(id)
      if (known) known.count += item._count.id
      else totals.set(id, { actorPersonId: id, actorName: actor?.name ?? null, count: item._count.id })
    }

    return {
      total,
      byAction: byAction.map((item) => ({
        action: item.action,
        count: item._count.id,
      })),
      byActor: [...totals.values()].sort((a, b) => b.count - a.count),
    }
  }
}
