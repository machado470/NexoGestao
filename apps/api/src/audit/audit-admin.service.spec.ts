import { AuditAdminService } from './audit-admin.service'

describe('Audit actor names include historical tenant actors', () => {
  const actors = [{ actorPersonId: 'inactive-person', _count: { id: 2 } }, { actorPersonId: null, _count: { id: 1 } }]
  const db = { auditEvent: { groupBy: jest.fn(), count: jest.fn() }, person: { findMany: jest.fn() } }
  beforeEach(() => {
    jest.resetAllMocks()
    db.auditEvent.groupBy.mockImplementation(async ({ by }) => by[0] === 'action' ? [{ action: 'CUSTOMER_UPDATED', _count: { id: 3 } }] : actors)
    db.auditEvent.count.mockResolvedValue(3)
    db.person.findMany.mockResolvedValue([{ id: 'inactive-person', name: 'Ator histórico' }])
  })
  it('enriches actor IDs without changing counts and without filtering out inactive people', async () => {
    const result = await new AuditAdminService(db as any).getSummary({ orgId: 'org' })
    expect(result.byActor).toEqual([{ actorPersonId: 'inactive-person', actorName: 'Ator histórico', count: 2 }, { actorPersonId: null, actorName: null, count: 1 }])
    expect(db.person.findMany).toHaveBeenCalledWith({ where: { orgId: 'org', OR: [{ id: { in: ['inactive-person'] } }, { userId: { in: [] } }] }, select: { id: true, name: true, userId: true } })
  })
  it('does not fabricate a name for an actor absent from the tenant lookup', async () => {
    db.person.findMany.mockResolvedValue([])
    expect((await new AuditAdminService(db as any).getSummary({ orgId: 'org' })).byActor[0]).toMatchObject({ actorPersonId: 'inactive-person', actorName: null })
  })
  it('adds up the records of one person kept by person and by user, and leaves unknown users unnamed', async () => {
    db.auditEvent.groupBy.mockImplementation(async ({ by }) => by[0] === 'action' ? [] : [
      { actorPersonId: null, actorUserId: 'user-ana', _count: { id: 3 } }, { actorPersonId: 'ana', actorUserId: null, _count: { id: 2 } },
      { actorPersonId: null, actorUserId: 'user-of-another-company', _count: { id: 1 } }, { actorPersonId: null, actorUserId: null, _count: { id: 1 } },
    ])
    db.person.findMany.mockResolvedValue([{ id: 'ana', name: 'Ana', userId: 'user-ana' }])
    expect((await new AuditAdminService(db as any).getSummary({ orgId: 'org' })).byActor).toEqual([
      { actorPersonId: 'ana', actorName: 'Ana', count: 5 }, { actorPersonId: null, actorName: null, count: 2 },
    ])
  })
  it('does not query people for an empty audit summary', async () => {
    db.auditEvent.groupBy.mockResolvedValue([])
    db.auditEvent.count.mockResolvedValue(0)
    expect(await new AuditAdminService(db as any).getSummary({ orgId: 'org' })).toEqual({ total: 0, byAction: [], byActor: [] })
    expect(db.person.findMany).not.toHaveBeenCalled()
  })
})


describe('Audit actor attribution', () => {
  it.each([
    ['known person', { actorPersonId: 'person', person: { name: 'Ana' } }, 'Ana'],
    ['missing person', { actorPersonId: 'person', person: null }, 'Ator não identificado'],
    ['user without person', { actorPersonId: null, actorUserId: 'user', person: null }, 'Ator não identificado'],
    ['system', { actorPersonId: null, actorUserId: null, person: null }, 'Sistema'],
  ])('preserves attribution for %s in list and detail', async (_label, actor, expected) => {
    const event = { id: 'event', orgId: 'org', ...actor }
    const db = { auditEvent: { findMany: jest.fn().mockResolvedValue([event]), count: jest.fn().mockResolvedValue(1), findFirst: jest.fn().mockResolvedValue(event) }, person: { findMany: jest.fn().mockResolvedValue([]) } }
    const service = new AuditAdminService(db as any)
    expect((await service.listEvents({ orgId: 'org' })).data[0]).toEqual({ ...event, actorName: expected })
    expect(await service.getEventDetail('org', 'event')).toEqual({ ...event, actorName: expected })
  })
})
describe('Audit actor kept only as a user (PDV, caixa)', () => {
  const event = { id: 'event', orgId: 'org', createdAt: new Date(0), action: 'CASH_SESSION_CLOSED', actorPersonId: null, actorUserId: 'user-ana', person: null }
  const db = () => ({
    auditEvent: { findMany: jest.fn().mockResolvedValue([event]), count: jest.fn().mockResolvedValue(1), findFirst: jest.fn().mockResolvedValue(event) },
    person: { findMany: jest.fn().mockResolvedValue([{ id: 'ana', name: 'Ana', userId: 'user-ana' }]), findFirst: jest.fn().mockResolvedValue({ userId: 'user-ana' }) },
  })
  it('names the person of the same company in list, detail and CSV', async () => {
    const mock = db(), service = new AuditAdminService(mock as any)
    expect((await service.listEvents({ orgId: 'org' })).data[0]).toMatchObject({ actorName: 'Ana', actorPersonId: 'ana' })
    expect(await service.getEventDetail('org', 'event')).toMatchObject({ actorName: 'Ana', actorPersonId: 'ana' })
    expect((await service.exportEvents({ orgId: 'org' })).csv).toContain('"Ana"')
    for (const [query] of mock.person.findMany.mock.calls) expect(query.where.orgId).toBe('org')
  })
  it('filters by person including what was kept by user, resolved inside the company', async () => {
    const mock = db()
    await new AuditAdminService(mock as any).listEvents({ orgId: 'org', actorPersonId: 'ana' })
    expect(mock.person.findFirst).toHaveBeenCalledWith({ where: { id: 'ana', orgId: 'org' }, select: { userId: true } })
    expect(mock.auditEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { orgId: 'org', OR: [{ actorPersonId: 'ana' }, { actorPersonId: null, actorUserId: 'user-ana' }] } }))
  })
})

describe('Audit pagination validation', () => {
  it.each([
    { page: -1 }, { page: 1.5 }, { page: Infinity },
    { limit: -1 }, { limit: 1.5 }, { limit: Infinity },
  ])('rejects invalid pagination before querying: %j', async input => {
    const db = { auditEvent: { findMany: jest.fn(), count: jest.fn() } }
    await expect(new AuditAdminService(db as any).listEvents({ orgId: 'org', ...input })).rejects.toMatchObject({ status: 400 })
    expect(db.auditEvent.findMany).not.toHaveBeenCalled()
    expect(db.auditEvent.count).not.toHaveBeenCalled()
  })
  it.each([
    [{}, 1, 50, 0],
    [{ page: 0, limit: 0 }, 1, 50, 0],
    [{ page: 2, limit: 200 }, 2, 100, 100],
    [{ page: '2', limit: '25' }, 2, 25, 25],
  ])('preserves supported pagination: %j', async (input, page, limit, skip) => {
    const db = { auditEvent: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } }
    const result = await new AuditAdminService(db as any).listEvents({ orgId: 'org', ...input } as any)
    expect(result.pagination).toMatchObject({ page, limit })
    expect(db.auditEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip, take: limit, where: { orgId: 'org' } }))
  })
})


describe('Audit date filters', () => {
  const makeDb = () => ({ auditEvent: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), groupBy: jest.fn().mockResolvedValue([]) } })
  it.each([
    { from: 'invalid' }, { to: 'invalid' },
    { from: '2026-11-11T00:00:00.000Z', to: '2026-11-10T23:59:59.999Z' },
  ])('rejects invalid ranges in list and summary before querying: %j', async input => {
    const db = makeDb()
    const service = new AuditAdminService(db as any)
    await expect(service.listEvents({ orgId: 'org', ...input })).rejects.toMatchObject({ status: 400 })
    await expect(service.getSummary({ orgId: 'org', ...input })).rejects.toMatchObject({ status: 400 })
    expect(db.auditEvent.findMany).not.toHaveBeenCalled()
    expect(db.auditEvent.groupBy).not.toHaveBeenCalled()
    expect(db.auditEvent.count).not.toHaveBeenCalled()
  })
  it.each([
    [{}, undefined],
    [{ from: '2026-11-10T00:00:00.000Z' }, { gte: new Date('2026-11-10T00:00:00.000Z') }],
    [{ to: '2026-11-10T23:59:59.999Z' }, { lte: new Date('2026-11-10T23:59:59.999Z') }],
    [{ from: '2026-11-10T00:00:00.000Z', to: '2026-11-10T00:00:00.000Z' }, { gte: new Date('2026-11-10T00:00:00.000Z'), lte: new Date('2026-11-10T00:00:00.000Z') }],
  ])('preserves valid inclusive date filters: %j', async (input, createdAt) => {
    const db = makeDb()
    const service = new AuditAdminService(db as any)
    await service.listEvents({ orgId: 'org', ...input })
    await service.getSummary({ orgId: 'org', ...input })
    const where = createdAt ? { orgId: 'org', createdAt } : { orgId: 'org' }
    expect(db.auditEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }))
    expect(db.auditEvent.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where }))
  })
})

describe('Audit CSV export', () => {
  it('applies the organization and filters, selects only export fields and protects spreadsheet cells', async () => {
    const findMany = jest.fn().mockResolvedValue([{
      id: 'event-id',
      createdAt: new Date('2026-11-28T15:00:00Z'),
      action: 'CUSTOMER_UPDATED',
      entityType: 'CUSTOMER',
      entityId: 'customer-id',
      person: { name: '  =SUM("test",1)' },
    }])
    const service = new AuditAdminService({ auditEvent: { findMany }, person: { findFirst: jest.fn().mockResolvedValue(null) } } as any)
    const result = await service.exportEvents({
      orgId: 'org-a', action: 'CUSTOMER_UPDATED', actorPersonId: 'actor-a', from: '2026-11-28T14:00:00Z',
    })
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        orgId: 'org-a', action: 'CUSTOMER_UPDATED', OR: [{ actorPersonId: 'actor-a' }],
        createdAt: { gte: new Date('2026-11-28T14:00:00Z') },
      },
      select: expect.not.objectContaining({ metadata: true, context: true }),
      take: 5001,
    }))
    expect(result.csv.split('\r\n')[1]).toBe(
      `"event-id","2026-11-28T15:00:00.000Z","CUSTOMER_UPDATED","CUSTOMER","customer-id","'  =SUM(""test"",1)"`,
    )
  })

  it('rejects an oversized export without returning a partial CSV', async () => {
    const findMany = jest.fn().mockResolvedValue(Array(5001).fill({}))
    const service = new AuditAdminService({ auditEvent: { findMany } } as any)
    await expect(service.exportEvents({ orgId: 'org-a' })).rejects.toThrow('Reduza o período')
  })
})
