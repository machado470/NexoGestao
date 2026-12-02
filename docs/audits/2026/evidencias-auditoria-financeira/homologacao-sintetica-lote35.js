// §35 — ensaio sintético (banco isolado e descartável, dados fictícios): quais operações alteram meses passados do
// resultado mensal hoje. Mede cada vetor com a ferramenta de fotografia/comparação da homologação
// (apps/api/scripts/financial-month-snapshot.js) — base da análise de fechamento mensal (ADR 0007, proposta).
// Uso: `pnpm exec nest build` em apps/api e `node homologacao-sintetica-lote35.js <url-do-banco-isolado>`.
const { PrismaClient } = require('@prisma/client')
const { randomUUID: uuid } = require('crypto')
const R = require('path').resolve(__dirname, '../../../../apps/api')
const { snapshot, compare, months: range } = require(R + '/scripts/financial-month-snapshot')
const { ExpensesService } = require(R + '/dist/expenses/expenses.service')
const { FinancialLedgerService } = require(R + '/dist/finance/financial-ledger')
const { PaymentRefundsService } = require(R + '/dist/finance/payment-refunds.service')
const { localParts, zonedAt } = require(R + '/dist/common/finance/receipt-ledger')
const url = process.argv[2]
if (!url || /production|prod\b/i.test(url)) throw new Error('Informe um banco isolado e descartável.')
const db = new PrismaClient({ datasources: { db: { url } } })
const timeline = { log: async () => undefined, logInTransaction: async () => undefined }
const expenses = new ExpensesService(db, timeline), ledger = new FinancialLedgerService(db), refunds = new PaymentRefundsService(db, timeline)

;(async () => {
  const tz = 'America/Sao_Paulo', org = uuid(), foreign = uuid(), admin = uuid()
  const p = localParts(new Date(), tz), two = (n) => String(n).padStart(2, '0')
  const m = (d) => { const x = new Date(Date.UTC(p.year, p.month - 1 + d, 1)); return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, key: `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}` } }
  const [m3, m2, m1, m0] = [m(-3), m(-2), m(-1), m(0)]
  const list = range(m3.key, m0.key), closed = [m3.key, m2.key, m1.key]
  await db.organization.createMany({ data: [org, foreign].map((id, i) => ({ id, name: `Fechamento §35 ${i ? 'outra' : 'principal'}`, slug: 'h35-' + id.slice(0, 8), currency: 'BRL', timezone: tz })) })
  await db.user.create({ data: { id: admin, orgId: org, role: 'ADMIN', active: true, email: `h35-${admin}@exemplo.invalid` } })
  const cust = await db.customer.create({ data: { orgId: org, name: 'Cliente Fictício §35', phone: '1190035' + org.slice(0, 4) } })
  const pay = async (amountCents, at, method = 'CARD', ext) => {
    const charge = await db.charge.create({ data: { orgId: org, customerId: cust.id, amountCents, currency: 'BRL', dueDate: at, status: 'PAID', paidAt: at } })
    const payment = await db.payment.create({ data: { orgId: org, chargeId: charge.id, amountCents, method, paidAt: at, externalRef: ext } })
    return { charge, payment, entry: await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceId: payment.id } }) }
  }
  // Base: 3 meses fechados com recebimentos, liquidação com taxa, aluguel recorrente e uma despesa avulsa por mês.
  const base = []
  for (const x of [m3, m2, m1]) base.push(await pay(50000, zonedAt(x.y, x.mo, 10, 12, tz), 'CARD', `stripe:pi_${uuid()}`))
  for (const [i, x] of [m3, m2, m1].entries()) await ledger.settle(org, admin, base[i].entry.id, { entryKey: 'h35-' + uuid(), feeCents: 1250, settledAt: zonedAt(x.y, x.mo, 12, 12, tz).toISOString(), reference: 'EXTRATO-FICTICIO' })
  const rent = await expenses.create(org, admin, { title: 'Aluguel fictício', amountCents: 200000, category: 'HOUSING', type: 'FIXED', recurrence: 'MONTHLY', occurredAt: zonedAt(m3.y, m3.mo, 5, 12, tz).toISOString() })
  const oneOff = []
  for (const x of [m3, m2, m1]) oneOff.push(await expenses.create(org, admin, { title: 'Material fictício', amountCents: 8000, category: 'OPERATIONS', type: 'VARIABLE', occurredAt: zonedAt(x.y, x.mo, 15, 12, tz).toISOString() }))

  const out = { database: 'banco isolado descartável homolog35 (migrações do zero)', data: 'fictícios', months: list, closedMonths: closed, vectors: [] }
  let baseline = await snapshot(db, org, list)
  out.baseline = Object.fromEntries(list.map((k) => [k, { netMonthlyResult: baseline.months[k].result.netMonthlyResult, feesMonth: baseline.months[k].result.feesMonth, netMonthlyResultAfterFees: baseline.months[k].result.netMonthlyResultAfterFees }]))
  const vector = async (id, description, fn, expectation) => {
    await fn()
    const now = await snapshot(db, org, list)
    const c = compare(baseline, now, [m0.key])
    const changedMonths = [...new Set(c.blocking.map((x) => x.month))]
    out.vectors.push({ id, description, changesClosedMonths: changedMonths.length > 0, changedMonths, fields: [...new Set(c.blocking.map((x) => x.field))], expected: expectation, asExpected: (changedMonths.length > 0) === (expectation === 'altera') })
    baseline = now
  }

  await vector('V1', 'Estorno hoje (Stripe) de pagamento de mês fechado', () => refunds.record({ orgId: org, chargeId: base[0].charge.id, paymentIntentId: base[0].payment.externalRef.slice(7), providerRefundId: 're_' + uuid(), providerEventId: 'evt_' + uuid(), amountCents: 10000, currency: 'BRL', refundedAt: new Date() }), 'não altera')
  await vector('V2', 'Liquidação anulada hoje (ADR 0006 B)', async () => { const s = await db.receiptSettlement.findFirstOrThrow({ where: { orgId: org, entryId: base[1].entry.id, status: 'ACTIVE' } }); await ledger.voidSettlement(org, admin, s.id, { reason: 'Ensaio §35' }) }, 'não altera')
  await vector('V3', 'Despesa recorrente arquivada hoje (corrigido na §35)', () => expenses.delete(org, rent.id, admin), 'não altera')
  await vector('V4', 'Despesa em outra moeda (USD) com data em mês fechado — só o campo à parte muda; o resultado em BRL não (R2, §35)', () => db.expense.create({ data: { orgId: org, title: 'Software em dólar', amountCents: 4000, currency: 'USD', category: 'OPERATIONS', type: 'VARIABLE', occurredAt: zonedAt(m1.y, m1.mo, 20, 12, tz) } }), 'altera')
  await vector('V5', 'Pagamento manual registrado hoje com data de mês fechado (API aceita data passada)', () => pay(30000, zonedAt(m1.y, m1.mo, 25, 12, tz), 'PIX'), 'altera')
  await vector('V6', 'Liquidação registrada hoje com data de crédito em mês fechado', () => ledger.settle(org, admin, base[1].entry.id, { entryKey: 'h35-late-' + uuid(), feeCents: 900, settledAt: zonedAt(m1.y, m1.mo, 28, 12, tz).toISOString(), reference: 'EXTRATO-ATRASADO' }), 'altera')
  await vector('V7', 'Despesa avulsa criada hoje com data de mês fechado', () => expenses.create(org, admin, { title: 'Nota esquecida', amountCents: 5000, category: 'OTHER', type: 'VARIABLE', occurredAt: zonedAt(m2.y, m2.mo, 20, 12, tz).toISOString() }), 'altera')
  await vector('V8', 'Despesa avulsa de mês fechado editada', () => expenses.update(org, oneOff[0].id, admin, { amountCents: 9000 }), 'altera')
  await vector('V9', 'Despesa avulsa de mês fechado excluída', () => expenses.delete(org, oneOff[1].id, admin), 'altera')
  await vector('V11', 'Valor de despesa recorrente (já encerrada) editado — vale para todos os meses', () => expenses.update(org, rent.id, admin, { amountCents: 210000 }), 'altera')
  await vector('V10', 'Fuso horário da empresa alterado', () => db.organization.update({ where: { id: org }, data: { timezone: 'America/Manaus' } }), 'altera')
  await db.organization.update({ where: { id: org }, data: { timezone: tz } }); baseline = await snapshot(db, org, list)

  // Lacuna G4 (medida): cartão de mês fechado sem liquidação, estornado integralmente hoje — continua "aguardando liquidação"?
  const before = (await ledger.summary(org, m2.key)).rows.find((r) => r.origin === 'CHARGES')
  const unsettled = await pay(7000, zonedAt(m2.y, m2.mo, 22, 12, tz), 'CARD', `stripe:pi_${uuid()}`)
  const mid = (await ledger.summary(org, m2.key)).rows.find((r) => r.origin === 'CHARGES')
  await refunds.record({ orgId: org, chargeId: unsettled.charge.id, paymentIntentId: unsettled.payment.externalRef.slice(7), providerRefundId: 're_' + uuid(), providerEventId: 'evt_' + uuid(), amountCents: 7000, currency: 'BRL', refundedAt: new Date() })
  const afterRefund = (await ledger.summary(org, m2.key)).rows.find((r) => r.origin === 'CHARGES')
  out.observations = {
    G4_fullyRefundedStillPendingSettlement: afterRefund.pendingSettlementCount === mid.pendingSettlementCount && mid.pendingSettlementCount === before.pendingSettlementCount + 1,
    pendingSettlementCount: { before: before.pendingSettlementCount, afterUnsettledReceipt: mid.pendingSettlementCount, afterFullRefund: afterRefund.pendingSettlementCount },
  }
  out.reconciliation = (await ledger.reconcile(org)).status
  out.foreignUntouched = (await expenses.getMonthlyFinancialResult(foreign, m1.key)).netMonthlyResult === 0
  out.ok = out.vectors.every((v) => v.asExpected) && out.reconciliation === 'MATCHED' && out.foreignUntouched
  console.log(JSON.stringify(out, null, 2))
  await db.$disconnect()
  if (!out.ok) process.exit(1)
})().catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1) })
