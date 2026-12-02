import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { PaymentDisputesService } from './payment-disputes.service'
import { FinancialLedgerService } from './financial-ledger'
import { retroactiveChanges } from './financial-reports'
import { ADR0007_RULES_ACTIVE, closeThrough, closingView, simulateChargebacks, simulateFullRefundRule, timezoneChangeDecision } from './adr0007-proposals'
import { ExpensesService } from '../expenses/expenses.service'
import { localParts, zonedAt } from '../common/finance/receipt-ledger'
// eslint-disable-next-line @typescript-eslint/no-var-requires
const legacy = require('../../scripts/legacy-recurring-expenses.js')

/**
 * §37 — preparação técnica da ADR 0007 em PostgreSQL real com empresas fictícias (criadas e removidas pelo teste).
 * Cada opção recomendada é simulada sobre o resultado mensal oficial, que **não muda** (nenhuma regra ativada):
 * chargeback C (perda e reversão), fechamento B (ajustes no 1º mês aberto, conferidos com o relatório retroativo da §36),
 * bloqueio de fuso, estorno integral (decisão 4) e a recuperação controlada das recorrentes antigas (decisão 5, a única
 * que grava — executada aqui só nas empresas fictícias, como ensaio).
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('ADR 0007 proposals — simulation (§37, nothing active)', () => {
  jest.setTimeout(90000)
  const tz = 'America/Sao_Paulo'
  let db: PrismaClient, disputes: PaymentDisputesService, expenses: ExpensesService, ledger: FinancialLedgerService
  const org = uuid(), other = uuid()
  const timeline = { log: jest.fn(async () => undefined) }
  const p = localParts(new Date(), tz)
  const two = (n: number) => String(n).padStart(2, '0')
  const m = (d: number) => { const x = new Date(Date.UTC(p.year, p.month - 1 + d, 1)); return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, key: `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}` } }
  const prev3 = m(-3), prev2 = m(-2), prev = m(-1), cur = m(0)
  const months = [prev3.key, prev2.key, prev.key, cur.key]
  const figures = async (orgId: string, month: string) => {
    const r: any = await expenses.getMonthlyFinancialResult(orgId, month)
    return { revenue: r.totalRevenueMonth, refunded: r.refundedAmountMonth, expenses: r.totalExpensesMonth, fees: r.feesMonth, net: r.netMonthlyResult, after: r.netMonthlyResultAfterFees }
  }
  const all = async (orgId: string) => Object.fromEntries(await Promise.all(months.map(async (k) => [k, await figures(orgId, k)] as const)))
  const pay = async (orgId: string, amountCents: number, paidAt: Date, intent: string, method: 'CARD' | 'TRANSFER' = 'CARD') => {
    const customer = await db.customer.create({ data: { orgId, name: 'Cliente fictício §37', phone: '1192' + Math.floor(Math.random() * 1e7) } })
    const charge = await db.charge.create({ data: { orgId, customerId: customer.id, amountCents, dueDate: paidAt, status: 'PAID', paidAt } })
    const payment = await db.payment.create({ data: { orgId, chargeId: charge.id, amountCents, method, paidAt, externalRef: `stripe:${intent}` } })
    return { charge, payment }
  }

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, other].map((id) => ({ id, name: 'ADR 0007 §37 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: tz })) })
    disputes = new PaymentDisputesService(db as any, timeline as any)
    expenses = new ExpensesService(db as any, timeline as any)
    ledger = new FinancialLedgerService(db as any)
  })
  afterAll(async () => {
    const where = { orgId: { in: [org, other] } }
    for (const model of ['paymentDispute', 'auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'paymentRefund', 'payment', 'charge', 'customer', 'expense'])
      await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, other] } } })
    await db.$disconnect()
  })

  it('is not active: results are the live ones', () => expect(ADR0007_RULES_ACTIVE).toBe(false))

  it('chargeback C: loss in the month of the loss, reversal in the month of the win; live result and reconciliation unchanged', async () => {
    const s = await pay(org, 8000, zonedAt(prev3.y, prev3.mo, 10, 12, tz), 'pi_37_dp')
    const before = await all(org)
    const base = { orgId: org, chargeId: s.charge.id, paymentIntentId: 'pi_37_dp', providerDisputeId: 'dp_37_' + org, reason: 'fraudulent', amountCents: 8000, currency: 'brl', openedAt: zonedAt(prev2.y, prev2.mo, 2, 12, tz) }
    await disputes.record({ ...base, providerEventId: 'e1', status: 'needs_response' })
    await disputes.record({ ...base, providerEventId: 'e2', status: 'lost' })
    await disputes.record({ ...base, providerEventId: 'e2', status: 'lost' }) // repeated delivery
    let sim = await simulateChargebacks(db as any, org, tz)
    expect(sim.entries.map((e) => [e.kind, e.month, e.amountCents])).toEqual([['LOSS', cur.key, -8000]])
    await disputes.record({ ...base, providerEventId: 'e3', status: 'won' }) // after pre-arbitration
    sim = await simulateChargebacks(db as any, org, tz)
    expect(sim.entries.map((e) => [e.kind, e.amountCents])).toEqual([['LOSS', -8000], ['LOSS_REVERSAL', 8000]])
    expect(sim.byMonth).toEqual([{ month: cur.key, currency: 'BRL', amountCents: 0 }])
    expect(await all(org)).toEqual(before) // nothing booked
    expect((await ledger.reconcile(org)).status).toBe('MATCHED')
    expect((await simulateChargebacks(db as any, other, tz)).entries).toEqual([]) // isolation
  })

  it('closing B: closed months keep the frozen figures; retroactive changes become identified adjustments in the first open month', async () => {
    await pay(org, 10000, zonedAt(prev2.y, prev2.mo, 5, 12, tz), 'pi_37_a', 'TRANSFER')
    const keep = await db.expense.create({ data: { orgId: org, title: 'Aluguel fictício', amountCents: 3000, category: 'HOUSING', type: 'FIXED', recurrence: 'NONE', occurredAt: zonedAt(prev.y, prev.mo, 3, 12, tz), createdAt: zonedAt(prev.y, prev.mo, 3, 12, tz) } as any })
    const frozen = await all(org) // "ADMIN closes everything up to last month"
    // Retroactive operations recorded today: a manual receipt dated two months ago, a backdated expense, an edit of a closed month.
    await pay(org, 2500, zonedAt(prev2.y, prev2.mo, 20, 12, tz), 'pi_37_late', 'TRANSFER')
    await db.expense.create({ data: { orgId: org, title: 'Conta atrasada fictícia', amountCents: 700, category: 'OTHER', type: 'VARIABLE', recurrence: 'NONE', occurredAt: zonedAt(prev.y, prev.mo, 15, 12, tz) } as any })
    await expenses.update(org, keep.id, null, { amountCents: 3400 })
    const current = await all(org)
    expect(current[prev2.key].revenue - frozen[prev2.key].revenue).toBe(2500) // today the closed months move…
    const view = closingView({ months, closedThrough: prev.key, frozen, current })
    for (const k of [prev3.key, prev2.key, prev.key]) expect(view.months.find((x) => x.month === k)!.figures).toEqual(frozen[k]) // …under B they do not
    const open = view.months.find((x) => x.month === cur.key)!
    expect(open.adjustments.map((a) => [a.fromMonth, a.deltas.revenue ?? 0, a.deltas.expenses ?? 0])).toEqual([[prev2.key, 2500, 0], [prev.key, 0, 1100]])
    expect(open.figures.after).toBe(current[cur.key].after + 2500 - 1100)
    for (const k of Object.keys(frozen[cur.key])) {
      expect(view.months.reduce((n, x) => n + x.figures[k], 0)).toBe(months.reduce((n, mm) => n + (current as any)[mm][k], 0))
    }
    // The §36 retroactive report explains the same origin months (it is the list the adjustments screen would show).
    const report: any = await retroactiveChanges(db as any, org, cur.key)
    const origins = new Set(report.items.filter((i: any) => i.affectedMonth !== '*').map((i: any) => i.affectedMonth))
    expect(open.adjustments.every((a) => origins.has(a.fromMonth))).toBe(true)
  })

  it('timezone lock contract: refused once any month is closed; history of changes measurable from the audit', async () => {
    expect(timezoneChangeDecision({ closedThrough: prev.key, from: tz, to: 'America/Manaus' }).allowed).toBe(false)
    expect(timezoneChangeDecision({ closedThrough: null, from: tz, to: 'America/Manaus' }).allowed).toBe(true)
    // Nothing is wired: the settings write still accepts the change (decision 2 not taken).
    expect(await db.organization.update({ where: { id: other }, data: { timezone: 'America/Manaus' } })).toMatchObject({ timezone: 'America/Manaus' })
    await db.organization.update({ where: { id: other }, data: { timezone: tz } })
  })

  it('full refund rule (decision 4): only fully refunded unsettled receipts would leave the alert', async () => {
    const full = await pay(other, 3000, zonedAt(prev.y, prev.mo, 1, 12, tz), 'pi_37_full', 'TRANSFER')
    const part = await pay(other, 2000, zonedAt(prev.y, prev.mo, 1, 12, tz), 'pi_37_part', 'TRANSFER')
    await db.paymentRefund.create({ data: { orgId: other, paymentId: full.payment.id, providerRefundId: 're_37_f_' + other, providerEventId: 'e', amountCents: 3000, currency: 'BRL', refundedAt: new Date() } })
    await db.paymentRefund.create({ data: { orgId: other, paymentId: part.payment.id, providerRefundId: 're_37_p_' + other, providerEventId: 'e', amountCents: 500, currency: 'BRL', refundedAt: new Date() } })
    expect(await simulateFullRefundRule(db as any, other)).toEqual([{ currency: 'BRL', unsettled: 2, wouldClose: 1, wouldCloseCents: 3000 }])
  })

  it('legacy recurring recovery (decision 5): refused without the approved fingerprint, exact impact, audited, idempotent and concurrency-safe', async () => {
    const mk = async (orgId: string, title: string, amountCents: number, start: { y: number; mo: number }, archived: { y: number; mo: number }) => {
      const e = await db.expense.create({ data: { orgId, title, amountCents, category: 'OTHER', type: 'FIXED', recurrence: 'MONTHLY', isActive: false, occurredAt: zonedAt(start.y, start.mo, 5, 12, tz) } as any })
      await db.$executeRaw`UPDATE "Expense" SET "updatedAt" = ${zonedAt(archived.y, archived.mo, 20, 12, tz)} WHERE id = ${e.id}`
      return e
    }
    await mk(org, 'Software antigo', 1000, prev3, prev2)
    await mk(org, 'Seguro antigo', 500, prev2, prev2)
    await mk(other, 'Outra empresa', 999, prev3, prev)
    const before = await all(org)
    const rep = (await legacy.report(db, org)).items[0]
    expect(rep.count).toBe(2)
    await expect(legacy.apply(db, org, 'f'.repeat(32))).rejects.toThrow('impressão digital')
    expect(await db.expense.count({ where: { orgId: org, endedAt: { not: null } } })).toBe(0)
    // Two operators run the approved recovery at the same time: one applies, the other finds nothing left.
    const runs = await Promise.all([legacy.apply(db, org, rep.fingerprint), legacy.apply(db, org, rep.fingerprint)])
    expect(runs.map((r: any) => r.applied).sort()).toEqual([0, 2])
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'EXPENSE_ENDED_AT_RECOVERED' } })).toBe(2)
    expect(await legacy.apply(db, org, rep.fingerprint)).toMatchObject({ applied: 0, alreadyApplied: true })
    const after = await all(org)
    for (const k of months) {
      const expected = rep.impactIfBackfilledWithUpdatedAt.filter((i: any) => i.month === k).reduce((n: number, i: any) => n + i.additionalExpensesCents, 0)
      expect(after[k].expenses - before[k].expenses).toBe(expected) // exactly the simulated impact, month by month
    }
    expect(after[cur.key]).toEqual(before[cur.key])
    expect(await db.expense.count({ where: { orgId: other, endedAt: null, recurrence: 'MONTHLY', isActive: false } })).toBe(1) // isolation
  })

  // §38 — consolidated proposal: reprocessing, partial failure, reversals across closings, isolation and history.
  it('§38 chargeback reprocessing: re-delivered events and repeated simulations give the same entries; live result unchanged', async () => {
    const first = await simulateChargebacks(db as any, org, tz)
    const before = await all(org)
    const dispute = await db.paymentDispute.findFirstOrThrow({ where: { orgId: org } })
    const base = { orgId: org, chargeId: dispute.chargeId, paymentIntentId: 'pi_37_dp', providerDisputeId: dispute.providerDisputeId, reason: 'fraudulent', amountCents: 8000, currency: 'brl', openedAt: dispute.openedAt }
    await Promise.all([disputes.record({ ...base, providerEventId: 'e3', status: 'won' }), disputes.record({ ...base, providerEventId: 'e3', status: 'won' })])
    expect(await simulateChargebacks(db as any, org, tz)).toEqual(first)
    expect(await simulateChargebacks(db as any, org, tz)).toEqual(first)
    expect(await all(org)).toEqual(before)
    expect((await simulateChargebacks(db as any, other, tz)).entries).toEqual([])
  })

  it('§38 closing B over real figures across two closings: absorbed changes are not re-reported, closed months never move, totals equal live', async () => {
    let state = closeThrough({ months, closedThrough: null, frozen: {}, current: await all(org), month: prev3.key })
    await pay(org, 1200, zonedAt(prev3.y, prev3.mo, 25, 12, tz), 'pi_38_late', 'TRANSFER') // retroactive into the closed month
    let live = await all(org)
    let view = closingView({ months, ...state, current: live })
    expect(view.months[1].adjustments.map((a) => [a.fromMonth, a.deltas.revenue])).toEqual([[prev3.key, 1200]])
    state = closeThrough({ months, ...state, current: live, month: prev2.key })
    view = closingView({ months, ...state, current: live })
    expect(view.months[2].adjustments).toEqual([])
    const frozenFirst = view.months[0].figures
    await pay(org, 300, zonedAt(prev2.y, prev2.mo, 26, 12, tz), 'pi_38_late2', 'TRANSFER')
    live = await all(org)
    view = closingView({ months, ...state, current: live })
    expect(view.months[0].figures).toEqual(frozenFirst)
    expect(view.months[2].adjustments.map((a) => [a.fromMonth, a.deltas.revenue])).toEqual([[prev2.key, 300]])
    for (const k of Object.keys(live[cur.key])) {
      expect(view.months.reduce((n, x) => n + (x.figures[k] ?? 0), 0)).toBe(months.reduce((n, mm) => n + ((live as any)[mm][k] ?? 0), 0))
    }
    expect((await ledger.reconcile(org)).status).toBe('MATCHED')
  })

  it('§38 legacy recovery partial failure: an error after the first update rolls everything back; the approved rerun then applies once', async () => {
    const rep = (await legacy.report(db, other)).items[0]
    expect(rep.count).toBe(1)
    const failing = {
      $transaction: (fn: (tx: any) => Promise<unknown>) => db.$transaction((tx) => fn(new Proxy(tx, {
        get: (target: any, key) => key === 'auditEvent' ? { create: async () => { throw new Error('falha simulada de gravação da auditoria') } }
          : typeof target[key] === 'function' ? target[key].bind(target) : target[key],
      }))),
    }
    await expect(legacy.apply(failing, other, rep.fingerprint)).rejects.toThrow('falha simulada')
    expect(await db.expense.count({ where: { orgId: other, endedAt: { not: null } } })).toBe(0) // the update was rolled back
    expect(await db.auditEvent.count({ where: { orgId: other, action: 'EXPENSE_ENDED_AT_RECOVERED' } })).toBe(0)
    expect(await legacy.apply(db, other, rep.fingerprint)).toMatchObject({ applied: 1, alreadyApplied: false })
    expect(await db.auditEvent.count({ where: { orgId: other, action: 'EXPENSE_ENDED_AT_RECOVERED' } })).toBe(1)
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'EXPENSE_ENDED_AT_RECOVERED' } })).toBe(2) // the other company is untouched
  })
})
