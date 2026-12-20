import { ConflictException, NotFoundException } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { ExpensesService } from './expenses.service'
import { CommerceService } from '../commerce/commerce.service'
import { localParts, zonedAt } from '../common/finance/receipt-ledger'

/**
 * §35 — histórico das despesas no resultado mensal (PostgreSQL real, dados fictícios):
 * encerrar/arquivar uma despesa recorrente não a tira dos meses anteriores (antes: sumia de todos os meses);
 * reativar uma recorrente encerrada é recusado; despesas em outra moeda ficam à parte (R2); a saúde financeira usa a
 * mesma regra; isolamento entre empresas.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Expense history in the monthly result (§35)', () => {
  const tz = 'America/Sao_Paulo'
  let db: PrismaClient, expenses: ExpensesService, commerce: CommerceService
  const org = uuid(), foreign = uuid(), admin = uuid()
  const timeline = { log: jest.fn() }
  const p = localParts(new Date(), tz)
  const two = (n: number) => String(n).padStart(2, '0')
  const m = (d: number) => { const x = new Date(Date.UTC(p.year, p.month - 1 + d, 1)); return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, key: `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}` } }
  const prev2 = m(-2), prev = m(-1), cur = m(0), next = m(1)
  const total = async (month: string, orgId = org) => (await expenses.getMonthlyFinancialResult(orgId, month)).totalExpensesMonth
  const recurring = (title: string, amountCents: number, orgId = org) =>
    expenses.create(orgId, null, { title, amountCents, category: 'HOUSING', type: 'FIXED', recurrence: 'MONTHLY', occurredAt: zonedAt(prev2.y, prev2.mo, 5, 12, tz).toISOString() } as any)

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Despesas §35 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: tz })) })
    await db.user.create({ data: { id: admin, orgId: org, role: 'ADMIN', active: true, email: `u-${admin}@exemplo.invalid` } })
    expenses = new ExpensesService(db as any, timeline as any)
    commerce = new CommerceService(db as any)
  })
  afterAll(async () => {
    await db.auditEvent.deleteMany({ where: { orgId: { in: [org, foreign] } } }) // §36: expense edits are audited
    await db.expense.deleteMany({ where: { orgId: { in: [org, foreign] } } })
    await db.user.deleteMany({ where: { orgId: org } })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('archiving a recurring expense keeps it in every month up to the archive month, never after', async () => {
    const rent = await recurring('Aluguel fictício', 100000)
    const before = { prev2: await total(prev2.key), prev: await total(prev.key), cur: await total(cur.key) }
    expect(before).toEqual({ prev2: 100000, prev: 100000, cur: 100000 })
    await expenses.delete(org, rent.id, admin)
    const archived = await db.expense.findUniqueOrThrow({ where: { id: rent.id } })
    expect(archived.isActive).toBe(false)
    expect(archived.endedAt).toBeInstanceOf(Date)
    // Before §35 every month dropped to 0 here.
    expect({ prev2: await total(prev2.key), prev: await total(prev.key), cur: await total(cur.key) }).toEqual(before)
    expect(await total(next.key)).toBe(0)
    // Idempotent: archiving again keeps the first end date.
    await expenses.delete(org, rent.id, admin)
    expect((await db.expense.findUniqueOrThrow({ where: { id: rent.id } })).endedAt).toEqual(archived.endedAt)
    // The commerce financial health uses the same rule.
    const health = await commerce.health(org, prev.key)
    expect(health.currencies.find((c: any) => c.currency === 'BRL')).toMatchObject({ expensesCents: 0 }) // unclassified (no currency) stays out of health, as before
    expect(health.recentExpenses.map((e: any) => e.id)).toContain(rent.id)
    expect((await commerce.health(org, next.key)).recentExpenses.map((e: any) => e.id)).not.toContain(rent.id)
  })

  it('deactivating through update records the end once, concurrently; reactivating an ended expense is refused', async () => {
    const net = await recurring('Internet fictícia', 20000)
    await Promise.all([1, 2, 3].map(() => expenses.update(org, net.id, admin, { isActive: false } as any)))
    const ended = await db.expense.findUniqueOrThrow({ where: { id: net.id } })
    expect(ended.endedAt).toBeInstanceOf(Date)
    expect(await total(prev.key)).toBe(120000) // rent + internet, both ended this month
    await expect(expenses.update(org, net.id, admin, { isActive: true } as any)).rejects.toBeInstanceOf(ConflictException)
    expect((await db.expense.findUniqueOrThrow({ where: { id: net.id } })).isActive).toBe(false)
    expect(await total(prev.key)).toBe(120000)
  })

  it('legacy archived recurring expenses (inactive, no end date) keep the previous behavior until an owner decision', async () => {
    await db.expense.create({ data: { orgId: org, title: 'Legado arquivado', amountCents: 5000, category: 'OTHER', type: 'FIXED', recurrence: 'MONTHLY', isActive: false, occurredAt: zonedAt(prev2.y, prev2.mo, 1, 12, tz) } })
    expect(await total(prev.key)).toBe(120000)
  })

  it('expenses in another currency stay apart (R2); no currency = organization currency', async () => {
    const at = zonedAt(prev.y, prev.mo, 20, 12, tz)
    await db.expense.create({ data: { orgId: org, title: 'Software em dólar', amountCents: 3000, currency: 'USD', category: 'OPERATIONS', type: 'VARIABLE', occurredAt: at } })
    await db.expense.create({ data: { orgId: org, title: 'Material em real', amountCents: 700, currency: 'BRL', category: 'OPERATIONS', type: 'VARIABLE', occurredAt: at } })
    const r: any = await expenses.getMonthlyFinancialResult(org, prev.key)
    expect(r.totalExpensesMonth).toBe(120700)
    expect(r.expensesOtherCurrencies).toEqual([{ currency: 'USD', totalExpenses: 3000, count: 1 }])
    expect(r.netMonthlyResult).toBe(-120700)
    const s: any = await expenses.summary(org, prev.key)
    expect(s).toMatchObject({ totalExpenses: 120700, currency: 'BRL', otherCurrencies: [{ currency: 'USD', totalExpenses: 3000 }] })
  })

  it('isolation: another company neither sees nor archives these expenses', async () => {
    const rent = await db.expense.findFirstOrThrow({ where: { orgId: org, title: 'Aluguel fictício' } })
    await expect(expenses.delete(foreign, rent.id, null)).rejects.toBeInstanceOf(NotFoundException)
    await expect(expenses.update(foreign, rent.id, null, { isActive: true } as any)).rejects.toBeInstanceOf(NotFoundException)
    expect(await total(prev.key, foreign)).toBe(0)
  })
})
