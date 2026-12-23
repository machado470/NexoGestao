import { PeopleController } from './people.controller'

// F2 · Lote 13 (revisão Codex): o resumo da própria pessoa não expõe valores financeiros a quem não lê o Financeiro.
describe('GET /people/me/operational-summary', () => {
  const finance = { receivedAmountFromAssignedServiceOrders: 5000, pendingAmountFromAssignedServiceOrders: 2000, overdueAmountFromAssignedServiceOrders: 1000 }
  const summary = { dayReference: '2026-12-23', people: [
    { personId: 'p-1', name: 'Ana', finance, workloadNotes: 'nota', risk: null },
    { personId: 'p-2', name: 'Bia', finance, workloadNotes: null, risk: null },
  ] }
  const controller = new PeopleController({} as any, { getSummary: jest.fn().mockResolvedValue(summary) } as any, {} as any, {} as any, {} as any)

  it.each(['STAFF', 'VIEWER'])('%s sees only its own row, without financial values', async role => {
    const result: any = await controller.getMyOperationalSummary('org-1', { role, personId: 'p-1' })
    expect(result.people).toHaveLength(1)
    expect(result.people[0]).toMatchObject({ personId: 'p-1', finance: null })
    expect(JSON.stringify(result)).not.toContain('5000')
  })

  it.each(['ADMIN', 'MANAGER'])('%s keeps the financial values of its own row', async role => {
    const result: any = await controller.getMyOperationalSummary('org-1', { role, personId: 'p-1' })
    expect(result.people).toHaveLength(1)
    expect(result.people[0].finance).toEqual(finance)
  })
})
