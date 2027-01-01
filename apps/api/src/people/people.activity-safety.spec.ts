import { BadRequestException } from '@nestjs/common'
import { actorSession } from '../auth/actor-session'
import { PeopleService } from './people.service'

const actor = actorSession({ sub: 'actor', orgId: 'org', personId: 'actor-person', sessionVersion: 0, exp: 4_102_444_800 })

describe('People activity safety', () => {
  const stamp = new Date('2026-11-09T00:00:00Z')
  let tx: any, service: PeopleService, timeline: any
  beforeEach(() => {
    tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      person: {
        findFirst: jest.fn().mockResolvedValue({ id: 'person', orgId: 'org', active: true, updatedAt: stamp }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      serviceOrder: { count: jest.fn().mockResolvedValue(0) },
      appointment: { count: jest.fn().mockResolvedValue(0) },
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'admin' }), count: jest.fn().mockResolvedValue(1) },
      auditEvent: { create: jest.fn().mockResolvedValue({}), findFirst: jest.fn().mockResolvedValue(null) },
      subscription: { findUnique: jest.fn().mockResolvedValue(null) },
      $executeRaw: jest.fn(),
    }
    timeline = { logInTransaction: jest.fn().mockResolvedValue({ id: 'event-1' }), dispatchPersistedEventWebhook: jest.fn().mockResolvedValue(undefined) }
    service = new PeopleService({ $transaction: (fn: any) => fn(tx) } as any, {} as any, timeline)
  })
  const edit = (s: PeopleService) => s.updatePerson('person', 'org', { active: false, expectedUpdatedAt: stamp.toISOString() }, actor)

  it.each(['PATCH', 'DELETE'])('%s blocks people with assigned or ongoing service orders', async route => {
    tx.serviceOrder.count.mockResolvedValue(1)
    await expect(route === 'PATCH' ? edit(service) : service.deactivatePerson('person', 'org', actor)).rejects.toThrow('serviço ativa')
    expect(tx.serviceOrder.count).toHaveBeenCalledWith({ where: { orgId: 'org', assignedToPersonId: 'person', status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] } } })
    expect(tx.person.updateMany).not.toHaveBeenCalled()
  })
  it.each(['PATCH', 'DELETE'])('%s blocks people with future visits (F2 · Lote 9)', async route => {
    tx.appointment.count.mockResolvedValue(2)
    await expect(route === 'PATCH' ? edit(service) : service.deactivatePerson('person', 'org', actor)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PERSON_HAS_PENDING_RESPONSIBILITIES', details: { activeServiceOrders: 0, futureAppointments: 2 } }) })
    expect(tx.appointment.count).toHaveBeenCalledWith({ where: expect.objectContaining({ orgId: 'org', assignedToPersonId: 'person', status: { in: ['SCHEDULED', 'CONFIRMED'] } }) })
    expect(tx.person.updateMany).not.toHaveBeenCalled()
  })
  it.each(['PATCH', 'DELETE'])('%s preserves the last usable administrator', async route => {
    tx.user.count.mockResolvedValue(0)
    await expect(route === 'PATCH' ? edit(service) : service.deactivatePerson('person', 'org', actor)).rejects.toThrow('pelo menos um administrador ativo')
    expect(tx.person.updateMany).not.toHaveBeenCalled()
  })
  it('uses the tenant lock and writes evidence within the mutation transaction', async () => {
    await edit(service)
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2) // empresa e conta (sessão antiga, sem sid)
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.person.findFirst.mock.invocationCallOrder[0])
    expect(tx.user.count).toHaveBeenCalledWith({ where: { orgId: 'org', id: { not: 'admin' }, active: true, role: 'ADMIN', person: { is: { active: true } } } })
    expect(tx.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ orgId: 'org', actorUserId: 'actor', personId: 'person', action: 'PERSON_DEACTIVATED' }) })
    expect(timeline.logInTransaction).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org', personId: 'person', action: 'PERSON_DEACTIVATED' }), tx)
  })
  it.each(['PATCH', 'DELETE'])('%s dispatches the persisted event only after commit', async route => {
    let committed = false
    service = new PeopleService({ $transaction: async (fn: any) => { const result = await fn(tx); committed = true; return result } } as any, {} as any, timeline)
    timeline.dispatchPersistedEventWebhook.mockImplementation(async () => { expect(committed).toBe(true) })
    await (route === 'PATCH' ? edit(service) : service.deactivatePerson('person', 'org', actor))
    expect(timeline.dispatchPersistedEventWebhook).toHaveBeenCalledWith(expect.objectContaining({ action: 'PERSON_DEACTIVATED', orgId: 'org', personId: 'person' }), 'event-1')
  })
  it('never dispatches an event if the transaction fails at commit', async () => {
    service = new PeopleService({ $transaction: async (fn: any) => { await fn(tx); throw new Error('commit failed') } } as any, {} as any, timeline)
    await expect(edit(service)).rejects.toThrow('commit failed')
    expect(timeline.dispatchPersistedEventWebhook).not.toHaveBeenCalled()
  })
  it('rejects an actor whose administrative access changed while waiting for the lock', async () => {
    tx.user.findFirst.mockResolvedValueOnce(null)
    await expect(edit(service)).rejects.toMatchObject({ status: 403 })
    expect(tx.person.updateMany).not.toHaveBeenCalled()
  })
  it('does not permit self-deactivation through person editing', async () => {
    tx.user.findFirst.mockResolvedValue({ id: 'actor' })
    await expect(edit(service)).rejects.toThrow('próprio acesso')
    expect(tx.person.updateMany).not.toHaveBeenCalled()
  })
  it('rejects stale edits without recording a successful activity change', async () => {
    tx.person.updateMany.mockResolvedValue({ count: 0 })
    await expect(edit(service)).rejects.toThrow('outra operação')
    expect(tx.auditEvent.create).not.toHaveBeenCalled()
    expect(timeline.logInTransaction).not.toHaveBeenCalled()
  })
  it('records reactivation without disabling or changing the linked user', async () => {
    tx.person.findFirst.mockResolvedValue({ id: 'person', active: false, updatedAt: stamp })
    await service.updatePerson('person', 'org', { active: true, expectedUpdatedAt: stamp.toISOString() }, actor)
    expect(tx.serviceOrder.count).not.toHaveBeenCalled()
    expect(tx.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'PERSON_REACTIVATED' }) })
  })
  it.each([true, false])('ends the linked account sessions in the same transaction when activity changes (active before: %s)', async active => {
    tx.user.updateMany = jest.fn().mockResolvedValue({ count: 1 })
    tx.user.findFirst.mockResolvedValue({ id: 'admin', emailVerifiedAt: new Date() })
    tx.person.findFirst.mockResolvedValue({ id: 'person', active, updatedAt: stamp, user: { id: 'member', active: true } })
    await service.updatePerson('person', 'org', { active: !active, expectedUpdatedAt: stamp.toISOString() }, actor)
    expect(tx.user.updateMany).toHaveBeenCalledWith({ where: { id: 'member', orgId: 'org' }, data: { sessionVersion: { increment: 1 } } })
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1)
  })
  it('does not reactivate a person above the plan limit', async () => {
    tx.user.findFirst.mockResolvedValue({ id: 'admin', emailVerifiedAt: new Date() })
    tx.user.count.mockResolvedValue(2)
    tx.person.findFirst.mockResolvedValue({ id: 'person', active: false, updatedAt: stamp, user: { id: 'member', active: true } })
    await expect(service.updatePerson('person', 'org', { active: true, expectedUpdatedAt: stamp.toISOString() }, actor)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'USER_LIMIT_REACHED' }) })
    expect(tx.person.updateMany).not.toHaveBeenCalled()
  })
  it.each([{ name: '  ' }, { role: '' }, { name: 12 }])('rejects invalid profile data %j', async patch => {
    await expect(service.updatePerson('person', 'org', { ...patch, expectedUpdatedAt: stamp.toISOString() }, actor)).rejects.toBeInstanceOf(BadRequestException)
    expect(tx.person.updateMany).not.toHaveBeenCalled()
  })
  it('does not accept an access role code as the team function', async () => {
    await expect(service.updatePerson('person', 'org', { role: 'admin', expectedUpdatedAt: stamp.toISOString() }, actor)).rejects.toThrow('código de permissão')
  })
  it('rejects nonboolean activity before starting a transaction', async () => {
    await expect(service.updatePerson('person', 'org', { active: 'false' })).rejects.toBeInstanceOf(BadRequestException)
    expect(tx.$queryRaw).not.toHaveBeenCalled()
  })
})
