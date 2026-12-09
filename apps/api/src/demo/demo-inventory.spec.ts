import { DEMO_BOOTSTRAP_SCOPE, demoInventory } from './demo-inventory'

/** Lote D — inventário somente leitura das empresas de demonstração (ids e contagens). */
describe('demoInventory (Lote D)', () => {
  const at = new Date('2026-12-01T10:00:00Z')
  const client = (records: any[], groups: { user?: any[]; serviceOrder?: any[]; charge?: any[] } = {}) => {
    const calls: Record<string, any[]> = { idempotencyRecord: [], user: [], serviceOrder: [], charge: [] }
    const db = {
      idempotencyRecord: { findMany: jest.fn(async (args: any) => (calls.idempotencyRecord.push(args), records)) },
      user: { groupBy: jest.fn(async (args: any) => (calls.user.push(args), groups.user ?? [])) },
      serviceOrder: { groupBy: jest.fn(async (args: any) => (calls.serviceOrder.push(args), groups.serviceOrder ?? [])) },
      charge: { groupBy: jest.fn(async (args: any) => (calls.charge.push(args), groups.charge ?? [])) },
    }
    return { db, calls }
  }
  const n = (orgId: string, count: number, status?: string) => ({ orgId, ...(status ? { status } : {}), _count: { _all: count } })

  it('sem demonstração: lista vazia e nenhuma outra consulta', async () => {
    const { db } = client([])
    await expect(demoInventory(db)).resolves.toEqual({ scope: DEMO_BOOTSTRAP_SCOPE, organizations: 0, reusable: 0, items: [] })
    expect(db.user.groupBy).not.toHaveBeenCalled()
    expect(db.charge.groupBy).not.toHaveBeenCalled()
  })

  it('conta cobranças de OS por estado e marca só a empresa reaproveitável', async () => {
    const { db, calls } = client(
      [
        { orgId: 'a', status: 'COMPLETED', createdAt: at, updatedAt: at },
        { orgId: 'b', status: 'COMPLETED', createdAt: at, updatedAt: at },
        { orgId: 'c', status: 'FAILED', createdAt: at, updatedAt: at },
        { orgId: 'd', status: 'COMPLETED', createdAt: at, updatedAt: at },
      ],
      {
        user: [n('a', 1), n('c', 1), n('d', 2)],
        serviceOrder: [n('a', 2), n('b', 1), n('d', 1)],
        charge: [n('a', 1, 'PENDING'), n('a', 1, 'OVERDUE'), n('a', 1, 'PAID'), n('b', 1, 'PENDING'), n('c', 1, 'PENDING'), n('d', 1, 'PAID'), n('d', 1, 'CANCELED')],
      },
    )
    const report = await demoInventory(db)
    expect(report.organizations).toBe(4)
    expect(report.reusable).toBe(1)
    const byOrg = Object.fromEntries(report.items.map((i) => [i.orgId, i]))
    expect(byOrg.a).toEqual({
      orgId: 'a', demoStatus: 'COMPLETED', generatedAt: at.toISOString(), activeManagers: 1, activeServiceOrders: 2,
      serviceOrderCharges: { open: 2, paid: 1, canceled: 0 }, reusableForServiceOrderJourney: true,
    })
    // b: sem administrador ativo; c: demonstração parcial; d: nenhuma cobrança de OS em aberto.
    expect(byOrg.b.reusableForServiceOrderJourney).toBe(false)
    expect(byOrg.c.reusableForServiceOrderJourney).toBe(false)
    expect(byOrg.d).toMatchObject({ serviceOrderCharges: { open: 0, paid: 1, canceled: 1 }, reusableForServiceOrderJourney: false })
    // Só cobranças vinculadas a OS, só usuários ativos com papel de gestão, só leitura por agregação.
    expect(calls.charge[0].where).toEqual({ orgId: { in: ['a', 'b', 'c', 'd'] }, serviceOrderId: { not: null } })
    expect(calls.user[0].where).toMatchObject({ active: true, role: { in: ['ADMIN', 'MANAGER'] } })
    expect(calls.idempotencyRecord[0].where).toEqual({ scope: 'DEMO_BOOTSTRAP', key: 'live' })
  })

  it('não expõe nomes, e-mails nem valores', async () => {
    const { db } = client([{ orgId: 'a', status: 'COMPLETED', createdAt: at, updatedAt: at }], { charge: [n('a', 1, 'PENDING')] })
    const text = JSON.stringify(await demoInventory(db))
    expect(text).not.toMatch(/name|email|phone|amount|Cents/i)
  })
})
