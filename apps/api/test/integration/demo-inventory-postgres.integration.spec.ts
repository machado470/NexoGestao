import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import { demoInventory } from '../../src/demo/demo-inventory'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote D — inventário das empresas de demonstração com PostgreSQL real, numa transação READ ONLY
 * (a mesma garantia do `scripts/commercial/entitlements-impact.mjs --demo`).
 */
describeRealIntegration('Inventário de demonstração (Lote D) / PostgreSQL real', () => {
  jest.setTimeout(60000)
  const prisma = new PrismaClient()
  const qa = randomUUID().slice(0, 8)
  const reusable = randomUUID()
  const partial = randomUUID()
  const plain = randomUUID()
  const orgs: string[] = [reusable, partial, plain]

  beforeAll(async () => {
    for (const id of orgs) await prisma.organization.create({ data: { id, name: `Demo inventário ${qa}`, slug: `demo-inv-${id.slice(0, 8)}` } })
    await prisma.idempotencyRecord.create({ data: { orgId: reusable, scope: 'DEMO_BOOTSTRAP', key: 'live', payloadHash: 'demo', status: 'COMPLETED' } })
    await prisma.idempotencyRecord.create({ data: { orgId: partial, scope: 'DEMO_BOOTSTRAP', key: 'live', payloadHash: 'demo', status: 'FAILED', errorCode: 'PARTIAL' } })
    await prisma.user.create({ data: { orgId: reusable, email: `demo-inv-${qa}@test.invalid`, role: 'ADMIN', active: true } })
    await prisma.user.create({ data: { orgId: reusable, email: `demo-inv-off-${qa}@test.invalid`, role: 'MANAGER', active: false } })
    const customer = await prisma.customer.create({ data: { orgId: reusable, name: 'Cliente fictício', phone: '1197' + Math.floor(Math.random() * 1e7) } })
    const order = await prisma.serviceOrder.create({ data: { orgId: reusable, customerId: customer.id, title: 'OS fictícia', status: 'DONE' } as any })
    const charge = (status: 'PENDING' | 'PAID' | 'CANCELED', serviceOrderId: string | null) => ({
      orgId: reusable, customerId: customer.id, serviceOrderId, amountCents: 1000, dueDate: new Date(), status, ...(status === 'PAID' ? { paidAt: new Date() } : {}),
    })
    await prisma.charge.createMany({ data: [charge('PENDING', order.id), charge('PAID', order.id), charge('CANCELED', order.id), charge('PENDING', null)] })
  })

  afterAll(async () => {
    try {
      const where = { orgId: { in: orgs } }
      await prisma.charge.deleteMany({ where })
      await prisma.serviceOrder.deleteMany({ where })
      await prisma.customer.deleteMany({ where })
      await prisma.user.deleteMany({ where })
      await prisma.idempotencyRecord.deleteMany({ where })
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } })
    } finally {
      await prisma.$disconnect()
    }
  })

  it('lista as demonstrações, conta só cobranças de OS e roda numa transação READ ONLY', async () => {
    const report = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      return demoInventory(tx as any)
    })
    const mine = report.items.filter((i) => orgs.includes(i.orgId))
    expect(mine.map((i) => i.orgId).sort()).toEqual([reusable, partial].sort())
    expect(mine.find((i) => i.orgId === reusable)).toMatchObject({
      demoStatus: 'COMPLETED', activeManagers: 1, activeServiceOrders: 1,
      serviceOrderCharges: { open: 1, paid: 1, canceled: 1 }, reusableForServiceOrderJourney: true,
    })
    expect(mine.find((i) => i.orgId === partial)).toMatchObject({ demoStatus: 'FAILED', reusableForServiceOrderJourney: false })
  })

  it('a transação READ ONLY recusa escrita (garantia do script)', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
        await tx.idempotencyRecord.create({ data: { orgId: plain, scope: 'DEMO_BOOTSTRAP', key: 'live', payloadHash: 'x' } })
      }),
    ).rejects.toThrow(/read-only/i)
    expect(await prisma.idempotencyRecord.count({ where: { orgId: plain } })).toBe(0)
  })
})
