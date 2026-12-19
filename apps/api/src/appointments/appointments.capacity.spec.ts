import { AppointmentsService } from './appointments.service'

describe('Appointments capacity bounds', () => {
  const db = { appointment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } }
  beforeEach(() => jest.clearAllMocks())
  it('counts the tenant range once without fetching records or dropping other statuses', async () => {
    const groupBy = jest.fn().mockResolvedValue([
      { status: 'CONFIRMED', _count: { _all: 2 } },
      { status: 'CANCELED', _count: { _all: 1 } },
    ])
    const service = new AppointmentsService({ appointment: { groupBy } } as any, null!, null!, null!, null!, null!, null!, null!)
    const from = '2026-12-14T04:00:00.000Z'
    const to = '2026-12-15T03:59:59.999Z'
    await expect(service.countsByStatus('org', from, to)).resolves.toEqual({ total: 3, confirmed: 2, scheduled: 0 })
    expect(groupBy).toHaveBeenCalledWith({
      by: ['status'], where: { orgId: 'org', startsAt: { gte: new Date(from), lte: new Date(to) } }, _count: { _all: true },
    })
    for (const invalid of [undefined, {}, '2027-01-01', '2026-12-01']) {
      await expect(service.countsByStatus('org', from, invalid)).rejects.toMatchObject({ status: 400 })
    }
    expect(groupBy).toHaveBeenCalledTimes(1)
  })
  it('caps oversized HTTP limits', async () => {
    const service = new AppointmentsService(db as any, null!, null!, null!, null!, null!, null!, null!)
    const result = await service.list('org', { limit: 1000000 })
    expect(result.meta.limit).toBe(1000)
    expect(db.appointment.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 1000, where: { orgId: 'org' } }))
  })
  it.each([{ page: -1 }, { page: 1.5 }, { page: 10001 }, { limit: 0 }, { limit: Infinity }, { limit: -1 }])('rejects invalid input before querying: %j', async input => {
    const service = new AppointmentsService(db as any, null!, null!, null!, null!, null!, null!, null!)
    await expect(service.list('org', input)).rejects.toMatchObject({ status: 400 })
    expect(db.appointment.findMany).not.toHaveBeenCalled()
  })
})
