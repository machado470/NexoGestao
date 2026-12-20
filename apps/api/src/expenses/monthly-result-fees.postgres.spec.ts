import { Test } from '@nestjs/testing'
import { UnauthorizedException } from '@nestjs/common'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { ExpensesController } from './expenses.controller'
import { ExpensesService } from './expenses.service'
import { TimelineService } from '../timeline/timeline.service'
import { FinancialLedgerService } from '../finance/financial-ledger'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { localParts, zonedAt } from '../common/finance/receipt-ledger'

/**
 * §34 — ADR 0006 opção B no resultado mensal (real PostgreSQL): taxas pela data da liquidação, anulação como lançamento
 * inverso no mês da anulação, resultado depois de taxas ao lado do antes de taxas (preservado), só a moeda da empresa,
 * POS e cobranças, isolamento entre empresas, rota só ADMIN ativo e conciliação intacta.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Monthly result after fees (ADR 0006 option B, §34)', () => {
  const tz = 'America/Sao_Paulo'
  let app: any, db: PrismaClient, ledger: FinancialLedgerService, expenses: ExpensesService
  const org = uuid(), foreign = uuid()
  const users = { admin: uuid(), manager: uuid(), staff: uuid(), viewer: uuid(), inactive: uuid(), foreignAdmin: uuid() }
  const customers: Record<string, string> = {}
  const now = new Date()
  const p = localParts(now, tz)
  const two = (n: number) => String(n).padStart(2, '0')
  const current = `${p.year}-${two(p.month)}`
  const m = (d: number) => { const x = new Date(Date.UTC(p.year, p.month - 1 + d, 1)); return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, key: `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}` } }
  const prev = m(-1), prev2 = m(-2)

  const pay = async (orgId: string, amountCents: number, at: Date, currency = 'BRL') => {
    const charge = await db.charge.create({ data: { orgId, customerId: customers[orgId], amountCents, currency, dueDate: at, status: 'PAID', paidAt: at } })
    const payment = await db.payment.create({ data: { orgId, chargeId: charge.id, amountCents, method: 'CARD', paidAt: at } })
    return db.financialReceiptEntry.findFirstOrThrow({ where: { orgId, sourceId: payment.id } })
  }
  const settle = (orgId: string, actor: string, entryId: string, feeCents: number, settledAt: Date) =>
    ledger.settle(orgId, actor, entryId, { entryKey: 'mr-' + uuid(), feeCents, settledAt: settledAt.toISOString(), reference: 'EXTRATO-FICTICIO' } as any)
  const result = (month: string, orgId = org): Promise<any> => expenses.getMonthlyFinancialResult(orgId, month)
  const http = (who: string, role: string, tenant = org, month = prev.key) =>
    request(app.getHttpServer()).get(`/expenses/monthly-result?month=${month}`).set('x-test-actor', who).set('x-test-role', role).set('x-test-org', tenant)

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Resultado §34 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: tz })) })
    const list: Array<[string, string, string, boolean]> = [
      [users.admin, org, 'ADMIN', true], [users.manager, org, 'MANAGER', true], [users.staff, org, 'STAFF', true], [users.viewer, org, 'VIEWER', true],
      [users.inactive, org, 'ADMIN', false], [users.foreignAdmin, foreign, 'ADMIN', true],
    ]
    await db.user.createMany({ data: list.map(([id, orgId, role, active]) => ({ id, orgId, role: role as any, active, email: `u-${id}@exemplo.invalid` })) })
    for (const o of [org, foreign]) customers[o] = (await db.customer.create({ data: { orgId: o, name: 'Cliente Fictício §34', phone: '1190034' + o.slice(0, 4) } })).id
    const module = await Test.createTestingModule({
      controllers: [ExpensesController],
      providers: [ExpensesService, FinancialLedgerService, RolesGuard, ActiveUserGuard, { provide: PrismaService, useValue: db }, { provide: TimelineService, useValue: {} }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest()
          if (!req.headers['x-test-actor']) throw new UnauthorizedException()
          req.user = { sub: req.headers['x-test-actor'], userId: req.headers['x-test-actor'], orgId: req.headers['x-test-org'], role: req.headers['x-test-role'] }
          return true
        },
      })
      .compile()
    app = module.createNestApplication()
    await app.init()
    ledger = module.get(FinancialLedgerService)
    expenses = module.get(ExpensesService)
  })

  afterAll(async () => {
    await app?.close()
    const where = { orgId: { in: [org, foreign] } }
    for (const k of ['auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'payment', 'charge', 'expense', 'customer', 'user']) await (db as any)[k].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('fees by settlement date; the result after fees is the result before fees minus the month fees', async () => {
    // Two months ago: card R$ 600,00 received on the 20th, settled on the 2nd of the previous month (fee R$ 15,00).
    const a = await pay(org, 60000, zonedAt(prev2.y, prev2.mo, 20, 12, tz))
    await settle(org, users.admin, a.id, 1500, zonedAt(prev.y, prev.mo, 2, 10, tz))
    // Previous month: card R$ 400,00 settled the same month (fee R$ 10,00) and an expense of R$ 300,00.
    const b = await pay(org, 40000, zonedAt(prev.y, prev.mo, 5, 12, tz))
    await settle(org, users.admin, b.id, 1000, zonedAt(prev.y, prev.mo, 7, 10, tz))
    await db.expense.create({ data: { orgId: org, title: 'Aluguel fictício', amountCents: 30000, category: 'HOUSING', type: 'VARIABLE', occurredAt: zonedAt(prev.y, prev.mo, 10, 12, tz) } })

    const older = await result(prev2.key)
    expect(older).toMatchObject({ totalRevenueMonth: 60000, netMonthlyResult: 60000, feesMonth: 0, netMonthlyResultAfterFees: 60000 })
    const r = await result(prev.key)
    // Cash basis (B4): the fee of the receipt from two months ago falls in the month of its settlement.
    expect(r).toMatchObject({
      totalRevenueMonth: 40000, totalExpensesMonth: 30000, netMonthlyResult: 10000,
      feesMonth: 2500, netMonthlyResultAfterFees: 7500, feesBasis: 'SETTLEMENT_DATE_WITH_VOID_REVERSAL',
      feesBreakdown: { settlementFeesCents: 2500, voidedFeesCents: 0 },
      feesByOrigin: { charges: { feesCents: 2500, settlementsCount: 2 }, pos: { feesCents: 0 } },
      feesOtherCurrencies: [],
    })
    // Same number as the ledger summary of the month.
    const summary = await ledger.summary(org, prev.key)
    expect(r.feesMonth).toBe(summary.rows.filter((x: any) => x.currency === 'BRL').reduce((t: number, x: any) => t + x.feesCents, 0))
  })

  it('a void is a reversal in the month of the void: closed months never change, the current month can be negative', async () => {
    const before = await result(prev.key)
    const active = await db.receiptSettlement.findMany({ where: { orgId: org, status: 'ACTIVE' }, orderBy: { feeCents: 'asc' } })
    for (const s of active) await ledger.voidSettlement(org, users.admin, s.id, { reason: 'Conferência do extrato (fictício)' } as any)
    expect(await result(prev.key)).toEqual(before)
    const cur = await result(current)
    // Nothing received this month: before fees 0; fees −R$ 25,00 (B3); after fees +R$ 25,00.
    expect(cur).toMatchObject({ netMonthlyResult: 0, feesMonth: -2500, netMonthlyResultAfterFees: 2500, feesBreakdown: { settlementFeesCents: 0, voidedFeesCents: 2500 } })
    expect(cur.feesByOrigin.charges).toMatchObject({ voidedSettlementsCount: 2, settlementsCount: 0 })
    // Re-settled now with the right fee (R$ 12,00): −25 + 12.
    await settle(org, users.admin, active[0].entryId, 1200, new Date(now.getTime() - 1000))
    expect(await result(current)).toMatchObject({ feesMonth: -1300, netMonthlyResultAfterFees: 1300 })
    expect(await result(prev.key)).toEqual(before)
  })

  it('other currencies stay apart and another company sees nothing', async () => {
    const usd = await pay(org, 10000, zonedAt(prev.y, prev.mo, 15, 12, tz), 'USD')
    await settle(org, users.admin, usd.id, 400, zonedAt(prev.y, prev.mo, 16, 12, tz))
    const r = await result(prev.key)
    expect(r).toMatchObject({ feesMonth: 2500, netMonthlyResultAfterFees: 7500, feesOtherCurrencies: [{ currency: 'USD', feesCents: 400 }] })
    const f = await result(prev.key, foreign)
    expect(f).toMatchObject({ totalRevenueMonth: 0, netMonthlyResult: 0, feesMonth: 0, netMonthlyResultAfterFees: 0, feesOtherCurrencies: [] })
  })

  it('route: active ADMIN of the company only; organization from the session; reconciliation intact', async () => {
    const ok = await http(users.admin, 'ADMIN')
    expect(ok.status).toBe(200)
    expect(ok.body).toMatchObject({ feesMonth: 2500, netMonthlyResultAfterFees: 7500, netMonthlyResult: 10000 })
    for (const [who, role] of [[users.manager, 'MANAGER'], [users.staff, 'STAFF'], [users.viewer, 'VIEWER'], [users.staff, 'OPERADOR'], [users.viewer, 'FINANCEIRO']]) {
      expect((await http(who, role)).status).toBe(403)
    }
    expect((await http(users.inactive, 'ADMIN')).status).toBe(403)
    expect((await http(users.foreignAdmin, 'ADMIN', org)).status).toBe(403) // a user of another company claiming this one
    const foreignView = await http(users.foreignAdmin, 'ADMIN', foreign)
    expect(foreignView.body).toMatchObject({ feesMonth: 0, totalRevenueMonth: 0 })
    expect((await request(app.getHttpServer()).get('/expenses/monthly-result')).status).toBe(401)
    expect((await ledger.reconcile(org)).status).toBe('MATCHED')
    expect(await db.financialReceiptEntry.count({ where: { orgId: org } })).toBe(3)
  })
})
