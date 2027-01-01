import { actorSession } from '../auth/actor-session'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { PeopleService } from './people.service'
import { PeopleOperationalSummaryService } from './people-operational-summary.service'
import { PersonAvailabilityExceptionsService } from './person-availability-exceptions.service'
import { ResponsibilityTransferService } from './responsibility-transfer.service'
import { AppointmentsService } from '../appointments/appointments.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { OutboxService } from '../outbox/outbox.service'

/**
 * F2 · Lote 9 — Equipe com PostgreSQL isolado: séries com as validações da visita individual, capacidade segura
 * contra marcações simultâneas, transferência de responsabilidades (sem perder nada, com rastro), desligamento
 * bloqueado com visitas futuras, ausência sobre visitas já marcadas, trabalho sem responsável e isolamento.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.TEAM_OPERATIONS_TEST_DATABASE_URL === url ? describe : describe.skip)('Team operations with isolated PostgreSQL (F2 · Lote 9)', () => {
  jest.setTimeout(90000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const ctx = { requestId: 'l9', correlationId: 'l9' } as any
  const timeline = new TimelineService(db as any, ctx, { dispatchTimelineEvent: async () => {} } as any)
  const audit = new AuditService(db as any)
  const idempotency = new IdempotencyService(db as any, ctx, { increment: () => {} } as any)
  const off = async () => { throw new Error('indisponível') }
  const agenda = new AppointmentsService(db as any, timeline, audit, { queueMessage: off } as any, {} as any, idempotency, new OutboxService(ctx))
  const people = new PeopleService(db as any, audit, timeline)
  const summary = new PeopleOperationalSummaryService(db as any)
  const absences = new PersonAvailabilityExceptionsService(db as any)
  const transfers = new ResponsibilityTransferService(db as any)
  const org = uuid(), foreign = uuid()
  let customer: any, ana: any, bia: any, caio: any, admin: any, otherAdmin: any, actor: any
  // Próxima segunda-feira em São Paulo: as visitas são sempre futuras, em qualquer dia de execução. Jornada seg–sex 08–12 e 13–18.
  const today = new Date(`${new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })}T12:00:00.000Z`)
  const day = (afterMonday: number) => new Date(today.getTime() + (8 - (today.getUTCDay() || 7) + afterMonday) * 86_400_000).toISOString().slice(0, 10)
  const at = (hhmm: string, afterMonday = 0) => new Date(`${day(afterMonday)}T${hhmm}:00.000-03:00`).toISOString()
  const schedule = { version: 1, days: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, intervals: weekday <= 5 ? [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1080 }] : [] })) }
  const book = (personId: string | undefined, s: string, e: string, extra: any = {}) =>
    agenda.create({ orgId: org, createdBy: null, personId: null, customerId: customer.id, assignedToPersonId: personId, startsAt: s, endsAt: e, ...extra })
  const series = (personId: string, s: string, e: string, extra: any = {}, role = 'STAFF') =>
    agenda.createSeries(org, { userId: null, personId: null, role }, { customerId: customer.id, assignedToPersonId: personId, startsAt: s, endsAt: e, cadence: 'WEEKLY', count: 3, entryKey: 'series-' + uuid(), ...extra } as any, async () => {})

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map(id => ({ id, name: 'Equipe', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    customer = await db.customer.create({ data: { orgId: org, name: 'Cliente equipe', phone: '11955552222' } })
    ana = await db.person.create({ data: { orgId: org, name: 'Ana', role: 'STAFF', weeklyWorkSchedule: schedule } })
    bia = await db.person.create({ data: { orgId: org, name: 'Bia', role: 'STAFF', weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 2 } })
    caio = await db.person.create({ data: { orgId: org, name: 'Caio', role: 'STAFF', weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 1 } })
    const adminPerson = await db.person.create({ data: { orgId: org, name: 'Admin', role: 'ADMIN' } })
    admin = await db.user.create({ data: { orgId: org, role: 'ADMIN', active: true, email: `a-${uuid()}@exemplo.invalid`, person: { connect: { id: adminPerson.id } } } as any })
    actor = actorSession({ sub: admin.id, personId: adminPerson.id, orgId: org, sessionVersion: 0, exp: 4_102_444_800 })
    const otherAdminPerson = await db.person.create({ data: { orgId: org, name: 'Admin 2', role: 'ADMIN' } })
    otherAdmin = await db.user.create({ data: { orgId: org, role: 'ADMIN', active: true, email: `b-${uuid()}@exemplo.invalid`, person: { connect: { id: otherAdminPerson.id } } } as any })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['operationalOutboxEvent', 'idempotencyRecord', 'timelineEvent', 'auditEvent', 'serviceOrder', 'appointment', 'appointmentSeries', 'personAvailabilityException'])
      await (db as any)[model].deleteMany({ where })
    await db.user.deleteMany({ where })
    await db.person.deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('applies the individual validations to recurring series, with an audited manager exception', async () => {
    await expect(series(ana.id, at('19:00'), at('20:00'))).rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_OUTSIDE_AVAILABILITY', details: expect.objectContaining({ reason: 'OFF_HOURS', visits: expect.any(Array) }) }) })
    await db.personAvailabilityException.create({ data: { orgId: org, personId: ana.id, startsAt: new Date(at('13:00', 7)), endsAt: new Date(at('18:00', 7)) } })
    const preview = await agenda.previewSeries(org, { assignedToPersonId: ana.id, startsAt: at('14:00'), endsAt: at('15:00'), cadence: 'WEEKLY', count: 3 } as any)
    expect(preview.map(v => v.availability)).toEqual([null, 'ABSENCE', null])
    await expect(series(ana.id, at('14:00'), at('15:00'))).rejects.toMatchObject({ response: expect.objectContaining({ details: expect.objectContaining({ reason: 'ABSENCE', visits: [{ position: 1, reason: 'ABSENCE' }] }) }) })
    await expect(series(ana.id, at('14:00'), at('15:00'), { allowOutsideAvailability: true }, 'STAFF')).rejects.toMatchObject({ status: 409 })
    const accepted = await series(ana.id, at('14:00'), at('15:00'), { allowOutsideAvailability: true }, 'MANAGER')
    const event = await db.auditEvent.findFirst({ where: { orgId: org, entityId: accepted.seriesId } })
    expect((event?.metadata as any)?.availabilityOverride).toEqual(['ABSENCE'])
    expect(await db.appointment.count({ where: { orgId: org, seriesId: accepted.seriesId } })).toBe(3)
  })

  it('never lets simultaneous bookings pass the daily capacity', async () => {
    const results = await Promise.allSettled([book(caio.id, at('09:00'), at('10:00')), book(caio.id, at('10:30'), at('11:30')), book(caio.id, at('13:00'), at('14:00'))])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(r => r.status === 'rejected').every(r => (r as any).reason?.response?.code === 'APPOINTMENT_CAPACITY_REACHED')).toBe(true)
    expect(await db.appointment.count({ where: { orgId: org, assignedToPersonId: caio.id, status: { not: 'CANCELED' } } })).toBe(1)
  })

  it('lists visits already booked inside a new absence and counts them in the team summary', async () => {
    await book(bia.id, at('15:00', 1), at('16:00', 1))
    const created: any = await absences.create(bia.id, org, { startsAt: at('14:00', 1), endsAt: at('17:00', 1), reason: 'Treinamento' })
    expect(created.affectedAppointments).toHaveLength(1)
    await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: 'Sem responsável', dueDate: new Date(Date.now() - 86400000) } })
    await book(undefined, at('19:00', 1), at('20:00', 1))
    const result: any = await summary.getSummary(org, new Date())
    expect(result.unassigned).toMatchObject({ serviceOrders: 1, overdueServiceOrders: 1, appointments: 1 })
    expect(result.people.find((p: any) => p.personId === bia.id).appointmentsInAbsenceCount).toBe(1)
  })

  it('transfers responsibilities without losing work and with full traceability', async () => {
    const os1 = await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: 'O.S. da Bia', assignedToPersonId: bia.id, status: 'ASSIGNED' } })
    await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: 'Concluída', assignedToPersonId: bia.id, status: 'DONE' } })
    await book(bia.id, at('09:00', 2), at('10:00', 2))
    await book(caio.id, at('09:00', 3), at('10:00', 3)) // Caio cheio nesse dia
    await book(bia.id, at('09:00', 3), at('10:00', 3))
    // Bia não pode ser desligada com pendências (inclusive só visitas).
    await expect(people.deactivatePerson(bia.id, org, actor)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PERSON_HAS_PENDING_RESPONSIBILITIES' }) })
    const preview: any = await transfers.preview(org, bia.id, caio.id)
    expect(preview.serviceOrders.map((o: any) => o.id)).toEqual([os1.id])
    expect(preview.appointments.map((a: any) => a.blockedReason)).toEqual([null, null, 'CONFLICT'])
    await expect(transfers.transfer({ orgId: org, fromPersonId: bia.id, targetPersonId: caio.id, actorUserId: admin.id, actorPersonId: null })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RESPONSIBILITY_TRANSFER_BLOCKED' }) })
    expect(await db.serviceOrder.count({ where: { orgId: org, assignedToPersonId: caio.id } })).toBe(0) // nada mudou
    const result = await transfers.transfer({ orgId: org, fromPersonId: bia.id, targetPersonId: caio.id, unassignConflicts: true, actorUserId: admin.id, actorPersonId: null })
    expect(result.moved).toMatchObject({ serviceOrders: 1, appointments: 2, unassignedAppointments: 1, skipped: 0 })
    expect(await db.serviceOrder.findFirstOrThrow({ where: { id: os1.id } })).toMatchObject({ assignedToPersonId: caio.id, status: 'ASSIGNED' })
    expect(await db.serviceOrder.count({ where: { orgId: org, assignedToPersonId: bia.id, status: 'DONE' } })).toBe(1) // histórico fica
    expect(await db.appointment.count({ where: { orgId: org, assignedToPersonId: bia.id, status: { in: ['SCHEDULED', 'CONFIRMED'] }, endsAt: { gt: new Date() } } })).toBe(0)
    expect(await db.timelineEvent.count({ where: { orgId: org, action: 'RESPONSIBILITY_TRANSFERRED' } })).toBe(4)
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'RESPONSIBILITIES_TRANSFERRED', entityId: bia.id } })).toBe(1)
    // Agora o desligamento passa.
    await expect(people.deactivatePerson(bia.id, org, actor)).resolves.toMatchObject({ ok: true })
  })

  it('F2 · Lote 13: a visita em conflito não ocupa a vaga de outra que cabe no destino (revisão Codex)', async () => {
    const dani = await db.person.create({ data: { orgId: org, name: 'Dani', role: 'STAFF', weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 2 } })
    const edu = await db.person.create({ data: { orgId: org, name: 'Edu', role: 'STAFF', weeklyWorkSchedule: schedule } })
    await book(dani.id, at('10:00', 4), at('11:00', 4)) // 1 de 2 vagas
    await book(edu.id, at('10:00', 4), at('11:00', 4)) // conflita com a da Dani
    const fits = await book(edu.id, at('14:00', 4), at('15:00', 4)) // cabe na vaga que resta
    const preview: any = await transfers.preview(org, edu.id, dani.id)
    expect(preview.appointments.map((a: any) => a.blockedReason)).toEqual(['CONFLICT', null])
    const result = await transfers.transfer({ orgId: org, fromPersonId: edu.id, targetPersonId: dani.id, unassignConflicts: true, actorUserId: admin.id, actorPersonId: null })
    expect(result.moved).toMatchObject({ appointments: 1, unassignedAppointments: 1 })
    expect(await db.appointment.findFirstOrThrow({ where: { id: (fits as any).id } })).toMatchObject({ assignedToPersonId: dani.id })
  })

  it('keeps simultaneous transfers and edits consistent', async () => {
    const orders = await Promise.all([1, 2, 3].map(n => db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: `Ana ${n}`, assignedToPersonId: ana.id, status: 'OPEN' } })))
    const [a, b] = await Promise.allSettled([
      transfers.transfer({ orgId: org, fromPersonId: ana.id, targetPersonId: caio.id, unassignConflicts: true, actorUserId: admin.id, actorPersonId: null }),
      transfers.transfer({ orgId: org, fromPersonId: ana.id, targetPersonId: null, unassignConflicts: true, actorUserId: otherAdmin.id, actorPersonId: null }),
    ])
    expect([a.status, b.status]).toEqual(['fulfilled', 'fulfilled'])
    const owners = await db.serviceOrder.findMany({ where: { id: { in: orders.map(o => o.id) } }, select: { assignedToPersonId: true } })
    expect(new Set(owners.map(o => o.assignedToPersonId)).size).toBe(1) // todas com um só destino, nenhuma presa à Ana
    expect(owners.every(o => o.assignedToPersonId !== ana.id)).toBe(true)
    const movedTotal = [a, b].reduce((sum, r: any) => sum + r.value.moved.serviceOrders, 0)
    expect(movedTotal).toBe(3) // cada O.S. mudou uma única vez
  })

  it('reopens an assigned O.S. left without responsible, never one in progress (approved 23/12)', async () => {
    const assigned = await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: 'Atribuída', assignedToPersonId: caio.id, status: 'ASSIGNED' } })
    const running = await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: 'Em execução', assignedToPersonId: caio.id, status: 'IN_PROGRESS' } })
    await transfers.transfer({ orgId: org, fromPersonId: caio.id, targetPersonId: null, unassignConflicts: true, actorUserId: admin.id, actorPersonId: null })
    expect(await db.serviceOrder.findFirstOrThrow({ where: { id: assigned.id } })).toMatchObject({ assignedToPersonId: null, status: 'OPEN' })
    expect(await db.serviceOrder.findFirstOrThrow({ where: { id: running.id } })).toMatchObject({ assignedToPersonId: null, status: 'IN_PROGRESS' })
    const event = await db.timelineEvent.findFirstOrThrow({ where: { orgId: org, serviceOrderId: assigned.id, action: 'RESPONSIBILITY_TRANSFERRED' } })
    expect(event.metadata).toMatchObject({ previousStatus: 'ASSIGNED', nextStatus: 'OPEN' })
  })

  it('shows the team summary to managers without administrative or personal data (approved 23/12)', async () => {
    const { presentSummaryForManager } = await import('./people-operational-summary.service')
    const full: any = await summary.getSummary(org, new Date())
    const manager: any = presentSummaryForManager(full)
    expect(manager.people.length).toBe(full.people.length)
    for (const person of manager.people) {
      expect(person.workloadNotes).toBeNull()
      expect(person.risk).toMatchObject({ riskScore: null, operationalRiskScore: null, riskReasons: [] })
      expect(person.nextAvailabilityException?.reason ?? null).toBeNull()
    }
  })

  it('keeps companies apart', async () => {
    await expect(transfers.preview(foreign, caio.id, null)).rejects.toMatchObject({ status: 404 })
    await expect(transfers.transfer({ orgId: org, fromPersonId: caio.id, targetPersonId: uuid(), actorUserId: admin.id, actorPersonId: null })).rejects.toMatchObject({ status: 404 })
    await expect(people.findWithContext(caio.id, foreign)).rejects.toMatchObject({ status: 404 })
  })
})
