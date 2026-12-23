import { createHash } from 'node:crypto'
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { AUDIT_ACTIONS } from '../audit/audit.actions'
import { AppointmentStatus, Prisma } from '@prisma/client'
import { WhatsAppService } from '../whatsapp/whatsapp.service'
import { RiskService } from '../risk/risk.service'
import { AutomationService } from '../automation/automation.service'
import {
  ensureAppointmentTransition,
} from '../common/domain/state-transitions'
import { OutboxService } from '../outbox/outbox.service'
import { NotificationsService } from '../notifications/notifications.service'
import { notificationRoutes } from '@nexogestao/common'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { previewAppointmentSeries } from './appointment-series-preview'
import { AppointmentSeriesPreviewDto, CreateAppointmentSeriesDto, RescheduleAppointmentSeriesDto } from './dto/appointment-series-preview.dto'
import { AVAILABILITY_MESSAGES, assessResponsibleVisits, type AvailabilityReason, type VisitVerdict, verdictReason } from './appointment-availability'


const DEFAULT_DURATION_MIN = 30

function parseISODate(label: string, v?: string): Date | null {
  const s = (v ?? '').trim()
  if (!s) return null
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`${label} inválido (use ISO)`)
  }
  return d
}

function normalizeNotes(v?: string): string | null {
  const s = (v ?? '').trim()
  return s ? s : null
}

function parseExpectedUpdatedAt(value?: string): Date {
  if (!value) {
    throw new BadRequestException({
      code: 'EXPECTED_UPDATED_AT_REQUIRED',
      message: 'expectedUpdatedAt é obrigatório para atualizar agendamento.',
    })
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException('expectedUpdatedAt inválido (use ISO)')
  }
  return parsed
}

function isStatus(v: any): v is AppointmentStatus {
  return (
    v === 'SCHEDULED' ||
    v === 'CONFIRMED' ||
    v === 'CANCELED' ||
    v === 'DONE' ||
    v === 'NO_SHOW'
  )
}

function isTerminalStatus(status: AppointmentStatus): boolean {
  return status === 'CANCELED' || status === 'DONE' || status === 'NO_SHOW'
}

function statusToAction(status: AppointmentStatus): string {
  switch (status) {
    case 'CONFIRMED':
      return 'APPOINTMENT_CONFIRMED'
    case 'CANCELED':
      return 'APPOINTMENT_CANCELLED'
    case 'DONE':
      return 'APPOINTMENT_COMPLETED'
    case 'NO_SHOW':
      return 'APPOINTMENT_CANCELLED'
    case 'SCHEDULED':
    default:
      return 'APPOINTMENT_UPDATED'
  }
}

function addMinutes(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * 60 * 1000)
}

function isOverlapDbViolation(err: any): boolean {
  const msg = String(err?.message ?? '')
  const code = String(err?.code ?? '')
  return (
    code === '23P01' ||
    msg.includes('Appointment_no_overlap_per_org') ||
    msg.toLowerCase().includes('exclusion') ||
    msg.toLowerCase().includes('overlap')
  )
}

function isUniqueConflict(err: any): boolean {
  return err?.code === 'P2002'
}

function buildAppointmentIdempotencyKey(input: {
  orgId: string
  customerId: string
  startsAt: Date
  endsAt: Date
  status: AppointmentStatus
  assignedToPersonId?: string | null
}): string {
  return [
    'appointment-create',
    input.orgId,
    input.customerId,
    input.startsAt.toISOString(),
    input.endsAt.toISOString(),
    input.status,
    input.assignedToPersonId ?? 'unassigned',
    // F2 · Lote 8: janela de 10 minutos. Protege o clique duplo sem impedir remarcar, mais tarde, um horário
    // que foi cancelado (antes a mesma chave devolvia 400 ou o agendamento cancelado).
    `w${Math.floor(Date.now() / 600_000)}`,
  ].join(':')
}

@Injectable()
export class AppointmentsService {
  private readonly logger = new Logger(AppointmentsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
    private readonly whatsapp: WhatsAppService,
    private readonly risk: RiskService,
    private readonly automation: AutomationService,
    private readonly idempotency: IdempotencyService,
    private readonly outbox: OutboxService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  /** F2 · Lote 11: aviso para quem vai atender a visita (atribuição, confirmação ou falta). Nunca quebra a operação. */
  private async notifyAppointmentPerson(orgId: string, actorUserId: string | null, appointment: { id: string; assignedToPersonId?: string | null; startsAt: Date | string; updatedAt?: Date | string; customer?: { name?: string | null } | null }, kind: 'ASSIGNED' | 'CONFIRMED' | 'NO_SHOW') {
    if (!this.notifications || !appointment.assignedToPersonId) return
    const when = new Date(appointment.startsAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
    const who = appointment.customer?.name ? ` com ${appointment.customer.name}` : ''
    const copy = {
      ASSIGNED: { type: 'APPOINTMENT_ASSIGNED', title: 'Visita atribuída a você', message: `Visita${who} em ${when}.` },
      CONFIRMED: { type: 'APPOINTMENT_CONFIRMED', title: 'Visita confirmada', message: `Visita${who} em ${when} foi confirmada.` },
      NO_SHOW: { type: 'APPOINTMENT_NO_SHOW', title: 'Cliente não compareceu', message: `Visita${who} em ${when} ficou como não comparecimento.` },
    }[kind]
    const version = new Date(appointment.updatedAt ?? appointment.startsAt).getTime()
    await this.runSideEffect(`appointment_${kind.toLowerCase()}_notification`, orgId, appointment.id, () => this.notifications!.notifyPerson({
      orgId,
      personId: appointment.assignedToPersonId,
      actorUserId,
      eventKey: `appointment.${kind.toLowerCase()}:${appointment.id}:${appointment.assignedToPersonId}:${version}`,
      ...copy,
      source: 'appointments',
      entityType: 'APPOINTMENT',
      entityId: appointment.id,
      routeHint: notificationRoutes.appointment(appointment.id),
      metadata: { appointmentId: appointment.id },
      occurredAt: new Date(),
    }))
  }

  /**
   * F2 · Lote 8/9: disponibilidade real do responsável para uma ou mais visitas (individual ou série).
   * Jornada semanal com intervalos, ausências e capacidade diária de visitas (contando as visitas do próprio lote
   * no mesmo dia). `db` pode ser a transação que já travou a pessoa, o que torna a capacidade segura contra
   * marcações simultâneas.
   */
  private async assessVisits(db: any, orgId: string, personId: string, visits: Array<{ startsAt: Date; endsAt: Date }>, excludeIds: string[] = []) {
    const assessed = await assessResponsibleVisits(db, orgId, personId, visits, excludeIds)
    if (!assessed) throw new BadRequestException('Responsável inválido para este org')
    return assessed
  }

  /** Recusa ou registra a exceção (ADMIN/MANAGER) para as visitas avaliadas; devolve os motivos aceitos. */
  private resolveAvailability(
    results: VisitVerdict[],
    allowOutsideAvailability: boolean | undefined,
    actorRole: string | null | undefined,
  ): string[] {
    const failures = results.map((r, position) => ({ ...r, position })).filter(r => !r.ok) as Array<{ ok: false; reason: AvailabilityReason; booked?: number; capacity?: number; position: number }>
    if (!failures.length) return []
    const canOverride = (actorRole === 'ADMIN' || actorRole === 'MANAGER') && !failures.some(f => f.reason === 'INACTIVE')
    if (allowOutsideAvailability && canOverride) return [...new Set(failures.map(f => f.reason))]
    const first = failures[0]
    const capacityOnly = failures.every(f => f.reason === 'CAPACITY_REACHED')
    const visitsDetail = results.length > 1 ? { visits: failures.map(f => ({ position: f.position, reason: f.reason })) } : {}
    if (capacityOnly) {
      throw new ConflictException({
        code: 'APPOINTMENT_CAPACITY_REACHED',
        message: results.length > 1
          ? `${failures.length} visita(s) da série passam da capacidade diária do responsável (${first.capacity}).`
          : `O responsável já tem ${first.booked} visita(s) nesse dia; a capacidade diária é ${first.capacity}.`,
        details: { reason: 'CAPACITY_REACHED', booked: first.booked, capacity: first.capacity, canOverride, ...visitsDetail },
      })
    }
    const blocking = failures.find(f => f.reason !== 'CAPACITY_REACHED')!
    const reason = blocking.reason as Exclude<AvailabilityReason, 'CAPACITY_REACHED'>
    throw new ConflictException({
      code: 'APPOINTMENT_OUTSIDE_AVAILABILITY',
      message: results.length > 1 ? `${failures.length} visita(s) da série: ${AVAILABILITY_MESSAGES[reason].charAt(0).toLowerCase()}${AVAILABILITY_MESSAGES[reason].slice(1)}` : AVAILABILITY_MESSAGES[reason],
      details: { reason, canOverride, ...visitsDetail },
    })
  }

  /** Serializa marcações concorrentes do mesmo responsável (mesma trava usada pelas séries). */
  private async lockResponsible(tx: any, orgId: string, personId: string) {
    const rows = await tx.$queryRaw`SELECT id FROM "Person" WHERE id = ${personId} AND "orgId" = ${orgId} FOR NO KEY UPDATE`
    if (!rows?.length) throw new BadRequestException('Responsável inválido para este org')
  }

  private async checkAvailability(params: {
    db?: any
    orgId: string
    personId: string
    startsAt: Date
    endsAt: Date
    allowOutsideAvailability?: boolean
    actorRole?: string | null
    excludeAppointmentId?: string
  }): Promise<string | null> {
    const { results } = await this.assessVisits(params.db ?? this.prisma, params.orgId, params.personId, [{ startsAt: params.startsAt, endsAt: params.endsAt }], params.excludeAppointmentId ? [params.excludeAppointmentId] : [])
    return this.resolveAvailability(results, params.allowOutsideAvailability, params.actorRole)[0] ?? null
  }

  /** Efeito colateral depois do commit: falha vira log estruturado, nunca erro para o usuário. */
  private async runSideEffect(event: string, orgId: string, entityId: string, fn: () => Promise<unknown>) {
    try {
      await fn()
    } catch (error: any) {
      this.logger.warn({ event: `${event}_failed`, orgId, entityId, errorType: error?.name ?? 'Error', errorCode: error?.response?.code ?? error?.code ?? null })
    }
  }

  private async enqueueAppointmentWorkflow(params: {
    orgId: string
    customerId: string
    appointmentId: string
    status: AppointmentStatus
  }) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: params.customerId, orgId: params.orgId },
      select: { id: true, phone: true },
    })
    if (!customer?.phone) return

    const messageTypeByStatus: Partial<Record<AppointmentStatus, any>> = {
      CONFIRMED: 'APPOINTMENT_CONFIRMATION',
      NO_SHOW: 'REMIND_24H',
    }
    const messageType = messageTypeByStatus[params.status]
    if (!messageType) return

    await this.whatsapp.queueMessage({
      orgId: params.orgId,
      customerId: customer.id,
      toPhone: customer.phone,
      entityType: 'APPOINTMENT',
      entityId: params.appointmentId,
      messageType,
      messageKey: `appointment:${params.appointmentId}:${params.status}`,
      renderedText:
        params.status === 'CONFIRMED'
          ? 'Seu agendamento foi confirmado ✅'
          : 'Identificamos ausência no agendamento. Deseja reagendar?',
    })
  }

  /** Mesmas fronteiras inclusivas da lista, sem carregar nomes, telefones ou notas. */
  async countsByStatus(orgId: string, from: unknown, to: unknown) {
    const start = typeof from === 'string' && parseISODate('from', from)
    const end = typeof to === 'string' && parseISODate('to', to)
    // Sete dias civis podem atravessar uma transição de horário de verão.
    if (!orgId || !start || !end || end < start || end.getTime() - start.getTime() > 8 * 86400000) {
      throw new BadRequestException('Intervalo da agenda inválido')
    }
    const rows = await this.prisma.appointment.groupBy({
      by: ['status'],
      where: { orgId, startsAt: { gte: start, lte: end } },
      _count: { _all: true },
    })
    return {
      total: rows.reduce((sum, row) => sum + row._count._all, 0),
      confirmed: rows.find(row => row.status === 'CONFIRMED')?._count._all ?? 0,
      scheduled: rows.find(row => row.status === 'SCHEDULED')?._count._all ?? 0,
    }
  }

  async list(
    orgId: string,
    filters: {
      from?: string
      to?: string
      status?: AppointmentStatus
      customerId?: string
      id?: string
      assignedToPersonId?: string
      page?: number
      limit?: number
      search?: string
    },
  ) {
    if (!orgId) throw new BadRequestException('orgId é obrigatório')
    const from = parseISODate('from', filters.from)
    const to = parseISODate('to', filters.to)

    const page = filters.page == null ? 1 : Number(filters.page)
    const requestedLimit = filters.limit == null ? 20 : Number(filters.limit)
    if (!Number.isSafeInteger(page) || page < 1 || page > 10_000 || !Number.isSafeInteger(requestedLimit) || requestedLimit < 1) {
      throw new BadRequestException('Página e limite devem ser inteiros positivos; página máxima: 10000')
    }
    const limit = Math.min(requestedLimit, 1000)
    const skip = (page - 1) * limit

    const where: Prisma.AppointmentWhereInput = { orgId }

    if (filters.id) where.id = filters.id
    if (filters.customerId) where.customerId = filters.customerId
    if (filters.assignedToPersonId) where.assignedToPersonId = filters.assignedToPersonId

    if (filters.status != null) {
      if (!isStatus(filters.status)) throw new BadRequestException('status inválido')
      where.status = filters.status
    }

    if (from || to) {
      where.startsAt = {}
      if (from) where.startsAt.gte = from
      if (to) where.startsAt.lte = to
    }

    if (filters.search) {
      const s = String(filters.search)
      where.OR = [
        { notes: { contains: s, mode: 'insensitive' } },
        {
          customer: {
            OR: [
              { name: { contains: s, mode: 'insensitive' } },
              { email: { contains: s, mode: 'insensitive' } },
              { phone: { contains: s, mode: 'insensitive' } },
            ],
          },
        },
      ]
    }

    const [items, total] = await Promise.all([
      this.prisma.appointment.findMany({
        where,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        take: limit,
        skip,
        include: {
          assignedTo: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, phone: true } },
        },
      }),
      this.prisma.appointment.count({ where }),
    ])

    return {
      data: items,
      meta: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    }
  }

  async get(orgId: string, id: string) {
    if (!orgId) throw new BadRequestException('orgId é obrigatório')
    if (!id) throw new BadRequestException('id é obrigatório')

    const appt = await this.prisma.appointment.findFirst({
      where: { id, orgId },
      include: {
        assignedTo: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true, phone: true } },
      },
    })
    if (!appt) throw new NotFoundException('Agendamento não encontrado')
    return appt
  }

  async previewSeries(orgId: string, input: AppointmentSeriesPreviewDto) {
    return (await this.planSeries(orgId, input)).visits
  }

  private async planSeries(orgId: string, input: AppointmentSeriesPreviewDto) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId }, select: { timezone: true },
    })
    if (!organization) throw new NotFoundException('Empresa não encontrada')
    const startsAt = parseISODate('startsAt', input.startsAt)
    if (!startsAt) throw new BadRequestException('Informe o início da primeira visita.')
    const endsAt = parseISODate('endsAt', input.endsAt) ?? addMinutes(startsAt, DEFAULT_DURATION_MIN)
    const visits = previewAppointmentSeries(startsAt, endsAt, organization.timezone, input.cadence, input.count)
    const personId = input.assignedToPersonId
    if (!personId) return { timezone: organization.timezone, visits: visits.map(visit => ({ ...visit, conflict: false, availability: null })) }

    const person = await this.prisma.person.findFirst({
      where: { id: personId, orgId }, select: { id: true },
    })
    if (!person) throw new BadRequestException('Responsável inválido para esta empresa.')
    const overlaps = await this.prisma.appointment.findMany({
      where: {
        orgId, assignedToPersonId: personId, status: { not: 'CANCELED' },
        OR: visits.map(visit => ({ startsAt: { lt: visit.endsAt }, endsAt: { gt: visit.startsAt } })),
      },
      select: { startsAt: true, endsAt: true },
    })
    // F2 · Lote 9: a série passa pelas mesmas validações da visita individual (jornada, ausência, capacidade).
    const { results } = await this.assessVisits(this.prisma, orgId, personId, visits)
    const planned = visits.map((visit, index) => {
      const verdict = results[index]
      return {
        ...visit,
        conflict: overlaps.some(existing => existing.startsAt < visit.endsAt && existing.endsAt > visit.startsAt)
          || visits.some(other => other !== visit && other.startsAt < visit.endsAt && other.endsAt > visit.startsAt),
        availability: verdictReason(verdict),
      }
    })
    return { timezone: organization.timezone, visits: planned }
  }

  private async publishSeriesTimeline(
    tx: Prisma.TransactionClient,
    events: Array<{
      orgId: string
      customerId: string
      appointmentId: string
      personId: string | null
      action: 'APPOINTMENT_CREATED' | 'APPOINTMENT_UPDATED' | 'APPOINTMENT_CANCELLED'
      description: string
      metadata: Prisma.InputJsonObject
    }>,
    actorUserId: string | null,
  ) {
    const timeline = await tx.timelineEvent.createManyAndReturn({ data: events })
    for (const event of timeline) {
      await this.outbox.enqueue(tx, {
        orgId: event.orgId,
        eventType: event.action,
        aggregateType: 'Appointment',
        aggregateId: event.appointmentId!,
        actorId: actorUserId,
        idempotencyKey: `appointment-series-timeline:${event.id}`,
        payload: {
          timelineEventId: event.id,
          personId: event.personId,
          description: event.description,
          metadata: event.metadata ?? null,
        },
      })
    }
  }

  async createSeries(
    orgId: string,
    actor: { userId: string | null; personId: string | null; role?: string | null },
    input: CreateAppointmentSeriesDto,
    validateQuota: () => Promise<void>,
  ) {
    const entryKey = input.entryKey.trim()
    if (entryKey.length < 8) throw new BadRequestException('Chave de tentativa inválida.')
    const notes = normalizeNotes(input.notes)
    const payloadHash = createHash('sha256').update(JSON.stringify([
      input.customerId, input.assignedToPersonId ?? null, input.startsAt, input.endsAt ?? null,
      input.cadence, input.count, notes,
    ])).digest('hex')
    const key = { orgId_entryKey: { orgId, entryKey } }
    const select = {
      id: true, payloadHash: true,
      visits: { orderBy: { seriesPosition: 'asc' as const }, select: { id: true } },
    }
    const response = (series: { id: string; payloadHash: string; visits: Array<{ id: string }> }) => {
      if (series.payloadHash !== payloadHash) {
        throw new ConflictException('A chave desta tentativa já foi usada com outros dados.')
      }
      return { seriesId: series.id, visitIds: series.visits.map(visit => visit.id) }
    }
    const saved = await this.prisma.appointmentSeries.findUnique({ where: key, select })
    if (saved) return response(saved)

    await validateQuota()
    const customer = await this.prisma.customer.findFirst({
      where: { id: input.customerId, orgId }, select: { id: true, name: true },
    })
    if (!customer) throw new BadRequestException('Cliente inválido para esta empresa.')
    const { timezone, visits } = await this.planSeries(orgId, input)
    if (visits.some(visit => visit.conflict)) {
      const existing = await this.prisma.appointmentSeries.findUnique({ where: key, select })
      if (existing) return response(existing)
      throw new ConflictException('Uma ou mais visitas conflitam com a agenda do responsável.')
    }

    let availabilityOverrides: string[] = []
    try {
      return await this.prisma.$transaction(async tx => {
        if (input.assignedToPersonId) {
          // Serialize competing series without blocking the foreign key's key-share lock.
          const responsible = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "Person"
            WHERE id = ${input.assignedToPersonId} AND "orgId" = ${orgId}
            FOR NO KEY UPDATE
          `
          if (!responsible.length) throw new BadRequestException('Responsável inválido para esta empresa.')
          const { results } = await this.assessVisits(tx, orgId, input.assignedToPersonId, visits)
          availabilityOverrides = this.resolveAvailability(results, input.allowOutsideAvailability, actor.role)
        }
        const series = await tx.appointmentSeries.create({
          data: { orgId, entryKey, payloadHash, cadence: input.cadence, timezone },
        })
        const created = await tx.appointment.createManyAndReturn({
          data: visits.map(({ startsAt, endsAt }, index) => ({
            orgId, customerId: customer.id, notes,
            assignedToPersonId: input.assignedToPersonId ?? null,
            startsAt, endsAt, seriesId: series.id, seriesPosition: index,
          })),
          select: { id: true, seriesPosition: true, startsAt: true },
        })
        await this.publishSeriesTimeline(tx, created.map(visit => ({
            orgId, customerId: customer.id, appointmentId: visit.id, personId: actor.personId,
            action: 'APPOINTMENT_CREATED', description: `Agendamento criado: ${customer.name}`,
            metadata: { appointmentId: visit.id, customerId: customer.id, seriesId: series.id, scheduledAt: visit.startsAt.toISOString() },
          })), actor.userId)
        await tx.auditEvent.create({
          data: {
            orgId, personId: actor.personId, actorPersonId: actor.personId, actorUserId: actor.userId,
            action: AUDIT_ACTIONS.APPOINTMENT_CREATED, context: 'Série de agendamentos criada',
            entityType: 'APPOINTMENT_SERIES', entityId: series.id,
            metadata: { seriesId: series.id, visitCount: created.length, cadence: input.cadence, ...(availabilityOverrides.length ? { availabilityOverride: availabilityOverrides } : {}) },
          },
        })
        return response({
          id: series.id, payloadHash,
          visits: created.sort((a, b) => (a.seriesPosition ?? 0) - (b.seriesPosition ?? 0)),
        })
      })
    } catch (error) {
      if (isUniqueConflict(error)) {
        const existing = await this.prisma.appointmentSeries.findUnique({ where: key, select })
        if (existing) return response(existing)
      }
      if (isOverlapDbViolation(error)) {
        throw new ConflictException('Uma ou mais visitas conflitam com a agenda do responsável.')
      }
      throw error
    }
  }

  private async lockFollowingVisits(
    tx: Prisma.TransactionClient, orgId: string, id: string, expectedUpdatedAt: Date, now: Date,
  ) {
    const candidate = await tx.appointment.findFirst({
      where: { id, orgId }, select: { seriesId: true },
    })
    if (!candidate?.seriesId) throw new NotFoundException('Visita recorrente não encontrada.')
    const seriesId = candidate.seriesId
    const [series] = await tx.$queryRaw<Array<{ cadence: 'WEEKLY' | 'BIWEEKLY'; timezone: string }>>`
      SELECT cadence, timezone FROM "AppointmentSeries"
      WHERE id = ${seriesId} AND "orgId" = ${orgId} FOR UPDATE
    `
    if (!series) throw new NotFoundException('Série não encontrada.')
    const anchor = await tx.appointment.findFirst({
      where: { id, orgId, seriesId, startsAt: { gte: now }, status: { in: ['SCHEDULED', 'CONFIRMED'] } },
    })
    if (!anchor || anchor.seriesPosition === null || anchor.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
      throw new ConflictException('A visita foi alterada ou encerrada. Recarregue a agenda.')
    }
    const position = anchor.seriesPosition
    const visits = await tx.appointment.findMany({
      where: {
        orgId, seriesId, seriesPosition: { gte: position }, startsAt: { gte: now },
        status: { in: ['SCHEDULED', 'CONFIRMED'] },
      },
      orderBy: { seriesPosition: 'asc' },
    })
    if (!visits.some(visit => visit.id === id)) {
      throw new ConflictException('A visita foi alterada ou encerrada. Recarregue a agenda.')
    }
    return { seriesId, series, position, visits }
  }

  async cancelSeries(
    orgId: string,
    id: string,
    actor: { userId: string | null; personId: string | null; role?: string | null },
    version: string,
  ) {
    const expectedUpdatedAt = parseExpectedUpdatedAt(version)
    return this.prisma.$transaction(async tx => {
      const { seriesId, visits } = await this.lockFollowingVisits(tx, orgId, id, expectedUpdatedAt, new Date())
      for (const visit of visits) {
        const changed = await tx.appointment.updateMany({
          where: { id: visit.id, orgId, status: visit.status, updatedAt: visit.id === id ? expectedUpdatedAt : visit.updatedAt },
          data: { status: 'CANCELED' },
        })
        if (changed.count !== 1) throw new ConflictException('Uma visita mudou. Recarregue a agenda.')
      }

      const visitIds = visits.map(visit => visit.id)
      await this.publishSeriesTimeline(tx, visits.map(visit => ({
        orgId, customerId: visit.customerId, appointmentId: visit.id, personId: actor.personId,
        action: 'APPOINTMENT_CANCELLED', description: 'Visita cancelada em série',
        metadata: {
          seriesId, appointmentId: visit.id, customerId: visit.customerId,
          scheduledAt: visit.startsAt.toISOString(), previousStatus: visit.status, nextStatus: 'CANCELED',
        },
      })), actor.userId)
      await tx.auditEvent.create({
        data: {
          orgId, personId: actor.personId, actorPersonId: actor.personId, actorUserId: actor.userId,
          action: AUDIT_ACTIONS.APPOINTMENT_UPDATED, context: 'Próximas visitas canceladas',
          entityType: 'APPOINTMENT_SERIES', entityId: seriesId,
          metadata: { seriesId, visitIds },
        },
      })
      return { seriesId, visitIds }
    })
  }

  async rescheduleSeries(
    orgId: string,
    id: string,
    actor: { userId: string | null; personId: string | null; role?: string | null },
    input: RescheduleAppointmentSeriesDto,
  ) {
    const now = new Date()
    const startsAt = parseISODate('startsAt', input.startsAt)
    const endsAt = parseISODate('endsAt', input.endsAt)
    const expectedUpdatedAt = parseExpectedUpdatedAt(input.expectedUpdatedAt)
    if (!startsAt || !endsAt || endsAt <= startsAt || startsAt < now) {
      throw new BadRequestException('Informe um novo horário futuro e uma duração válida.')
    }

    try {
      return await this.prisma.$transaction(async tx => {
        const { seriesId, series, position, visits } = await this.lockFollowingVisits(tx, orgId, id, expectedUpdatedAt, now)
        const span = (visits.at(-1)?.seriesPosition ?? position) - position + 1
        const dates = span === 1 ? [{ startsAt, endsAt }]
          : previewAppointmentSeries(startsAt, endsAt, series.timezone, series.cadence, span)

        const responsibleIds = [...new Set(visits.flatMap(visit => visit.assignedToPersonId ? [visit.assignedToPersonId] : []))].sort()
        for (const personId of responsibleIds) {
          await tx.$queryRaw`SELECT id FROM "Person" WHERE id = ${personId} AND "orgId" = ${orgId} FOR NO KEY UPDATE`
        }
        // F2 · Lote 9: as novas datas passam pelas validações da visita individual, sem contar as próprias visitas.
        let availabilityOverrides: string[] = []
        for (const personId of responsibleIds) {
          const own = visits.filter(visit => visit.assignedToPersonId === personId)
          const { results } = await this.assessVisits(tx, orgId, personId, own.map(visit => dates[visit.seriesPosition! - position]), visits.map(visit => visit.id))
          availabilityOverrides = [...new Set([...availabilityOverrides, ...this.resolveAvailability(results, input.allowOutsideAvailability, actor.role)])]
        }

        // Remove the old intervals from the exclusion constraint within this transaction.
        // Each visit retains its assigned person when its final interval is written.
        for (const visit of visits) {
          const result = await tx.appointment.updateMany({
            where: { id: visit.id, orgId, updatedAt: visit.id === id ? expectedUpdatedAt : visit.updatedAt },
            data: { assignedToPersonId: null },
          })
          if (result.count !== 1) throw new ConflictException('Uma visita mudou. Recarregue a agenda.')
        }
        for (const visit of visits) {
          const date = dates[visit.seriesPosition! - position]
          await tx.appointment.update({
            where: { id: visit.id },
            data: { ...date, assignedToPersonId: visit.assignedToPersonId },
          })
        }

        await this.publishSeriesTimeline(tx, visits.map(visit => ({
            orgId, customerId: visit.customerId, appointmentId: visit.id, personId: actor.personId,
            action: 'APPOINTMENT_UPDATED', description: 'Visita reagendada em série',
            metadata: {
              seriesId,
              appointmentId: visit.id,
              customerId: visit.customerId,
              previousStartsAt: visit.startsAt.toISOString(),
              scheduledAt: dates[visit.seriesPosition! - position].startsAt.toISOString(),
            },
          })), actor.userId)
        await tx.auditEvent.create({
          data: {
            orgId, personId: actor.personId, actorPersonId: actor.personId, actorUserId: actor.userId,
            action: AUDIT_ACTIONS.APPOINTMENT_UPDATED, context: 'Próximas visitas reagendadas',
            entityType: 'APPOINTMENT_SERIES', entityId: seriesId,
            metadata: { seriesId, visitIds: visits.map(visit => visit.id), ...(availabilityOverrides.length ? { availabilityOverride: availabilityOverrides } : {}) },
          },
        })
        return { seriesId, visitIds: visits.map(visit => visit.id) }
      })
    } catch (error) {
      if (isOverlapDbViolation(error)) {
        throw new ConflictException('Uma ou mais visitas conflitam com a agenda do responsável.')
      }
      throw error
    }
  }

  async create(params: {
    orgId: string
    createdBy: string | null
    personId: string | null
    customerId: string
    assignedToPersonId?: string
    startsAt: string
    endsAt?: string
    status?: AppointmentStatus
    notes?: string
    idempotencyKey?: string | null
    allowOutsideAvailability?: boolean
    actorRole?: string | null
  }) {
    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')
    if (!params.customerId) throw new BadRequestException('customerId é obrigatório')

    const startsAt = parseISODate('startsAt', params.startsAt)
    if (!startsAt) throw new BadRequestException('startsAt é obrigatório')

    const endsAtParsed = parseISODate('endsAt', params.endsAt)
    const endsAt = endsAtParsed ?? addMinutes(startsAt, DEFAULT_DURATION_MIN)

    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new BadRequestException('endsAt não pode ser antes/igual a startsAt')
    }

    let status: AppointmentStatus = 'SCHEDULED'
    if (params.status != null) {
      if (!isStatus(params.status)) throw new BadRequestException('status inválido')
      if (isTerminalStatus(params.status)) {
        throw new BadRequestException(
          `Não é permitido criar agendamento em estado terminal (${params.status})`,
        )
      }
      status = params.status
    }

    const notes = normalizeNotes(params.notes)

    const customer = await this.prisma.customer.findFirst({
      where: { id: params.customerId, orgId: params.orgId },
      select: { id: true, name: true },
    })
    if (!customer) throw new BadRequestException('Cliente inválido para este org')
    if (params.assignedToPersonId) {
      const responsible = await this.prisma.person.findFirst({
        where: { id: params.assignedToPersonId, orgId: params.orgId },
        select: { id: true },
      })
      if (!responsible) throw new BadRequestException('Responsável inválido para este org')
    }
    let idempotencyKey =
      params.idempotencyKey?.trim() ||
      buildAppointmentIdempotencyKey({
      orgId: params.orgId,
      customerId: params.customerId,
      startsAt,
      endsAt,
      status,
      assignedToPersonId: params.assignedToPersonId,
    })

    // F2 · Lote 8: a chave derivada (sem chave do cliente) não pode devolver um agendamento já cancelado:
    // remarcar o mesmo horário depois do cancelamento gera um novo agendamento.
    // F2 · Lote 13 (revisão Codex): a nova chave é estável (deriva do agendamento cancelado, não de um UUID), para a
    // repetição da recriação recuperar a confirmação em vez de criar outra visita. Cancelada de novo, segue a cadeia.
    if (!params.idempotencyKey?.trim()) {
      for (let hop = 0; hop < 20; hop += 1) {
        const prior = await this.prisma.appointment.findFirst({ where: { orgId: params.orgId, idempotencyKey }, select: { id: true, status: true } })
        if (prior?.status !== 'CANCELED') break
        idempotencyKey = `${idempotencyKey}:after-cancel:${prior.id}`
      }
    }

    const idem = await this.idempotency.begin({
      orgId: params.orgId,
      scope: 'appointments.create',
      idempotencyKey,
      payload: {
        customerId: params.customerId,
        assignedToPersonId: params.assignedToPersonId ?? null,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        status,
        notes,
      },
    })
    if (idem.mode === 'replay') {
      return idem.response as any
    }

    // F2 · Lote 13 (revisão Codex): a disponibilidade é conferida depois do replay. Antes, repetir uma criação que
    // ocupou a última vaga recebia CAPACITY_REACHED (contava o próprio agendamento) em vez da confirmação gravada.
    const availabilityOverride = params.assignedToPersonId
      ? await this.checkAvailability({ orgId: params.orgId, personId: params.assignedToPersonId, startsAt, endsAt, allowOutsideAvailability: params.allowOutsideAvailability, actorRole: params.actorRole })
        .catch(async (error: any) => { await this.idempotency.fail(idem.recordId, error?.code); throw error })
      : null

    try {
      const created = await this.prisma.$transaction(async (tx: any) => {
        // F2 · Lote 9: com a pessoa travada, a capacidade é reconferida; duas marcações simultâneas na última
        // vaga não passam juntas (a pré-checagem acima só dá a resposta rápida).
        if (params.assignedToPersonId) {
          await this.lockResponsible(tx, params.orgId, params.assignedToPersonId)
          await this.checkAvailability({ db: tx, orgId: params.orgId, personId: params.assignedToPersonId, startsAt, endsAt, allowOutsideAvailability: params.allowOutsideAvailability, actorRole: params.actorRole })
        }
        return tx.appointment.create({
          data: {
            orgId: params.orgId,
            customerId: params.customerId,
            assignedToPersonId: params.assignedToPersonId ?? null,
            idempotencyKey,
            startsAt,
            endsAt,
            status,
            notes,
          },
          include: {
            assignedTo: { select: { id: true, name: true } },
            customer: { select: { id: true, name: true, phone: true } },
          },
        })
      }) as any

      const context = `Agendamento criado: ${created.customer.name}`

      await this.timeline.log({
        orgId: params.orgId,
        personId: params.personId,
        action: 'APPOINTMENT_CREATED',
        description: context,
        customerId: created.customerId,
        appointmentId: created.id,
        metadata: {
          appointmentId: created.id,
          customerId: created.customerId,
          responsibleId: params.assignedToPersonId ?? null,
          scheduledAt: created.startsAt,
          previousStatus: null,
          nextStatus: created.status,
        },
      })

      await this.notifyAppointmentPerson(params.orgId, params.createdBy, created, 'ASSIGNED')

      await this.runSideEffect('appointment_created_automation', params.orgId, created.id, () => this.automation.executeTrigger({
        orgId: params.orgId,
        trigger: 'APPOINTMENT_CREATED',
        payload: {
          appointmentId: created.id,
          customerId: created.customerId,
          customerPhone: created.customer?.phone ?? null,
          startsAt: created.startsAt,
          status: created.status,
          entityId: created.id,
        },
      }))

      await this.audit.log({
        orgId: params.orgId,
        action: AUDIT_ACTIONS.APPOINTMENT_CREATED,
        actorUserId: params.createdBy,
        actorPersonId: params.personId,
        personId: params.personId,
        entityType: 'APPOINTMENT',
        entityId: created.id,
        context,
        metadata: {
          appointmentId: created.id,
          customerId: created.customerId,
          startsAt: created.startsAt,
          endsAt: created.endsAt,
          status: created.status,
          notes: created.notes,
          ...(availabilityOverride ? { availabilityOverride } : {}),
        },
      })

      await this.idempotency.complete(idem.recordId, created)
      return created
    } catch (e: any) {
      if (isUniqueConflict(e)) {
        const existing = await this.prisma.appointment.findFirst({
          where: { orgId: params.orgId, idempotencyKey },
          include: {
            assignedTo: { select: { id: true, name: true } },
            customer: { select: { id: true, name: true, phone: true } },
          },
        })
        if (existing) {
          await this.idempotency.complete(idem.recordId, existing)
          return existing as any
        }
      }

      if (isOverlapDbViolation(e)) {
        const context = `Conflito de horário bloqueado (DB) (cliente: ${customer.name})`

        await this.timeline.log({
          orgId: params.orgId,
          personId: params.personId,
          action: 'APPOINTMENT_CONFLICT_BLOCKED',
          description: context,
          customerId: params.customerId,
          metadata: {
            actorUserId: params.createdBy,
            actorPersonId: params.personId,
            createdBy: params.createdBy,
            attempted: { startsAt, endsAt, status },
          },
        })

        await this.audit.log({
          orgId: params.orgId,
          action: AUDIT_ACTIONS.APPOINTMENT_CONFLICT_BLOCKED,
          actorUserId: params.createdBy,
          actorPersonId: params.personId,
          personId: params.personId,
          entityType: 'APPOINTMENT',
          entityId: null,
          context,
          metadata: {
            customerId: params.customerId,
            attempted: { startsAt, endsAt, status },
          },
        })

        throw new ConflictException('Conflito de horário: já existe um agendamento nesse intervalo')
      }
      await this.idempotency.fail(idem.recordId, e?.code)
      throw e
    }
  }

  async update(params: {
    orgId: string
    updatedBy: string | null
    personId: string | null
    id: string
    data: {
      startsAt?: string
      endsAt?: string
      status?: AppointmentStatus
      notes?: string
      assignedToPersonId?: string | null
      expectedUpdatedAt?: string
      allowOutsideAvailability?: boolean
    }
    actorRole?: string | null
  }) {
    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')
    if (!params.id) throw new BadRequestException('id é obrigatório')

    const before = await this.prisma.appointment.findFirst({
      where: { id: params.id, orgId: params.orgId },
      include: {
        customer: { select: { id: true, name: true } },
      },
    })
    if (!before) throw new NotFoundException('Agendamento não encontrado')
    if (isTerminalStatus(before.status)) {
      throw new BadRequestException(
        `Agendamento em estado terminal (${before.status}) não pode ser alterado`,
      )
    }

    const data: any = {}

    if (params.data.startsAt) {
      data.startsAt = parseISODate('startsAt', params.data.startsAt)
    }
    if (params.data.endsAt) {
      data.endsAt = parseISODate('endsAt', params.data.endsAt)
    }
    if (params.data.status) {
      if (!isStatus(params.data.status)) throw new BadRequestException('status inválido')
      ensureAppointmentTransition(before.status, params.data.status)
      data.status = params.data.status
    }
    if (params.data.notes !== undefined) {
      data.notes = normalizeNotes(params.data.notes)
    }
    if (params.data.assignedToPersonId !== undefined) {
      if (params.data.assignedToPersonId) {
        const responsible = await this.prisma.person.findFirst({
          where: { id: params.data.assignedToPersonId, orgId: params.orgId },
          select: { id: true },
        })
        if (!responsible) throw new BadRequestException('Responsável inválido para este org')
      }
      data.assignedToPersonId = params.data.assignedToPersonId || null
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Nenhum campo para atualizar')
    }

    // F2 · Lote 8: o intervalo final (valores novos ou atuais) precisa continuar válido no reagendamento.
    const nextStartsAt: Date = data.startsAt ?? before.startsAt
    const nextEndsAt: Date = data.endsAt ?? before.endsAt
    if (nextEndsAt.getTime() <= nextStartsAt.getTime()) {
      throw new BadRequestException({ code: 'APPOINTMENT_INVALID_INTERVAL', message: 'O término precisa ser depois do início.' })
    }
    const nextAssignee = data.assignedToPersonId !== undefined ? data.assignedToPersonId : before.assignedToPersonId
    const nextStatus: AppointmentStatus = data.status ?? before.status
    const placementChanged = data.startsAt !== undefined || data.endsAt !== undefined || (data.assignedToPersonId !== undefined && data.assignedToPersonId !== before.assignedToPersonId)
    const availabilityOverride = nextAssignee && placementChanged && !isTerminalStatus(nextStatus)
      ? await this.checkAvailability({ orgId: params.orgId, personId: nextAssignee, startsAt: nextStartsAt, endsAt: nextEndsAt, allowOutsideAvailability: params.data.allowOutsideAvailability, actorRole: params.actorRole, excludeAppointmentId: before.id })
      : null

    try {
      const expectedUpdatedAt = parseExpectedUpdatedAt(params.data.expectedUpdatedAt)

      const needsCheck = Boolean(nextAssignee && placementChanged && !isTerminalStatus(nextStatus))
      const updatedInPlace = await this.prisma.$transaction(async (tx: any) => {
        // F2 · Lote 9: mesma trava e reconferência da criação para remarcações simultâneas.
        if (needsCheck) {
          await this.lockResponsible(tx, params.orgId, nextAssignee!)
          await this.checkAvailability({ db: tx, orgId: params.orgId, personId: nextAssignee!, startsAt: nextStartsAt, endsAt: nextEndsAt, allowOutsideAvailability: params.data.allowOutsideAvailability, actorRole: params.actorRole, excludeAppointmentId: before.id })
        }
        return tx.appointment.updateMany({
          where: {
            id: params.id,
            orgId: params.orgId,
            updatedAt: expectedUpdatedAt,
          },
          data,
        })
      })

      if (updatedInPlace.count !== 1) {
        const latest = await this.prisma.appointment.findFirst({
          where: { id: params.id, orgId: params.orgId },
          include: {
            customer: { select: { id: true, name: true, phone: true } },
          },
        })
        if (!latest) throw new NotFoundException('Agendamento não encontrado')
        throw new ConflictException({
          code: 'APPOINTMENT_CONCURRENT_MODIFICATION',
          message:
            'Agendamento foi alterado por outra operação. Recarregue antes de salvar.',
          details: {
            appointmentId: latest.id,
            currentStatus: latest.status,
            currentUpdatedAt: latest.updatedAt,
          },
        })
      }

      const updated = await this.prisma.appointment.findFirst({
        where: { id: params.id, orgId: params.orgId },
        include: {
          assignedTo: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true, phone: true } },
        },
      })
      if (!updated) throw new NotFoundException('Agendamento não encontrado')

      const context = `Agendamento atualizado: ${updated.customer.name}`

      await this.timeline.log({
        orgId: params.orgId,
        personId: params.personId,
        action: statusToAction(updated.status),
        description: context,
        customerId: updated.customerId,
        appointmentId: updated.id,
        metadata: {
          appointmentId: updated.id,
          customerId: updated.customerId,
          responsibleId: updated.assignedToPersonId ?? null,
          scheduledAt: updated.startsAt,
          previousStatus: before.status,
          nextStatus: updated.status,
        },
      })

      if (updated.assignedToPersonId && updated.assignedToPersonId !== before.assignedToPersonId) {
        await this.notifyAppointmentPerson(params.orgId, params.updatedBy, updated, 'ASSIGNED')
      } else if (data.status && data.status !== before.status && (updated.status === 'CONFIRMED' || updated.status === 'NO_SHOW')) {
        await this.notifyAppointmentPerson(params.orgId, params.updatedBy, updated, updated.status as 'CONFIRMED' | 'NO_SHOW')
      }

      if (data.status && data.status !== before.status) {
        // F2 · Lote 8: a mudança já foi gravada; WhatsApp ou automação indisponível não devolvem erro.
        await this.runSideEffect('appointment_whatsapp_enqueue', params.orgId, updated.id, () => this.enqueueAppointmentWorkflow({
          orgId: params.orgId,
          customerId: updated.customerId,
          appointmentId: updated.id,
          status: updated.status,
        }))

        await this.runSideEffect('appointment_status_automation', params.orgId, updated.id, () => this.automation.executeTrigger({
          orgId: params.orgId,
          trigger: 'APPOINTMENT_STATUS_CHANGED',
          payload: {
            appointmentId: updated.id,
            customerId: updated.customerId,
            customerPhone: updated.customer?.phone ?? null,
            startsAt: updated.startsAt,
            status: updated.status,
            entityId: updated.id,
            beforeStatus: before.status,
          },
        }))
      }

      await this.audit.log({
        orgId: params.orgId,
        action: AUDIT_ACTIONS.APPOINTMENT_UPDATED,
        actorUserId: params.updatedBy,
        actorPersonId: params.personId,
        personId: params.personId,
        entityType: 'APPOINTMENT',
        entityId: updated.id,
        context,
        metadata: {
          appointmentId: updated.id,
          before: {
            startsAt: before.startsAt,
            endsAt: before.endsAt,
            status: before.status,
            notes: before.notes,
            assignedToPersonId: before.assignedToPersonId,
          },
          after: {
            startsAt: updated.startsAt,
            endsAt: updated.endsAt,
            status: updated.status,
            notes: updated.notes,
            assignedToPersonId: updated.assignedToPersonId,
          },
          patch: data,
          ...(availabilityOverride ? { availabilityOverride } : {}),
        },
      })

      return updated
    } catch (e: any) {
      if (isOverlapDbViolation(e)) {
        throw new ConflictException('Conflito de horário: já existe um agendamento nesse intervalo')
      }
      throw e
    }
  }
}
