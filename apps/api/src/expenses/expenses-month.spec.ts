import { BadRequestException } from '@nestjs/common'
import { ExpensesService } from './expenses.service'

describe('Monthly financial reporting uses the organization calendar', () => {
  let service: ExpensesService
  const org = { findUnique: jest.fn() }
  const expense = { findMany: jest.fn() }
  const payment = { aggregate: jest.fn() }
  const charge = { aggregate: jest.fn() }
  const timeline = { log: jest.fn() }
  // §30: receipts come from the financial authority (one SQL per source, grouped by origin and currency).
  const queryRaw = jest.fn()
  let receiptsIn: (gte: Date, lt: Date) => number = () => 0
  const authorityRows = (sql: any) => {
    const text = (sql?.strings ?? []).join(' ')
    if (!text.includes('GROUP BY 1, 2, 3')) return [{ amountCents: 0n }]
    const [gte, lt] = (sql.values ?? []).filter((v: unknown) => v instanceof Date)
    return [{ month: '', origin: 'CHARGES', currency: 'BRL', received: BigInt(receiptsIn(gte, lt)), refunded: 0n }]
  }
  beforeEach(() => {
    jest.resetAllMocks()
    org.findUnique.mockResolvedValue({ timezone: 'America/Sao_Paulo' })
    expense.findMany.mockResolvedValue([])
    payment.aggregate.mockResolvedValue({ _sum: { amountCents: 0 } })
    charge.aggregate.mockResolvedValue({ _sum: { amountCents: 0 } })
    receiptsIn = () => 0
    queryRaw.mockImplementation(async (sql: any) => authorityRows(sql))
    service = new ExpensesService({ organization: org, expense, payment, charge, $queryRaw: queryRaw, paymentRefund:{aggregate:jest.fn().mockResolvedValue({_sum:{amountCents:0}})} } as any, timeline as any)
  })
  afterEach(() => jest.restoreAllMocks())
  it('uses the same tenant month for expenses and received payments, with exclusive upper bounds', async () => {
    const start = new Date('2026-11-01T03:00:00Z'), end = new Date('2026-12-01T03:00:00Z')
    const rows = ['2026-11-01T02:59:59.999Z', start.toISOString(), '2026-12-01T02:59:59.999Z', end.toISOString()].map((time, i) => ({ time: new Date(time), amount: (i + 1) * 100 }))
    expense.findMany.mockImplementation(async ({ where }) => where.recurrence === 'MONTHLY' ? [] : rows.filter(row => row.time >= where.occurredAt.gte && row.time < where.occurredAt.lt).map(row => ({ amountCents: row.amount, type: 'VARIABLE', category: 'OTHER' })))
    receiptsIn = (gte, lt) => rows.filter(row => row.time >= gte && row.time < lt).reduce((sum, row) => sum + row.amount * 10, 0)
    expect(await service.getMonthlyFinancialResult('org', '2026-11')).toMatchObject({ month: '2026-11', totalRevenueMonth: 5000, totalExpensesMonth: 500, netMonthlyResult: 4500, currency: 'BRL', reconciled: true })
    expect(expense.findMany).toHaveBeenCalledWith({ where: { orgId: 'org', recurrence: 'NONE', occurredAt: { gte: start, lt: end } } })
    // Both sources (documents and ledger) were read for exactly the tenant month [start, end).
    const periods = queryRaw.mock.calls.map(([sql]) => sql).filter(sql => sql.strings.join(' ').includes('GROUP BY 1, 2, 3')).map(sql => sql.values.filter((v: unknown) => v instanceof Date).slice(0, 2))
    expect(periods).toHaveLength(2)
    for (const p of periods) expect(p).toEqual([start, end])
    expect(org.findUnique.mock.calls.filter(([q]) => q.select?.timezone)).toHaveLength(1)
    expect(timeline.log).not.toHaveBeenCalled()
  })
  it('chooses the default month in the organization, not UTC', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T01:00:00Z'))
    expect(await service.summary('org')).toMatchObject({ month: '2026-11' })
  })
  it.each(['2026-00', '2026-13', '2026-1', '0000-01', '', '2026-11-01', 'invalid'])('rejects malformed month %p before financial queries', async month => {
    await expect(service.summary('org', month)).rejects.toBeInstanceOf(BadRequestException)
    expect(expense.findMany).not.toHaveBeenCalled()
  })
  it.each([null, { timezone: null }, { timezone: 'Invalid/Zone' }])('fails explicitly for unavailable timezone %p', async organization => {
    org.findUnique.mockResolvedValue(organization)
    await expect(service.getMonthlyFinancialResult('org', '2026-11')).rejects.toBeInstanceOf(BadRequestException)
    expect(expense.findMany).not.toHaveBeenCalled()
    expect(queryRaw).not.toHaveBeenCalled()
  })
})
