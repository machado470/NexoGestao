import { ACTIVE_SERVICE_ORDER_STATUSES, civilDays, readKpiComparison, readPerformance } from './dashboard-comparisons'

function fakeDb(counts: number[], options: { rows?: unknown[]; previousCents?: number | null; timezone?: string } = {}) {
  const calls: { model: string; where: any }[] = []
  let index = 0
  const count = (model: string) => async ({ where }: any) => {
    calls.push({ model, where })
    return counts[index++] ?? 0
  }
  return {
    calls,
    db: {
      organization: { findUnique: async () => ({ timezone: options.timezone ?? 'America/Sao_Paulo', currency: 'brl' }) },
      customer: { count: count('customer') },
      serviceOrder: { count: count('serviceOrder') },
      payment: {
        aggregate: async ({ where }: any) => {
          calls.push({ model: 'payment', where })
          return { _sum: { amountCents: options.previousCents ?? null }, _count: { _all: options.previousCents ? 3 : 0 } }
        },
      },
      $queryRaw: async () => options.rows ?? [],
    } as any,
  }
}

const now = new Date('2026-12-11T13:30:00Z') // 10:30 in São Paulo

describe('dashboard KPI comparisons (V5)', () => {
  it('compares month-to-date with the same elapsed span of the previous month', async () => {
    const { db, calls } = fakeDb([18, 15, 26, 3, 9, 12, 7, 7])
    const result = await readKpiComparison(db, 'org-1', now)
    expect(result.timezone).toBe('America/Sao_Paulo')
    expect(result.newCustomers).toMatchObject({ current: 18, previous: 15, changePct: 20 })
    expect(result.newCustomers.currentPeriod).toEqual({ from: '2026-12-01T03:00:00.000Z', to: '2026-12-11T13:30:00.000Z' })
    expect(result.newCustomers.previousPeriod).toEqual({ from: '2026-11-01T03:00:00.000Z', to: '2026-11-11T13:30:00.000Z' })
    expect(result.serviceOrders.completed).toMatchObject({ current: 7, previous: 7, changePct: 0 })
    expect(calls.every(call => call.where.orgId === 'org-1')).toBe(true)
  })

  it('counts active and overdue service orders over the same population (Codex P2)', async () => {
    const { db, calls } = fakeDb([0, 0, 26, 3])
    const result = await readKpiComparison(db, 'org-1', now)
    const [active, overdue] = calls.filter(call => call.model === 'serviceOrder').slice(0, 2)
    expect(active.where.status).toEqual({ in: [...ACTIVE_SERVICE_ORDER_STATUSES] })
    expect(overdue.where.status).toEqual(active.where.status)
    expect(overdue.where.dueDate).toEqual({ lt: now })
    expect(result.serviceOrders).toMatchObject({ active: 26, overdueActive: 3, activeStatuses: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] })
  })

  it('returns no percentage without a previous base', async () => {
    const { db } = fakeDb([4, 0])
    const result = await readKpiComparison(db, 'org-1', now)
    expect(result.newCustomers.changePct).toBeNull()
  })
})

describe('dashboard performance (V5)', () => {
  it('returns every civil day of the window, real totals and the previous equivalent window', async () => {
    const { db, calls } = fakeDb([], { rows: [{ day: '2026-12-10', cents: 12000n, payments: 2n }, { day: '2026-12-11', cents: 3000, payments: 1 }], previousCents: 10000 })
    const result = await readPerformance(db, 'org-1', 7, now)
    expect(result).toMatchObject({ metric: 'payments_registered', currency: 'BRL', days: 7, changePct: 50 })
    expect(result.daily.map(day => day.date)).toEqual(['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'])
    expect(result.daily.at(-2)).toEqual({ date: '2026-12-10', receivedCents: 12000, payments: 2 })
    expect(result.daily[0]).toEqual({ date: '2026-12-05', receivedCents: 0, payments: 0 })
    expect(result.current).toMatchObject({ totalCents: 15000, payments: 3, from: '2026-12-05T03:00:00.000Z' })
    expect(result.previous).toMatchObject({ totalCents: 10000, from: '2026-11-28T03:00:00.000Z', to: '2026-12-04T13:30:00.000Z' })
    const payment = calls.find(call => call.model === 'payment')!
    expect(payment.where.orgId).toBe('org-1')
    expect(payment.where.charge).toMatchObject({ orgId: 'org-1', currency: { equals: 'BRL' } })
  })

  it('has no percentage when the previous window had no payments', async () => {
    const { db } = fakeDb([], { rows: [], previousCents: null })
    const result = await readPerformance(db, 'org-1', 30, now)
    expect(result.changePct).toBeNull()
    expect(result.daily).toHaveLength(30)
  })

  it('lists consecutive civil dates', () => {
    expect(civilDays(new Date('2026-12-30T03:00:00Z'), 3, 'America/Sao_Paulo')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01'])
  })
})
