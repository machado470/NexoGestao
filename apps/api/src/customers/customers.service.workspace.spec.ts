import { CustomersService } from './customers.service'

jest.mock('../timeline/timeline-references', () => ({ recentTimelineIds: jest.fn().mockResolvedValue([]) }))

describe('CustomersService workspace financial summary', () => {
  it('calcula total gasto pela autoridade financeira, somente do cliente e na moeda da empresa (§30)', async () => {
    // Documents and ledger answer with the same rows (reconciled); a USD receipt must never be added to BRL.
    const rows = [
      { month: '', origin: 'CHARGES', currency: 'BRL', received: 3500n, refunded: 500n },
      { month: '', origin: 'POS', currency: 'BRL', received: 700n, refunded: 0n },
      { month: '', origin: 'CHARGES', currency: 'USD', received: 9900n, refunded: 0n },
    ]
    const queryRaw = jest.fn().mockResolvedValue(rows)
    const prisma = {
      $queryRaw: queryRaw,
      organization: { findUnique: jest.fn().mockResolvedValue({ currency: 'brl' }) },
      financialLedgerSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'customer-1', orgId: 'org-1', name: 'Cliente' }) },
      appointment: { findMany: jest.fn().mockResolvedValue([]) },
      serviceOrder: { findMany: jest.fn().mockResolvedValue([]) },
      charge: { findMany: jest.fn().mockResolvedValue([]) },
      timelineEvent: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
    }

    const service = new CustomersService(prisma as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any)
    const result: any = await service.workspace('org-1', 'customer-1')

    expect(result.totalSpentCents).toBe(3500 - 500 + 700)
    expect(result.spending).toEqual({
      source: 'LEGACY', currency: 'BRL', reconciled: true,
      otherCurrencies: [{ currency: 'USD', receivedCents: 9900, refundedCents: 0, netCents: 9900 }],
    })
    // Two reads (documents and ledger, in parallel), both scoped to the tenant and to this customer.
    expect(queryRaw).toHaveBeenCalledTimes(2)
    for (const [sql] of queryRaw.mock.calls) {
      expect(sql.values).toContain('org-1')
      expect(sql.values).toContain('customer-1')
      expect(sql.values).not.toContain('org-2')
    }
  })

  it('marca divergência quando documentos e razão diferem, mantendo a fonte escolhida (razão)', async () => {
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([{ month: '', origin: 'CHARGES', currency: 'BRL', received: 1000n, refunded: 0n }]) // documents
      .mockResolvedValueOnce([{ month: '', origin: 'CHARGES', currency: 'BRL', received: 900n, refunded: 0n }]) // ledger
    const prisma = {
      $queryRaw: queryRaw,
      organization: { findUnique: jest.fn().mockResolvedValue({ currency: 'BRL' }) },
      financialLedgerSetting: { findUnique: jest.fn().mockResolvedValue({ kpiSource: 'LEDGER' }) },
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'customer-1', orgId: 'org-1', name: 'Cliente' }) },
      appointment: { findMany: jest.fn().mockResolvedValue([]) },
      serviceOrder: { findMany: jest.fn().mockResolvedValue([]) },
      charge: { findMany: jest.fn().mockResolvedValue([]) },
      timelineEvent: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
    }
    const service = new CustomersService(prisma as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any)
    const result: any = await service.workspace('org-1', 'customer-1')
    expect(result.totalSpentCents).toBe(900)
    expect(result.spending).toMatchObject({ source: 'LEDGER', reconciled: false })
  })

  it('retorna zero quando não existem pagamentos', async () => {
    const prisma = {
      $queryRaw:jest.fn().mockResolvedValue([{amountCents:0n}]),
      paymentRefund: {aggregate:jest.fn().mockResolvedValue({_sum:{amountCents:0}})},
      customer: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'customer-1',
          orgId: 'org-1',
          name: 'Cliente',
        }),
      },
      appointment: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      serviceOrder: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      charge: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      timelineEvent: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      payment: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { amountCents: null },
        }),
      },
    }

    const service = new CustomersService(
      prisma as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    )

    const result = await service.workspace('org-1', 'customer-1')

    expect(result.totalSpentCents).toBe(0)
  })

  it('F2 · Lote 13: venda do PDV não conta como entregue sem cobrança; sem include, vendas e pendências ficam de fora', async () => {
    const at = new Date('2026-12-01T12:00:00Z')
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      organization: { findUnique: jest.fn().mockResolvedValue({ currency: 'brl' }) },
      financialLedgerSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      customer: { findFirst: jest.fn().mockResolvedValue({ id: 'customer-1', orgId: 'org-1', name: 'Cliente' }) },
      appointment: { findMany: jest.fn().mockResolvedValue([]) },
      serviceOrder: { findMany: jest.fn().mockResolvedValue([]) },
      charge: { findMany: jest.fn().mockResolvedValue([]) },
      timelineEvent: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrder: { findMany: jest.fn().mockResolvedValue([
        { id: 's1', channel: 'POS', status: 'FULFILLED', currency: 'BRL', totalCents: 1000, createdAt: at, charges: [] },
        { id: 's2', channel: 'INTERNAL', status: 'FULFILLED', currency: 'BRL', totalCents: 2000, createdAt: at, charges: [] },
      ]) },
    }
    const service = new CustomersService(prisma as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any)
    const result: any = await service.workspace('org-1', 'customer-1', { relationship: true })
    expect(result.pending.salesWithoutCharge).toBe(1)
    expect(result.salesOrders.map((o: any) => o.channel)).toEqual(['POS', 'INTERNAL'])
    prisma.salesOrder.findMany.mockClear()
    const legacy: any = await service.workspace('org-1', 'customer-1', { relationship: false })
    expect(legacy).not.toHaveProperty('salesOrders')
    expect(legacy).not.toHaveProperty('pending')
    expect(prisma.salesOrder.findMany).not.toHaveBeenCalled()
  })
})
