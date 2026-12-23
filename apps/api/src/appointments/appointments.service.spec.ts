import { BadRequestException } from '@nestjs/common'
import { AppointmentsService } from './appointments.service'

function withTx(prisma: any) {
  // F2 · Lote 9: criação e remarcação rodam numa transação que trava o responsável.
  prisma.$transaction ??= jest.fn(async (cb: any) => cb(prisma))
  prisma.$queryRaw ??= jest.fn().mockResolvedValue([{ id: 'resp-1' }])
  return prisma
}

function buildService(prisma: any) {
  withTx(prisma)
  return new AppointmentsService(
    prisma,
    { log: jest.fn() } as any,
    { log: jest.fn() } as any,
    { queueMessage: jest.fn() } as any,
    {} as any,
    { executeTrigger: jest.fn() } as any,
    {
      begin: jest.fn().mockResolvedValue({ mode: 'execute', recordId: 'idem-1' }),
      complete: jest.fn(),
      fail: jest.fn(),
    } as any,
    {} as any,
  )
}

const baseAppointment = {
  id: 'apt-1',
  orgId: 'org-1',
  customerId: 'c-1',
  assignedToPersonId: 'resp-1',
  startsAt: new Date('2026-05-01T10:00:00Z'),
  endsAt: new Date('2026-05-01T10:30:00Z'),
  status: 'SCHEDULED',
  notes: null,
  updatedAt: new Date('2026-05-01T09:00:00Z'),
  customer: { id: 'c-1', name: 'Cliente', phone: null },
  assignedTo: { id: 'resp-1', name: 'Responsável' },
}

describe('AppointmentsService series preview', () => {
  it('reports only collisions for the responsible person within this company', async () => {
    const prisma = {
      organization: { findUnique: jest.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }) },
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'responsible', active: true, weeklyWorkSchedule: null, dailyAppointmentCapacity: null }) },
      personAvailabilityException: { findMany: jest.fn().mockResolvedValue([]) },
      appointment: { findMany: jest.fn().mockResolvedValue([
        { startsAt: new Date('2026-12-05T12:15:00Z'), endsAt: new Date('2026-12-05T13:00:00Z') },
      ]) },
    }
    const service = buildService(prisma)
    const visits = await service.previewSeries('org-1', {
      startsAt: '2026-11-28T12:00:00Z', assignedToPersonId: 'responsible', cadence: 'WEEKLY', count: 2,
    })
    expect(visits.map(visit => visit.conflict)).toEqual([false, true])
    expect(visits.map(visit => visit.availability)).toEqual([null, null])
    expect(prisma.appointment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ orgId: 'org-1', assignedToPersonId: 'responsible', status: { not: 'CANCELED' } }),
    }))
    prisma.person.findFirst.mockResolvedValue(null)
    await expect(service.previewSeries('org-1', {
      startsAt: '2026-11-28T12:00:00Z', assignedToPersonId: 'foreign', cadence: 'WEEKLY', count: 2,
    })).rejects.toBeInstanceOf(BadRequestException)
  })
})

describe('AppointmentsService assignee persistence', () => {
  it('bloqueia create com responsável de outra org', async () => {
    const prisma: any = {
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Cliente' }) },
      person: { findFirst: jest.fn().mockResolvedValue(null) },
    }
    const service = buildService(prisma)

    await expect(
      service.create({
        orgId: 'org-1',
        createdBy: 'u-1',
        personId: 'p-1',
        customerId: 'c-1',
        assignedToPersonId: 'resp-2',
        startsAt: '2026-05-01T10:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException)
  })

  it('persiste e retorna responsável no create', async () => {
    const prisma: any = {
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Cliente' }) },
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'resp-1', active: true, weeklyWorkSchedule: null }) },
      organization: { findUnique: jest.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }) },
      personAvailabilityException: { findMany: jest.fn().mockResolvedValue([]) },
      appointment: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(baseAppointment) },
    }
    const service = buildService(prisma)

    const created = await service.create({
      orgId: 'org-1',
      createdBy: 'u-1',
      personId: 'p-1',
      customerId: 'c-1',
      assignedToPersonId: 'resp-1',
      startsAt: '2026-05-01T10:00:00Z',
    })

    expect(prisma.appointment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ assignedToPersonId: 'resp-1' }),
        include: expect.objectContaining({ assignedTo: expect.any(Object) }),
      }),
    )
    expect(created.assignedToPersonId).toBe('resp-1')
  })

  it('aplica filtro server-side por responsável mantendo escopo do tenant', async () => {
    const prisma: any = {
      appointment: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    }
    const service = buildService(prisma)

    await service.list('org-1', { assignedToPersonId: 'resp-1' })

    expect(prisma.appointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: 'org-1', assignedToPersonId: 'resp-1' },
        include: expect.objectContaining({ assignedTo: expect.any(Object) }),
      }),
    )
    expect(prisma.appointment.count).toHaveBeenCalledWith({
      where: { orgId: 'org-1', assignedToPersonId: 'resp-1' },
    })
  })

  it('edita responsável e permite removê-lo', async () => {
    const updated = { ...baseAppointment, assignedToPersonId: null, assignedTo: null }
    const prisma: any = {
      appointment: {
        findFirst: jest.fn().mockResolvedValueOnce(baseAppointment).mockResolvedValueOnce(updated),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    }
    const service = buildService(prisma)

    const result = await service.update({
      orgId: 'org-1',
      updatedBy: 'u-1',
      personId: 'p-1',
      id: 'apt-1',
      data: { assignedToPersonId: null, expectedUpdatedAt: '2026-05-01T09:00:00Z' },
    })

    expect(prisma.appointment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'apt-1', orgId: 'org-1' }),
        data: { assignedToPersonId: null },
      }),
    )
    expect(result.assignedToPersonId).toBeNull()
  })

  it('bloqueia troca para responsável de outra org', async () => {
    const prisma: any = {
      appointment: { findFirst: jest.fn().mockResolvedValue(baseAppointment) },
      person: { findFirst: jest.fn().mockResolvedValue(null) },
    }
    const service = buildService(prisma)

    await expect(
      service.update({
        orgId: 'org-1',
        updatedBy: 'u-1',
        personId: 'p-1',
        id: 'apt-1',
        data: { assignedToPersonId: 'resp-other-org', expectedUpdatedAt: '2026-05-01T09:00:00Z' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException)
  })
  it('emite APPOINTMENT_CANCELLED ao cancelar agendamento', async () => {
    const updated = { ...baseAppointment, status: 'CANCELED' }
    const timeline = { log: jest.fn() }
    const prisma: any = {
      appointment: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(baseAppointment)
          .mockResolvedValueOnce(updated),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1', phone: null }) },
    }
    const service = new AppointmentsService(
      withTx(prisma),
      timeline as any,
      { log: jest.fn() } as any,
      { queueMessage: jest.fn() } as any,
      {} as any,
      { executeTrigger: jest.fn() } as any,
      {
        begin: jest.fn().mockResolvedValue({ mode: 'execute', recordId: 'idem-1' }),
        complete: jest.fn(),
        fail: jest.fn(),
      } as any,
      {} as any,
    )

    await service.update({
      orgId: 'org-1',
      updatedBy: 'u-1',
      personId: 'p-1',
      id: 'apt-1',
      data: { status: 'CANCELED', expectedUpdatedAt: baseAppointment.updatedAt.toISOString() },
    })

    expect(timeline.log).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        action: 'APPOINTMENT_CANCELLED',
        appointmentId: 'apt-1',
        customerId: 'c-1',
      }),
    )
  })

})


describe('AppointmentsService availability and side effects (F2 · Lote 8)', () => {
  // Seg–sex 08:00–12:00 e 13:00–18:00 (São Paulo). 2026-05-04 é segunda-feira.
  const schedule = { version: 1, days: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, intervals: weekday <= 5 ? [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1080 }] : [] })) }
  const prismaWith = (overrides: any = {}) => ({
    customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1', name: 'Cliente' }) },
    person: { findFirst: jest.fn().mockResolvedValue({ id: 'resp-1', active: true, weeklyWorkSchedule: schedule }) },
    organization: { findUnique: jest.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }) },
    personAvailabilityException: { findMany: jest.fn().mockResolvedValue([]) },
    appointment: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(baseAppointment) },
    ...overrides,
  })
  const create = (service: any, startsAt: string, endsAt: string, extra: any = {}) => service.create({
    orgId: 'org-1', createdBy: 'u-1', personId: 'p-1', customerId: 'c-1', assignedToPersonId: 'resp-1', startsAt, endsAt, ...extra,
  })

  it.each([
    ['fora da jornada', '2026-05-04T22:00:00Z', '2026-05-04T23:00:00Z', 'OFF_HOURS'],
    ['no intervalo de almoço', '2026-05-04T15:15:00Z', '2026-05-04T15:45:00Z', 'OFF_HOURS'],
    ['no domingo', '2026-05-03T13:00:00Z', '2026-05-03T14:00:00Z', 'OFF_HOURS'],
  ])('recusa marcar %s', async (_label, startsAt, endsAt, reason) => {
    const prisma = prismaWith()
    await expect(create(buildService(prisma), startsAt, endsAt)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_OUTSIDE_AVAILABILITY', details: expect.objectContaining({ reason }) }) })
    expect(prisma.appointment.create).not.toHaveBeenCalled()
  })

  it('recusa durante ausência e aceita dentro da jornada', async () => {
    const absent = prismaWith({ personAvailabilityException: { findMany: jest.fn().mockResolvedValue([{ startsAt: new Date('2026-05-04T17:00:00Z'), endsAt: new Date('2026-05-04T19:00:00Z') }]) } })
    await expect(create(buildService(absent), '2026-05-04T17:30:00Z', '2026-05-04T18:30:00Z')).rejects.toMatchObject({ response: expect.objectContaining({ details: expect.objectContaining({ reason: 'ABSENCE' }) }) })
    const ok = prismaWith()
    await expect(create(buildService(ok), '2026-05-04T12:00:00Z', '2026-05-04T13:00:00Z')).resolves.toBe(baseAppointment)
  })

  it('aceita a exceção confirmada por MANAGER, mas não por STAFF nem para pessoa inativa', async () => {
    await expect(create(buildService(prismaWith()), '2026-05-04T22:00:00Z', '2026-05-04T23:00:00Z', { allowOutsideAvailability: true, actorRole: 'STAFF' })).rejects.toMatchObject({ status: 409 })
    const manager = prismaWith()
    await expect(create(buildService(manager), '2026-05-04T22:00:00Z', '2026-05-04T23:00:00Z', { allowOutsideAvailability: true, actorRole: 'MANAGER' })).resolves.toBe(baseAppointment)
    const inactive = prismaWith({ person: { findFirst: jest.fn().mockResolvedValue({ id: 'resp-1', active: false, weeklyWorkSchedule: schedule }) } })
    await expect(create(buildService(inactive), '2026-05-04T12:00:00Z', '2026-05-04T13:00:00Z', { allowOutsideAvailability: true, actorRole: 'ADMIN' })).rejects.toMatchObject({ response: expect.objectContaining({ details: expect.objectContaining({ reason: 'INACTIVE' }) }) })
  })

  it('sem jornada configurada não restringe (comportamento anterior)', async () => {
    const prisma = prismaWith({ person: { findFirst: jest.fn().mockResolvedValue({ id: 'resp-1', active: true, weeklyWorkSchedule: null }) } })
    await expect(create(buildService(prisma), '2026-05-04T22:00:00Z', '2026-05-04T23:00:00Z')).resolves.toBe(baseAppointment)
  })

  it('respeita a capacidade diária de visitas do responsável', async () => {
    const full = prismaWith({
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'resp-1', active: true, weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 2 }) },
      appointment: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(baseAppointment), count: jest.fn().mockResolvedValue(2) },
    })
    await expect(create(buildService(full), '2026-05-04T12:00:00Z', '2026-05-04T13:00:00Z')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_CAPACITY_REACHED' }) })
    expect(full.appointment.count).toHaveBeenCalledWith({ where: expect.objectContaining({ orgId: 'org-1', assignedToPersonId: 'resp-1', status: { not: 'CANCELED' } }) })
    full.appointment.count.mockResolvedValue(1)
    await expect(create(buildService(full), '2026-05-04T12:00:00Z', '2026-05-04T13:00:00Z')).resolves.toBe(baseAppointment)
  })

  it('F2 · Lote 13: repetir a criação que ocupou a última vaga devolve a confirmação gravada', async () => {
    const full = prismaWith({
      person: { findFirst: jest.fn().mockResolvedValue({ id: 'resp-1', active: true, weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 1 }) },
      appointment: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(), count: jest.fn().mockResolvedValue(1) },
    })
    const service: any = buildService(full)
    service.idempotency.begin.mockResolvedValue({ mode: 'replay', response: baseAppointment })
    await expect(create(service, '2026-05-04T12:00:00Z', '2026-05-04T13:00:00Z', { idempotencyKey: 'mesma-chave' })).resolves.toBe(baseAppointment)
    expect(full.appointment.count).not.toHaveBeenCalled()
    // Nova criação (sem replay) na agenda cheia continua recusada, e a chave é liberada.
    service.idempotency.begin.mockResolvedValue({ mode: 'execute', recordId: 'idem-2' })
    await expect(create(service, '2026-05-04T12:00:00Z', '2026-05-04T13:00:00Z', { idempotencyKey: 'outra-chave' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_CAPACITY_REACHED' }) })
    expect(service.idempotency.fail).toHaveBeenCalledWith('idem-2', undefined)
    expect(full.appointment.create).not.toHaveBeenCalled()
  })

  it('recusa reagendar com término antes do início', async () => {
    const prisma: any = prismaWith({ appointment: { findFirst: jest.fn().mockResolvedValue(baseAppointment), updateMany: jest.fn() } })
    await expect(buildService(prisma).update({ orgId: 'org-1', updatedBy: 'u-1', personId: 'p-1', id: 'apt-1', data: { startsAt: '2026-05-01T11:00:00Z', expectedUpdatedAt: '2026-05-01T09:00:00Z' } }))
      .rejects.toMatchObject({ response: expect.objectContaining({ code: 'APPOINTMENT_INVALID_INTERVAL' }) })
    expect(prisma.appointment.updateMany).not.toHaveBeenCalled()
  })

  it('confirma a visita mesmo com WhatsApp desativado', async () => {
    const confirmed = { ...baseAppointment, status: 'CONFIRMED', customer: { id: 'c-1', name: 'Cliente', phone: '11999990000' } }
    const prisma: any = prismaWith({
      appointment: { findFirst: jest.fn().mockResolvedValueOnce(baseAppointment).mockResolvedValue(confirmed), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'c-1', phone: '11999990000' }) },
    })
    const service = buildService(prisma)
    ;(service as any).whatsapp.queueMessage = jest.fn().mockRejectedValue(Object.assign(new Error('off'), { response: { code: 'WHATSAPP_DISABLED' } }))
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined)
    await expect(service.update({ orgId: 'org-1', updatedBy: 'u-1', personId: 'p-1', id: 'apt-1', data: { status: 'CONFIRMED', expectedUpdatedAt: '2026-05-01T09:00:00Z' } as any })).resolves.toMatchObject({ status: 'CONFIRMED' })
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'appointment_whatsapp_enqueue_failed', errorCode: 'WHATSAPP_DISABLED' }))
  })
})


describe('AppointmentsService recurring series availability (F2 · Lote 9)', () => {
  const schedule = { version: 1, days: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, intervals: weekday <= 5 ? [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1080 }] : [] })) }
  const prisma = () => ({
    organization: { findUnique: jest.fn().mockResolvedValue({ timezone: 'America/Sao_Paulo' }) },
    person: { findFirst: jest.fn().mockResolvedValue({ id: 'resp-1', active: true, weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 1 }) },
    personAvailabilityException: { findMany: jest.fn().mockResolvedValue([{ startsAt: new Date('2026-05-11T17:00:00Z'), endsAt: new Date('2026-05-11T20:00:00Z') }]) },
    appointment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
  })
  it('marca na prévia cada visita fora da jornada, na ausência ou acima da capacidade', async () => {
    const db = prisma()
    // Segundas 14:00–15:00 (SP): 04/05 livre, 11/05 na ausência, 18/05 livre.
    const visits = await buildService(db).previewSeries('org-1', { startsAt: '2026-05-04T17:00:00Z', endsAt: '2026-05-04T18:00:00Z', assignedToPersonId: 'resp-1', cadence: 'WEEKLY', count: 3 })
    expect(visits.map(v => v.availability)).toEqual([null, 'ABSENCE', null])
    db.appointment.count.mockResolvedValue(1)
    const full = await buildService(db).previewSeries('org-1', { startsAt: '2026-05-04T12:00:00Z', endsAt: '2026-05-04T13:00:00Z', assignedToPersonId: 'resp-1', cadence: 'WEEKLY', count: 2 })
    expect(full.map(v => v.availability)).toEqual(['CAPACITY_REACHED', 'CAPACITY_REACHED'])
    const night = await buildService(prisma()).previewSeries('org-1', { startsAt: '2026-05-04T23:00:00Z', endsAt: '2026-05-05T00:00:00Z', assignedToPersonId: 'resp-1', cadence: 'WEEKLY', count: 2 })
    expect(night.map(v => v.availability)).toEqual(['OFF_HOURS', 'OFF_HOURS'])
  })
})
