import { FinanceService } from './finance.service'

describe('Carteira de cobranças: filtros no servidor', () => {
  const setup = () => {
    const db = { charge: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } } as any
    return { db, service: new FinanceService(db, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any) }
  }

  it('combina cliente, situação e busca sem sair da empresa', async () => {
    const { db, service } = setup()
    await service.listCharges('org', { customerId: 'cliente', status: 'OVERDUE', q: 'Pintura' } as any)
    const { where } = db.charge.findMany.mock.calls[0][0]
    expect(where).toMatchObject({ orgId: 'org', customerId: 'cliente', status: 'OVERDUE' })
    expect(where.OR).toEqual(expect.arrayContaining([
      { id: { contains: 'Pintura', mode: 'insensitive' } },
      { serviceOrderId: { contains: 'Pintura', mode: 'insensitive' } },
      { serviceOrder: { title: { contains: 'Pintura', mode: 'insensitive' } } },
    ]))
    expect(db.charge.count).toHaveBeenCalledWith({ where })
  })

  it('sem filtros consulta a carteira inteira da empresa', async () => {
    const { db, service } = setup()
    await service.listCharges('org', { page: 1, limit: 500 } as any)
    expect(db.charge.findMany.mock.calls[0][0].where).toEqual({ orgId: 'org' })
  })
})
