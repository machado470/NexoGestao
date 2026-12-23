import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { ServiceOrdersService } from './service-orders.service'
import { AppointmentsService } from '../appointments/appointments.service'
import { FinanceService } from '../finance/finance.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { OutboxService } from '../outbox/outbox.service'

/**
 * F2 · Lote 8 — O.S. e Agenda com PostgreSQL isolado: disponibilidade real (jornada, ausência, capacidade),
 * conflito por responsável, remarcação de horário cancelado, ciclo completo da O.S. com campos antes ignorados,
 * visita vinculada acompanhando a O.S., materiais liberados no encerramento, cobrança com vencimento futuro e
 * notificações indisponíveis sem quebrar a operação.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.OS_AGENDA_TEST_DATABASE_URL === url ? describe : describe.skip)('O.S. and Agenda with isolated PostgreSQL (F2 · Lote 8)', () => {
  jest.setTimeout(90000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const ctx = { requestId: 'l8', correlationId: 'l8' } as any
  const metrics = { increment: () => {} } as any
  const timeline = new TimelineService(db as any, ctx, { dispatchTimelineEvent: async () => {} } as any)
  const audit = new AuditService(db as any)
  const idempotency = new IdempotencyService(db as any, ctx, metrics)
  const disabled = async () => { throw Object.assign(new Error('WhatsApp desativado'), { response: { code: 'WHATSAPP_DISABLED' } }) }
  const whatsapp = { enqueueMessage: disabled, queueMessage: disabled } as any
  const automation = { executeTrigger: async () => { throw new Error('automação indisponível') } } as any
  const finance = new FinanceService(db as any, whatsapp, timeline, { track: async () => {} } as any, ctx, idempotency, metrics, audit, new OutboxService(ctx))
  const orders = new ServiceOrdersService(db as any, timeline, audit, { syncAndLogStateChange: async () => {} } as any, finance, automation,
    { createNotification: async () => {} } as any, { completeOnboardingStep: async () => {} } as any, whatsapp, { track: async () => {} } as any,
    idempotency, new OutboxService(ctx), {} as any)
  const agenda = new AppointmentsService(db as any, timeline, audit, whatsapp, {} as any, automation, idempotency, new OutboxService(ctx))
  const org = uuid(), foreign = uuid()
  let customer: any, tech: any, helper: any, part: any
  // 2027-01-04 é segunda-feira. Jornada seg–sex 08–12 e 13–18 (São Paulo, UTC−3).
  const at = (hhmm: string, date = '2027-01-04') => new Date(`${date}T${hhmm}:00.000-03:00`).toISOString()
  const schedule = { version: 1, days: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, intervals: weekday <= 5 ? [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1080 }] : [] })) }
  const book = (personId: string | undefined, startsAt: string, endsAt: string, extra: any = {}) =>
    agenda.create({ orgId: org, createdBy: null, personId: null, customerId: customer.id, assignedToPersonId: personId, startsAt, endsAt, ...extra })
  const patchOrder = async (id: string, data: any) => {
    const cur = await db.serviceOrder.findFirstOrThrow({ where: { id, orgId: org } })
    return orders.update({ orgId: org, updatedBy: null, personId: null, id, data: { ...data, expectedUpdatedAt: cur.updatedAt.toISOString() } })
  }
  const patchVisit = async (id: string, data: any, actorRole = 'STAFF') => {
    const cur = await db.appointment.findFirstOrThrow({ where: { id, orgId: org } })
    return agenda.update({ orgId: org, updatedBy: null, personId: null, id, data: { ...data, expectedUpdatedAt: cur.updatedAt.toISOString() }, actorRole })
  }

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map(id => ({ id, name: 'Agenda', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    customer = await db.customer.create({ data: { orgId: org, name: 'Cliente agenda', phone: '11955551111' } })
    tech = await db.person.create({ data: { orgId: org, name: 'Técnica', role: 'STAFF', weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 3 } })
    helper = await db.person.create({ data: { orgId: org, name: 'Auxiliar', role: 'STAFF', weeklyWorkSchedule: schedule } })
    await db.personAvailabilityException.create({ data: { orgId: org, personId: tech.id, startsAt: new Date(at('14:00')), endsAt: new Date(at('16:00')), reason: 'Consulta' } })
    part = await db.inventoryProduct.create({ data: { orgId: org, sku: 'F1', name: 'Filtro', currency: 'BRL', kind: 'SIMPLE', onHand: 10 } })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['operationalOutboxEvent', 'idempotencyRecord', 'timelineEvent', 'auditEvent', 'stockMovement', 'stockReservation', 'financialReceiptEntry', 'payment', 'charge', 'serviceOrder', 'appointment', 'personAvailabilityException', 'inventoryProduct', 'person', 'customer'])
      await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('books only inside real availability and keeps the per-responsible conflict', async () => {
    const ok: any = await book(tech.id, at('09:00'), at('10:00'))
    expect(ok.assignedToPersonId).toBe(tech.id)
    await expect(book(tech.id, at('09:30'), at('10:30'))).rejects.toMatchObject({ status: 409 }) // conflito no banco
    await expect(book(helper.id, at('09:30'), at('10:30'))).resolves.toBeTruthy() // outra pessoa, mesmo horário
    for (const [s, e, reason] of [['14:30', '15:30', 'ABSENCE'], ['19:00', '20:00', 'OFF_HOURS'], ['12:15', '12:45', 'OFF_HOURS']])
      await expect(book(tech.id, at(s), at(e))).rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_OUTSIDE_AVAILABILITY', details: expect.objectContaining({ reason }) }) })
    await expect(book(tech.id, at('09:00', '2027-01-09'), at('10:00', '2027-01-09'))).rejects.toMatchObject({ response: expect.objectContaining({ details: expect.objectContaining({ reason: 'OFF_HOURS' }) }) }) // sábado
    await expect(book(undefined, at('19:00'), at('20:00'))).resolves.toBeTruthy() // sem responsável: fila de triagem
    const override: any = await book(tech.id, at('19:00'), at('20:00'), { allowOutsideAvailability: true, actorRole: 'MANAGER' })
    const event = await db.auditEvent.findFirst({ where: { orgId: org, entityId: override.id, action: { contains: 'APPOINTMENT' } }, orderBy: { createdAt: 'desc' } })
    expect((event?.metadata as any)?.availabilityOverride).toBe('OFF_HOURS')
  })

  it('enforces daily capacity, valid intervals and rebooking of a canceled slot', async () => {
    // Técnica já tem 2 visitas no dia (09:00 e a exceção das 19:00); capacidade 3.
    const third: any = await book(tech.id, at('10:30'), at('11:00'))
    await expect(book(tech.id, at('11:00'), at('11:30'))).rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_CAPACITY_REACHED' }) })
    await expect(patchVisit(third.id, { endsAt: at('10:00') })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_INVALID_INTERVAL' }) })
    await patchVisit(third.id, { status: 'CANCELED' })
    const again: any = await book(tech.id, at('10:30'), at('11:00')) // mesmo horário, mesmo cliente, depois do cancelamento
    expect(again.id).not.toBe(third.id)
    // F2 · Lote 13 (revisão Codex): repetir a recriação (resposta perdida) recupera a mesma visita, sem criar outra.
    expect(((await book(tech.id, at('10:30'), at('11:00'))) as any).id).toBe(again.id)
    await expect(patchVisit(again.id, { startsAt: at('14:15'), endsAt: at('14:45') })).rejects.toMatchObject({ response: expect.objectContaining({ details: expect.objectContaining({ reason: 'ABSENCE' }) }) })
    await expect(patchVisit(again.id, { startsAt: at('16:30'), endsAt: at('17:00') })).resolves.toMatchObject({ status: 'SCHEDULED' }) // reagendada sem contar a si mesma na capacidade
  })

  it('confirms visits even with WhatsApp and automation unavailable', async () => {
    const visit: any = await book(helper.id, at('11:00'), at('12:00'))
    await expect(patchVisit(visit.id, { status: 'CONFIRMED' })).resolves.toMatchObject({ status: 'CONFIRMED' })
  })

  it('runs the O.S. from opening to charge, keeping history, materials and the linked visit in step', async () => {
    const visit: any = await book(helper.id, at('13:00'), at('14:00'))
    const created: any = await orders.create({ orgId: org, createdBy: null, personId: null, customerId: customer.id, title: 'Troca de filtro', assignedToPersonId: helper.id, amountCents: 18000, appointmentId: visit.id } as any)
    const id = created.id ?? created.serviceOrder?.id
    await patchOrder(id, { priority: 5, dueDate: at('17:00', '2027-01-06') })
    let row = await db.serviceOrder.findFirstOrThrow({ where: { id } })
    expect(row.priority).toBe(5)
    expect(row.dueDate?.toISOString()).toBe(at('17:00', '2027-01-06'))
    await patchOrder(id, { status: 'ASSIGNED' })
    await patchOrder(id, { status: 'IN_PROGRESS' })
    row = await db.serviceOrder.findFirstOrThrow({ where: { id } })
    expect(row.startedAt).not.toBeNull()
    // Peças: uma consumida, uma esquecida — a esquecida volta ao estoque no encerramento (regra existente).
    await db.stockReservation.create({ data: { orgId: org, productId: part.id, serviceOrderId: id, quantity: 2, entryKey: uuid(), actorUserId: uuid() } })
    await db.inventoryProduct.update({ where: { id: part.id }, data: { reservedQuantity: { increment: 2 } } })
    await patchOrder(id, { status: 'DONE', outcomeSummary: 'Filtro trocado e testado' })
    row = await db.serviceOrder.findFirstOrThrow({ where: { id } })
    expect(row).toMatchObject({ status: 'DONE', outcomeSummary: 'Filtro trocado e testado' })
    expect(row.finishedAt).not.toBeNull()
    expect((await db.appointment.findFirstOrThrow({ where: { id: visit.id } })).status).toBe('DONE')
    expect((await db.inventoryProduct.findFirstOrThrow({ where: { id: part.id } })).reservedQuantity).toBe(0)
    const charge = await db.charge.findFirstOrThrow({ where: { orgId: org, serviceOrderId: id } })
    expect(charge.amountCents).toBe(18000)
    expect(charge.dueDate.getTime()).toBeGreaterThan(Date.now()) // não nasce vencida
    const actions = (await db.timelineEvent.findMany({ where: { orgId: org, serviceOrderId: id }, select: { action: true } })).map(e => e.action)
    expect(actions).toEqual(expect.arrayContaining(['SERVICE_ORDER_COMPLETED']))
    // Repetir a conclusão não duplica a cobrança.
    await orders.update({ orgId: org, updatedBy: null, personId: null, id, data: { status: 'DONE', expectedUpdatedAt: row.updatedAt.toISOString() } }).catch(() => undefined)
    expect(await db.charge.count({ where: { orgId: org, serviceOrderId: id } })).toBe(1)
  })

  it('cancels with a reason, frees the visit slot and the reserved parts', async () => {
    const visit: any = await book(helper.id, at('16:00'), at('17:00'))
    const created: any = await orders.create({ orgId: org, createdBy: null, personId: null, customerId: customer.id, title: 'Instalação', assignedToPersonId: helper.id, appointmentId: visit.id } as any)
    const id = created.id ?? created.serviceOrder?.id
    await db.stockReservation.create({ data: { orgId: org, productId: part.id, serviceOrderId: id, quantity: 3, entryKey: uuid(), actorUserId: uuid() } })
    await db.inventoryProduct.update({ where: { id: part.id }, data: { reservedQuantity: { increment: 3 } } })
    await expect(patchOrder(id, { status: 'CANCELED' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SERVICE_ORDER_CANCELLATION_REASON_REQUIRED' }) })
    await patchOrder(id, { status: 'CANCELED', cancellationReason: 'Cliente desistiu' })
    expect(await db.serviceOrder.findFirstOrThrow({ where: { id } })).toMatchObject({ status: 'CANCELED', cancellationReason: 'Cliente desistiu' })
    expect((await db.appointment.findFirstOrThrow({ where: { id: visit.id } })).status).toBe('CANCELED')
    expect((await db.inventoryProduct.findFirstOrThrow({ where: { id: part.id } })).reservedQuantity).toBe(0)
    await expect(book(helper.id, at('16:00'), at('17:00'))).resolves.toBeTruthy() // horário liberado
  })

  it('reopens an assigned O.S. whose responsible is removed, keeping the history (approved 23/12)', async () => {
    const created: any = await orders.create({ orgId: org, createdBy: null, personId: null, customerId: customer.id, title: 'Reabrir', assignedToPersonId: helper.id } as any)
    const id = created.id ?? created.serviceOrder?.id
    await patchOrder(id, { status: 'ASSIGNED' })
    await patchOrder(id, { assignedToPersonId: null })
    expect(await db.serviceOrder.findFirstOrThrow({ where: { id } })).toMatchObject({ status: 'OPEN', assignedToPersonId: null })
    const history = await db.timelineEvent.findMany({ where: { orgId: org, serviceOrderId: id }, orderBy: { createdAt: 'asc' } })
    expect(history.map(e => (e.metadata as any)?.nextStatus).filter(Boolean)).toEqual(expect.arrayContaining(['ASSIGNED', 'OPEN']))
    await patchOrder(id, { assignedToPersonId: helper.id, status: 'ASSIGNED' })
    await patchOrder(id, { status: 'IN_PROGRESS' })
    await patchOrder(id, { assignedToPersonId: null })
    expect(await db.serviceOrder.findFirstOrThrow({ where: { id } })).toMatchObject({ status: 'IN_PROGRESS', assignedToPersonId: null })
  })

  it('keeps companies apart', async () => {
    const visit = await db.appointment.findFirstOrThrow({ where: { orgId: org } })
    await expect(agenda.update({ orgId: foreign, updatedBy: null, personId: null, id: visit.id, data: { status: 'CANCELED', expectedUpdatedAt: visit.updatedAt.toISOString() } })).rejects.toMatchObject({ status: 404 })
    await expect(agenda.create({ orgId: foreign, createdBy: null, personId: null, customerId: customer.id, startsAt: at('09:00'), endsAt: at('10:00') })).rejects.toMatchObject({ status: 400 })
  })
})
