import { actorSession } from '../auth/actor-session'
import { ConflictException, ServiceUnavailableException } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { PaymentDisputesService } from './payment-disputes.service'
import { FinancialReportsService } from './financial-reports'
import { FinancialLedgerService } from './financial-ledger'
import { ExpensesService } from '../expenses/expenses.service'
import { CommerceService } from '../commerce/commerce.service'
import { CommerceController } from '../commerce/commerce.controller'
import { OrganizationSettingsService } from '../organization-settings/organization-settings.service'
import { localParts, zonedAt } from '../common/finance/receipt-ledger'
// eslint-disable-next-line @typescript-eslint/no-var-requires
const legacyScript = require('../../scripts/legacy-recurring-expenses.js')

/**
 * §36 — lacunas G1–G5 da ADR 0007, só as correções que não dependem de decisão contábil (PostgreSQL real, dados
 * fictícios): contestações registradas sem efeito contábil (G1), detecção de alterações em meses anteriores (G2), saúde
 * financeira ao lado do resultado oficial (G3), estorno integral identificado nos alertas sem mudar a contagem (G4) e
 * recorrentes arquivadas antes da §35 informadas sem alteração (G5). Isolamento entre empresas em todos.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('ADR 0007 gaps — safe corrections (§36)', () => {
  jest.setTimeout(60000)
  const tz = 'America/Sao_Paulo'
  let db: PrismaClient, disputes: PaymentDisputesService, reports: FinancialReportsService, ledger: FinancialLedgerService
  let expenses: ExpensesService, commerce: CommerceService
  const org = uuid(), foreign = uuid(), admin = uuid(), adminPerson = uuid()
  const timeline = { log: jest.fn(async () => undefined) }
  const p = localParts(new Date(), tz)
  const two = (n: number) => String(n).padStart(2, '0')
  const m = (d: number) => { const x = new Date(Date.UTC(p.year, p.month - 1 + d, 1)); return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, key: `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}` } }
  const prev2 = m(-2), prev = m(-1), cur = m(0)
  const s: Record<string, any> = {}
  const result = (month: string, orgId = org) => expenses.getMonthlyFinancialResult(orgId, month)
  const money = (r: any) => ({ revenue: r.totalRevenueMonth, refunded: r.refundedAmountMonth, expenses: r.totalExpensesMonth, net: r.netMonthlyResult, after: r.netMonthlyResultAfterFees, fees: r.feesMonth })

  const pay = async (orgId: string, amountCents: number, intent: string, method: 'CARD' | 'TRANSFER' = 'CARD') => {
    const customer = await db.customer.create({ data: { orgId, name: 'Cliente fictício §36', phone: '1190000' + Math.floor(Math.random() * 10000) } })
    const paidAt = zonedAt(prev.y, prev.mo, 3, 12, tz)
    const charge = await db.charge.create({ data: { orgId, customerId: customer.id, amountCents, dueDate: paidAt, status: 'PAID', paidAt } })
    const payment = await db.payment.create({ data: { orgId, chargeId: charge.id, amountCents, method, paidAt, externalRef: `stripe:${intent}` } })
    return { charge, payment }
  }
  const dispute = (over: Partial<Parameters<PaymentDisputesService['record']>[0]> = {}) => ({
    orgId: org, chargeId: s.card.charge.id, paymentIntentId: 'pi_36_card', providerDisputeId: 'dp_36_a', providerEventId: 'evt_' + uuid(),
    status: 'needs_response', reason: 'fraudulent', amountCents: 5000, currency: 'brl', openedAt: zonedAt(cur.y, cur.mo, 1, 12, tz), ...over,
  })

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Lacunas §36 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: tz })) })
    await db.user.create({ data: { id: admin, orgId: org, role: 'ADMIN', active: true, email: `u-${admin}@exemplo.invalid`, person: { create: { id: adminPerson, orgId: org, name: 'Administrador', role: 'Gestão' } } } as any })
    disputes = new PaymentDisputesService(db as any, timeline as any)
    reports = new FinancialReportsService(db as any)
    ledger = new FinancialLedgerService(db as any)
    expenses = new ExpensesService(db as any, timeline as any)
    commerce = new CommerceService(db as any)
    // Last month (recorded today): a card payment (to be disputed), a transfer fully refunded and a card partially refunded.
    s.card = await pay(org, 5000, 'pi_36_card')
    s.full = await pay(org, 3000, 'pi_36_full', 'TRANSFER')
    s.partial = await pay(org, 2000, 'pi_36_partial')
    s.reversed = await pay(org, 1000, 'pi_36_reversed')
    const refundedAt = zonedAt(prev.y, prev.mo, 10, 12, tz)
    await db.paymentRefund.create({ data: { orgId: org, paymentId: s.full.payment.id, providerRefundId: 're_36_full_' + org, providerEventId: 'evt', amountCents: 3000, currency: 'BRL', refundedAt } })
    await db.paymentRefund.create({ data: { orgId: org, paymentId: s.partial.payment.id, providerRefundId: 're_36_part_' + org, providerEventId: 'evt', amountCents: 500, currency: 'BRL', refundedAt } })
    const toReverse = await db.paymentRefund.create({ data: { orgId: org, paymentId: s.reversed.payment.id, providerRefundId: 're_36_rev_' + org, providerEventId: 'evt', amountCents: 1000, currency: 'BRL', refundedAt } })
    await db.paymentRefund.update({ where: { id: toReverse.id }, data: { reversedAt: new Date(), reversalProviderEventId: 'evt2' } })
    s.foreign = await pay(foreign, 7000, 'pi_36_foreign')
  })
  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['paymentDispute', 'auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'paymentRefund', 'payment', 'charge', 'customer', 'expense', 'person', 'user'])
      await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('G1: records a dispute once, follows its state, never reopens it, and has no accounting effect', async () => {
    const before = { prev: money(await result(prev.key)), cur: money(await result(cur.key)), entries: await db.financialReceiptEntry.count({ where: { orgId: org } }),
      refunds: await db.paymentRefund.count({ where: { orgId: org } }), reconciliation: (await ledger.reconcile(org)).status }
    expect(before.reconciliation).toBe('MATCHED')

    expect((await disputes.record(dispute())).duplicate).toBe(false)
    expect((await disputes.record(dispute())).duplicate).toBe(true) // provider retry of the same state
    // Concurrent first deliveries of another dispute: one row, one audit.
    await Promise.all([1, 2, 3, 4].map(() => disputes.record(dispute({ providerDisputeId: 'dp_36_b', amountCents: 1500 }))))
    expect(await db.paymentDispute.count({ where: { orgId: org } })).toBe(2)
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'PAYMENT_DISPUTE_OPENED' } })).toBe(2)

    await disputes.record(dispute({ status: 'under_review' }))
    await disputes.record(dispute({ status: 'lost' }))
    const lost = await db.paymentDispute.findUniqueOrThrow({ where: { providerDisputeId: 'dp_36_a' } })
    expect(lost).toMatchObject({ status: 'lost', currency: 'BRL', amountCents: 5000, paymentId: s.card.payment.id })
    expect(lost.closedAt).toBeInstanceOf(Date)
    // A stale event arriving after the close is ignored (no reopening).
    expect((await disputes.record(dispute({ status: 'needs_response' }))).duplicate).toBe(true)
    expect((await db.paymentDispute.findUniqueOrThrow({ where: { providerDisputeId: 'dp_36_a' } })).status).toBe('lost')
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'PAYMENT_DISPUTE_UPDATED' } })).toBe(2)
    expect(timeline.log).toHaveBeenCalledWith(expect.objectContaining({ orgId: org, action: 'PAYMENT_DISPUTE_OPENED', chargeId: s.card.charge.id,
      metadata: expect.objectContaining({ amountCents: 5000, currency: 'BRL', accountingEffect: false }) }))

    // Refusals: payment not reconciled yet (retry), another company's charge, amount above the payment, other currency.
    await expect(disputes.record(dispute({ providerDisputeId: 'dp_36_c', paymentIntentId: 'pi_36_unknown' }))).rejects.toBeInstanceOf(ServiceUnavailableException)
    await expect(disputes.record(dispute({ orgId: foreign, providerDisputeId: 'dp_36_d' }))).rejects.toBeInstanceOf(ServiceUnavailableException)
    await expect(disputes.record(dispute({ providerDisputeId: 'dp_36_e', amountCents: 5001 }))).rejects.toBeInstanceOf(ConflictException)
    await expect(disputes.record(dispute({ providerDisputeId: 'dp_36_f', currency: 'usd' }))).rejects.toBeInstanceOf(ConflictException)
    // The same provider dispute id claimed for another company's payment is refused.
    await expect(disputes.record({ ...dispute({ providerDisputeId: 'dp_36_b' }), orgId: foreign, chargeId: s.foreign.charge.id, paymentIntentId: 'pi_36_foreign', amountCents: 1500 }))
      .rejects.toBeInstanceOf(ConflictException)

    // Alerts: only the open dispute, per currency; another company sees nothing.
    const alerts = await reports.alerts(org)
    expect(alerts.openDisputes).toMatchObject({ count: 1, byCurrency: [{ currency: 'BRL', count: 1, amountCents: 1500 }], accountingEffect: false })
    expect((await reports.alerts(foreign)).openDisputes.count).toBe(0)

    // No accounting effect at all.
    expect({ prev: money(await result(prev.key)), cur: money(await result(cur.key)), entries: await db.financialReceiptEntry.count({ where: { orgId: org } }),
      refunds: await db.paymentRefund.count({ where: { orgId: org } }), reconciliation: (await ledger.reconcile(org)).status }).toEqual(before)
  })

  it('G4: a fully refunded unsettled receipt is identified in the alert, the count is unchanged', async () => {
    const later = await reports.alerts(org, new Date(Date.now() + 40 * 86_400_000))
    const o = later.overdueSettlements
    expect(o.count).toBe(4) // card, transfer (fully refunded), partial and reversed-refund receipts: still pending (owner decision)
    expect(o.fullyRefundedCount).toBe(1)
    const byAmount = Object.fromEntries(o.items.map((i: any) => [i.amountCents, { refundedCents: i.refundedCents, fullyRefunded: i.fullyRefunded }]))
    expect(byAmount).toEqual({
      5000: { refundedCents: 0, fullyRefunded: false },
      3000: { refundedCents: 3000, fullyRefunded: true },
      2000: { refundedCents: 500, fullyRefunded: false },
      1000: { refundedCents: 0, fullyRefunded: false }, // the refund was reversed
    })
    expect((await reports.alerts(foreign, new Date(Date.now() + 40 * 86_400_000))).overdueSettlements).toMatchObject({ count: 1, fullyRefundedCount: 0 })
  })

  it('G2: every expense edit is audited with before/after, serialized under concurrency', async () => {
    const e = await expenses.create(org, admin, { title: 'Material fictício', amountCents: 100, category: 'OTHER', type: 'VARIABLE', occurredAt: new Date().toISOString(), currency: 'BRL' } as any)
    await Promise.all([101, 102, 103].map((amountCents) => expenses.update(org, e.id, admin, { amountCents } as any)))
    const chain = await db.auditEvent.findMany({ where: { orgId: org, action: 'EXPENSE_UPDATED', entityId: e.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    expect(chain).toHaveLength(3)
    // Each edit saw the previous one's result: before = previous after.
    expect((chain[0].metadata as any).before.amountCents).toBe(100)
    for (let i = 1; i < chain.length; i++) expect((chain[i].metadata as any).before.amountCents).toBe((chain[i - 1].metadata as any).after.amountCents)
    expect((chain[2].metadata as any).after.amountCents).toBe((await db.expense.findUniqueOrThrow({ where: { id: e.id } })).amountCents)
    await expect(expenses.update(foreign, e.id, admin, { amountCents: 1 } as any)).rejects.toThrow('Despesa não encontrada')
    await expenses.delete(org, e.id, admin)
    expect(await db.auditEvent.findFirst({ where: { orgId: org, action: 'EXPENSE_DELETED', entityId: e.id } })).toMatchObject({ metadata: { before: { amountCents: expect.any(Number) }, after: null } })
  })

  it('G2: lists changes recorded this month that alter earlier months (read-only), and nothing else', async () => {
    // Settlement credited last month, recorded today (ADR 0006 B: the fee belongs to last month).
    const entry = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'CHARGE_PAYMENT', sourceId: s.partial.payment.id } })
    await ledger.settle(org, admin, entry.id, { entryKey: 'st-' + uuid(), feeCents: 40, settledAt: zonedAt(prev.y, prev.mo, 20, 12, tz).toISOString() } as any)
    // Expenses recorded this month: one backdated; one created today and moved into an earlier month; a recurring one
    // starting two months ago and edited; one backdated and deleted (net effect on earlier months: none → not listed).
    await expenses.create(org, admin, { title: 'Conta atrasada', amountCents: 700, category: 'OTHER', type: 'VARIABLE', occurredAt: zonedAt(prev.y, prev.mo, 8, 12, tz).toISOString() } as any)
    const moved = await expenses.create(org, admin, { title: 'Movida', amountCents: 800, category: 'OTHER', type: 'VARIABLE', occurredAt: new Date().toISOString() } as any)
    await expenses.update(org, moved.id, admin, { occurredAt: zonedAt(prev2.y, prev2.mo, 8, 12, tz).toISOString() } as any)
    const rent = await expenses.create(org, admin, { title: 'Aluguel', amountCents: 1000, category: 'HOUSING', type: 'FIXED', recurrence: 'MONTHLY', occurredAt: zonedAt(prev2.y, prev2.mo, 5, 12, tz).toISOString() } as any)
    await expenses.update(org, rent.id, admin, { amountCents: 1200 } as any)
    const gone = await expenses.create(org, admin, { title: 'Engano', amountCents: 50, category: 'OTHER', type: 'VARIABLE', occurredAt: zonedAt(prev.y, prev.mo, 9, 12, tz).toISOString() } as any)
    await expenses.delete(org, gone.id, admin)
    // Expenses recorded in earlier months (fictitious history), changed this month: amount edit, rename only (not
    // listed), recurring amount edit (every month since its start), recurring end (§35 keeps earlier months: not
    // listed) and a deletion.
    const old = (title: string, amountCents: number, month: { y: number; mo: number }, recurrence: 'NONE' | 'MONTHLY' = 'NONE') => db.expense.create({ data: {
      orgId: org, title, amountCents, category: 'OTHER', type: recurrence === 'MONTHLY' ? 'FIXED' : 'VARIABLE', recurrence, occurredAt: zonedAt(month.y, month.mo, 6, 12, tz), createdAt: zonedAt(month.y, month.mo, 6, 13, tz) } })
    const edited = await old('Antiga editada', 900, prev)
    await expenses.update(org, edited.id, admin, { amountCents: 950 } as any)
    const renamed = await old('Antiga', 400, prev)
    await expenses.update(org, renamed.id, admin, { title: 'Antiga renomeada' } as any)
    const oldRent = await old('Aluguel antigo', 2000, prev2, 'MONTHLY')
    await expenses.update(org, oldRent.id, admin, { amountCents: 2100 } as any)
    await expenses.update(org, oldRent.id, admin, { isActive: false } as any)
    const deleted = await old('Antiga excluída', 300, prev)
    await expenses.delete(org, deleted.id, admin)

    const report = await reports.retroactiveChanges(org, cur.key)
    const kinds = report.items.map((i: any) => `${i.kind}:${i.affectedMonth}:${i.amountCents}`).sort()
    expect(kinds).toEqual([
      `EXPENSE_CREATED:${prev.key}:-700`,
      `EXPENSE_CREATED:${prev2.key}:-800`, // created today, then moved into an earlier month (current state)
      `EXPENSE_CREATED:${prev2.key}:-1200`, // recurring from two months ago (current amount)
      `EXPENSE_DELETED:${prev.key}:300`,
      `EXPENSE_UPDATED:${prev.key}:-50`,
      `EXPENSE_UPDATED:${prev2.key}:-100`, // recurring amount: every month since the start
      `RECEIPT_ENTRY:${prev.key}:-1000`, // the refund later reversed (its reversal is recorded on today's date)
      `RECEIPT_ENTRY:${prev.key}:-3000`,
      `RECEIPT_ENTRY:${prev.key}:-500`,
      `RECEIPT_ENTRY:${prev.key}:1000`,
      `RECEIPT_ENTRY:${prev.key}:2000`,
      `RECEIPT_ENTRY:${prev.key}:3000`,
      `RECEIPT_ENTRY:${prev.key}:5000`,
      `SETTLEMENT:${prev.key}:40`,
    ].sort())
    expect(report.items.find((i: any) => i.kind === 'EXPENSE_UPDATED' && i.amountCents === -100).detail).toMatch(/recorrente/)
    expect(report.byAffectedMonth).toEqual([{ month: prev2.key, count: 3 }, { month: prev.key, count: 11 }])
    // Nothing recorded this month counts in a later month; the previous recording month has nothing; isolation.
    expect((await reports.retroactiveChanges(org, prev.key)).count).toBe(0)
    expect((await reports.retroactiveChanges(foreign, cur.key)).items.map((i: any) => i.kind)).toEqual(['RECEIPT_ENTRY'])

    // A timezone change is listed as affecting every month.
    await new OrganizationSettingsService(db as any).updateOrganizationSettings(org, { timezone: 'America/Manaus', expected: { timezone: tz } } as any, actorSession({ sub: admin, personId: adminPerson, orgId: org, sessionVersion: 0, exp: 4_102_444_800 }))
    const tzReport = await reports.retroactiveChanges(org, cur.key)
    expect(tzReport.items.find((i: any) => i.kind === 'TIMEZONE_CHANGED')).toMatchObject({ affectedMonth: '*', detail: expect.stringContaining('America/Sao_Paulo') })
    await new OrganizationSettingsService(db as any).updateOrganizationSettings(org, { timezone: tz, expected: { timezone: 'America/Manaus' } } as any, actorSession({ sub: admin, personId: adminPerson, orgId: org, sessionVersion: 0, exp: 4_102_444_800 }))
  })

  it('G3: financial health keeps its numbers and shows the official result with the differences explained', async () => {
    await expenses.create(org, admin, { title: 'Sem moeda', amountCents: 300, category: 'OTHER', type: 'VARIABLE', occurredAt: zonedAt(prev.y, prev.mo, 12, 12, tz).toISOString() } as any)
    const controller = new CommerceController(commerce, expenses)
    const own = await commerce.health(org, prev.key)
    const both: any = await controller.health(org, prev.key)
    expect({ ...both, officialResult: undefined, differences: undefined }).toEqual({ ...own, officialResult: undefined, differences: undefined })
    const official = await result(prev.key)
    expect(both.officialResult).toMatchObject({ month: prev.key, currency: 'BRL', netMonthlyResultAfterFees: official.netMonthlyResultAfterFees, totalExpensesMonth: official.totalExpensesMonth })
    const fields = both.differences.map((d: any) => d.field)
    expect(fields).toEqual(expect.arrayContaining(['expenses', 'result']))
    expect(both.differences.find((d: any) => d.field === 'result')).toMatchObject({ healthCents: null, officialCents: official.netMonthlyResultAfterFees })
    // Without the authority (e.g. a unit test wiring), the operational view is returned as before.
    expect(await new CommerceController(commerce).health(org, prev.key)).toEqual(own)
  })

  it('G5: recurring expenses archived before §35 are reported, never counted or changed', async () => {
    const legacy = await db.expense.create({ data: { orgId: org, title: 'Recorrente antiga', amountCents: 4000, category: 'HOUSING', type: 'FIXED', recurrence: 'MONTHLY',
      occurredAt: zonedAt(prev2.y, prev2.mo, 1, 12, tz), isActive: false } })
    const r = await result(prev.key)
    expect(r.legacyArchivedRecurring).toEqual({ count: 1, amountCents: 4000, otherCurrenciesCount: 0 })
    const without = await db.expense.findMany({ where: { orgId: org, id: { not: legacy.id } } })
    expect(without.length).toBeGreaterThan(0)
    const before = await db.expense.findUniqueOrThrow({ where: { id: legacy.id } })
    const rep = await legacyScript.report(db, org)
    expect(rep).toMatchObject({ readOnly: true, organizations: 1 })
    expect(rep.items[0].expenses[0]).toMatchObject({ id: legacy.id, startMonth: prev2.key, candidateEndMonth: cur.key, monthsThatWouldCount: 3 })
    expect(rep.items[0].impactIfBackfilledWithUpdatedAt).toEqual([prev2.key, prev.key, cur.key].map((month) => ({ month, currency: 'BRL', additionalExpensesCents: 4000 })))
    expect(await db.expense.findUniqueOrThrow({ where: { id: legacy.id } })).toEqual(before)
    expect((await legacyScript.report(db, foreign)).organizations).toBe(0)
  })
})
