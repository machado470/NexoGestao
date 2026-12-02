import { ConflictException } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { DemoService } from './demo.service'

/**
 * §38 (AUD-02) — a demonstração grava cobranças e um recebimento fictícios na própria empresa. Regra obrigatória:
 * preservar resultados históricos — só roda em empresa sem movimento financeiro, uma vez, mesmo com cliques simultâneos.
 * A geração em si (serviços de domínio) é substituída por um dublê; a trava usa o PostgreSQL real.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'

;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Demo bootstrap guard (§38, AUD-02)', () => {
  jest.setTimeout(60000)
  let db: PrismaClient
  const orgs: string[] = []
  const newOrg = async () => {
    const id = uuid()
    orgs.push(id)
    await db.organization.create({ data: { id, name: 'Demo §38 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' } })
    return id
  }
  const service = (generate: (p: any) => Promise<unknown>) => {
    const demo = new DemoService({} as any, {} as any, {} as any, {} as any, db as any, {} as any, {} as any, {} as any, {} as any)
    jest.spyOn(demo as any, 'generate').mockImplementation(generate as any)
    return demo
  }
  const params = (orgId: string) => ({ orgId, actorUserId: null, actorPersonId: null })
  const writeCharge = async (orgId: string) => {
    const customer = await db.customer.create({ data: { orgId, name: 'Cliente fictício §38', phone: '1193' + Math.floor(Math.random() * 1e7) } })
    await db.charge.create({ data: { orgId, customerId: customer.id, amountCents: 1000, dueDate: new Date(), status: 'PAID', paidAt: new Date() } })
  }

  beforeAll(() => { db = new PrismaClient({ datasources: { db: { url } } }) })
  afterAll(async () => {
    const where = { orgId: { in: orgs } }
    for (const model of ['idempotencyRecord', 'charge', 'customer', 'expense']) await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: orgs } } })
    await db.$disconnect()
  })

  it('an organization with financial records is refused before anything is written', async () => {
    const org = await newOrg()
    await db.expense.create({ data: { orgId: org, title: 'Despesa fictícia', amountCents: 500, category: 'OTHER', type: 'VARIABLE', recurrence: 'NONE', occurredAt: new Date() } as any })
    const generate = jest.fn(async () => ({ ok: true }))
    await expect(service(generate).bootstrapLiveEnvironment(params(org))).rejects.toMatchObject({ response: { code: 'DEMO_REQUIRES_EMPTY_ORGANIZATION' } })
    expect(generate).not.toHaveBeenCalled()
    expect(await db.idempotencyRecord.count({ where: { orgId: org } })).toBe(0)
  })

  it('an empty organization generates once; concurrent and later requests are refused; other organizations are independent', async () => {
    const org = await newOrg(), other = await newOrg()
    const generate = jest.fn(async (p: any) => { await new Promise((r) => setTimeout(r, 300)); await writeCharge(p.orgId); return { customerId: 'c' } })
    const demo = service(generate)
    const results = await Promise.allSettled([demo.bootstrapLiveEnvironment(params(org)), demo.bootstrapLiveEnvironment(params(org)), demo.bootstrapLiveEnvironment(params(org))])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(refused).toHaveLength(2)
    for (const r of refused) expect(r.reason).toBeInstanceOf(ConflictException)
    expect(generate).toHaveBeenCalledTimes(1)
    expect(await db.charge.count({ where: { orgId: org } })).toBe(1)
    await expect(demo.bootstrapLiveEnvironment(params(org))).rejects.toBeInstanceOf(ConflictException) // already has data
    expect(await db.idempotencyRecord.findFirst({ where: { orgId: org, scope: 'DEMO_BOOTSTRAP' } })).toMatchObject({ status: 'COMPLETED' })
    await expect(demo.bootstrapLiveEnvironment(params(other))).resolves.toEqual({ customerId: 'c' })
  })

  it('a failure before any financial write releases the reservation (retry works); after a financial write it stays blocked', async () => {
    const org = await newOrg()
    const failing = service(async () => { throw new Error('falha simulada antes da cobrança') })
    await expect(failing.bootstrapLiveEnvironment(params(org))).rejects.toThrow('antes da cobrança')
    expect(await db.idempotencyRecord.count({ where: { orgId: org } })).toBe(0)
    const partial = service(async (p: any) => { await writeCharge(p.orgId); throw new Error('WhatsApp desativado neste ambiente') })
    await expect(partial.bootstrapLiveEnvironment(params(org))).rejects.toThrow('WhatsApp')
    expect(await db.idempotencyRecord.findFirst({ where: { orgId: org } })).toMatchObject({ status: 'FAILED', errorCode: 'PARTIAL' })
    await expect(service(async () => ({})).bootstrapLiveEnvironment(params(org))).rejects.toBeInstanceOf(ConflictException)
  })
})
