// §31 — ensaio de homologação sintético (banco isolado, dados fictícios): volume, desempenho, conciliação e isolamento.
const { PrismaClient } = require('@prisma/client')
const { randomUUID: uuid } = require('crypto')
const D = require('path').resolve(__dirname, '../../../../apps/api/dist') // rodar após `pnpm exec nest build` em apps/api
const { FinancialLedgerService } = require(D + '/finance/financial-ledger')
const { FinancialReportsService } = require(D + '/finance/financial-reports')
const { PosReportsService } = require(D + '/commerce/pos-reports')
const { PosService } = require(D + '/commerce/pos')
const { PosRefundsService } = require(D + '/commerce/pos-refunds')
const { SalesOrdersService } = require(D + '/commerce/sales-orders')
const { CommerceService } = require(D + '/commerce/commerce.service')
const { PurchasesService } = require(D + '/commerce/purchases')
const url = process.argv[2]
const db = new PrismaClient({ datasources: { db: { url } } })
const ledger = new FinancialLedgerService(db), reports = new FinancialReportsService(db), cash = new PosReportsService(db)
const sales = new SalesOrdersService(db, {}), pos = new PosService(db, sales), refunds = new PosRefundsService(db, sales)
const ms = async (fn) => { const t = process.hrtime.bigint(); const r = await fn(); return [r, Number((process.hrtime.bigint() - t) / 1000000n)] }
const parse = (csv) => { // RFC 4180 mínimo
  const rows = []; let row = [], cell = '', q = false; const t = csv.replace(/^﻿/, '')
  for (let i = 0; i < t.length; i++) { const c = t[i]
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') q = false; else cell += c }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = '' } else if (c === '\r') {} else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' } else cell += c }
  return rows }
;(async () => {
  const tz = 'America/Sao_Paulo', org = uuid(), foreign = uuid(), admin = uuid(), out = { database: 'banco isolado descartável homolog31 (123 migrações do zero)', data: 'fictícios, gerados no próprio banco', checks: {} }
  await db.organization.createMany({ data: [org, foreign].map((id, i) => ({ id, name: `Homologação §31 ${i ? 'outra' : 'principal'}`, slug: 'h31-' + id.slice(0, 8), currency: 'BRL', timezone: tz })) })
  // 1. Volume de cobranças pagas em novembro (fuso da empresa), formas variadas; a outra empresa recebe 500.
  const [, seedMs] = await ms(async () => {
    for (const [o, n] of [[org, 30000], [foreign, 500]]) {
      const cust = await db.customer.create({ data: { orgId: o, name: '=CMD("calc")', phone: '1190000' + o.slice(0, 4) } })
      await db.$executeRawUnsafe(`
        WITH g AS (SELECT i, gen_random_uuid()::text AS cid, (1000 + (i * 37) % 90000) AS amt,
                   (timestamp '2026-11-01 03:00:00' + ((i * 86.3) || ' seconds')::interval) AS at,
                   (ARRAY['PIX','CARD','TRANSFER','CASH'])[1 + i % 4] AS m FROM generate_series(1, ${n}) i),
        c AS (INSERT INTO "Charge"(id, "orgId", "customerId", "amountCents", "dueDate", status, "paidAt", "updatedAt")
              SELECT cid, '${o}', '${cust.id}', amt, at, 'PAID', at, now() FROM g RETURNING id)
        INSERT INTO "Payment"(id, "orgId", "chargeId", "amountCents", method, "paidAt")
        SELECT gen_random_uuid()::text, '${o}', g.cid, g.amt, g.m::"PaymentMethod", g.at FROM g`)
    }
  })
  out.seed = { chargePayments: 30000, foreignPayments: 500, ms: seedMs }
  // 2. Liquidações: 300 recebimentos de cartão (taxa 2,5%), 20 depois anuladas; referência com aparência de fórmula.
  const cards = await db.financialReceiptEntry.findMany({ where: { orgId: org, method: 'CARD' }, orderBy: { occurredAt: 'asc' }, take: 300 })
  for (const [i, e] of cards.entries()) {
    const r = await ledger.settle(org, admin, e.id, { entryKey: 'st-' + uuid(), feeCents: Math.round(e.amountCents * 0.025), settledAt: new Date(e.occurredAt.getTime() + 2 * 864e5).toISOString(), reference: i % 50 ? `EXTRATO ${i}` : '@SUM(1+1)' })
    if (i < 20) await ledger.voidSettlement(org, admin, r.settlements[0].id, { reason: 'Ensaio: liquidação lançada errada' })
  }
  // 3. PDV: 6 operadores × 10 sessões (abrir, 2 vendas, suprimento estornado, sangria, reembolso em dinheiro, fechar com diferença).
  const commerce = new CommerceService(db), purchases = new PurchasesService(db)
  const prod = await commerce.createProduct(org, { sku: 'H31', name: 'Produto fictício §31', expectedCurrency: 'BRL', minQuantity: 0, costCents: 300, saleCents: 1000 }, admin)
  const supplier = await db.supplier.create({ data: { orgId: org, name: 'Fornecedor fictício §31' } })
  const po = await purchases.create(org, admin, { entryKey: 'po-' + uuid(), expectedCurrency: 'BRL', supplierId: supplier.id, lines: [{ productId: prod.id, quantity: 5000, unitCostCents: 300 }] })
  await purchases.receive(org, admin, po.id, { entryKey: 'rc-' + uuid(), lines: [{ lineId: po.lines[0].id, quantity: 5000 }] })
  const ops = []
  for (let k = 0; k < 6; k++) {
    const id = uuid(); ops.push(id)
    await db.user.create({ data: { id, orgId: org, email: `operador-${k}-${id.slice(0, 6)}@exemplo.invalid`, role: 'STAFF' } })
    await db.person.create({ data: { orgId: org, userId: id, name: k === 0 ? '+Operador "fórmula"' : `Operador fictício ${k}`, role: 'STAFF' } })
  }
  let expectedPosCash = 0
  const [, posMs] = await ms(async () => {
    for (let s = 0; s < 10; s++) for (const [k, op] of ops.entries()) {
      const v = { userId: op, role: 'STAFF' }, sup = { userId: admin, role: 'MANAGER' }
      const sess = (await pos.open(org, v, { entryKey: 'op-' + uuid(), expectedCurrency: 'BRL', openingCashCents: 10000 })).session.id
      const a = await pos.sale(org, v, { entryKey: 'sa-' + uuid(), expectedCurrency: 'BRL', lines: [{ productId: prod.id, quantity: 2 }], payments: [{ method: 'CASH', amountCents: 1500, tenderedCents: 2000 }, { method: 'PIX', amountCents: 500 }] })
      await pos.sale(org, v, { entryKey: 'sa-' + uuid(), expectedCurrency: 'BRL', lines: [{ productId: prod.id, quantity: 1 }], payments: [{ method: 'CARD', amountCents: 1000 }] })
      await pos.movement(org, v, { entryKey: 'mv-' + uuid(), kind: 'SUPPLY', amountCents: 2000, reason: 'Troco' })
      const supply = await db.cashMovement.findFirstOrThrow({ where: { orgId: org, sessionId: sess, kind: 'SUPPLY' } })
      await refunds.reverse(org, admin, supply.id, { entryKey: 'rv-' + uuid(), reason: 'Ensaio: lançado em dobro' })
      await pos.movement(org, v, { entryKey: 'mv-' + uuid(), kind: 'WITHDRAWAL', amountCents: 1000, reason: 'Sangria' })
      const line = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: a.order.id } })
      const ret = (await refunds.registerReturn(org, admin, a.order.id, { entryKey: 'rt-' + uuid(), reason: 'Ensaio', lines: [{ orderLineId: line.id, quantity: 1, condition: 'SELLABLE' }] })).returns[0]
      await refunds.refund(org, admin, { entryKey: 'rf-' + uuid(), salesOrderId: a.order.id, salesReturnId: ret.id, method: 'CASH', amountCents: 500, sessionId: sess, reason: 'Ensaio' })
      if (s === 9 && k === 5) { await refunds.refund(org, admin, { entryKey: 'rf-' + uuid(), salesOrderId: a.order.id, salesReturnId: ret.id, method: 'PIX', amountCents: 500, reason: 'Ensaio pendente' }); continue } // fica aberta, reembolso Pix pendente
      // esperado = 100 + 15 − 10 − 5 = 100,00; contado alterna 99,50 / 100,00 / 100,20
      await pos.close(org, v, sess, { countedCashCents: [9950, 10000, 10020][s % 3] })
      expectedPosCash += 10000
    }
  })
  out.seed.posSessions = 60; out.seed.posMs = posMs
  // 4. Fotografia antes das exportações.
  const entriesBefore = await db.financialReceiptEntry.count({ where: { orgId: org } })
  const settlementsBefore = await db.receiptSettlement.count({ where: { orgId: org } })
  // 5. CSV do razão de novembro: linhas, soma assinada = líquido do resumo; mesmo arquivo em lotes menores.
  const [ent, entMs] = await ms(() => reports.entriesCsv(org, admin, { month: '2026-11' }))
  const rows = parse(ent.csv), head = rows[0], body = rows.slice(1), iCents = head.indexOf('Valor em centavos')
  const csvNet = body.reduce((s, r) => s + Number(r[iCents]), 0)
  const summary = await ledger.summary(org, '2026-11')
  const ledgerNet = summary.rows.reduce((s, r) => s + r.netReceiptsCents, 0)
  reports.batchSize = 777
  const [ent2] = await ms(() => reports.entriesCsv(org, admin, { month: '2026-11' }))
  reports.batchSize = 2000
  const injected = body.filter((r) => r.some((c) => /^[=+@-]/.test(c) && !/^-\d/.test(c)))
  out.checks.entriesCsv = { filename: ent.filename, rows: ent.rows, ms: entMs, bytes: Buffer.byteLength(ent.csv), csvNetCents: csvNet, ledgerSummaryNetCents: ledgerNet, matches: csvNet === ledgerNet, sameFileWithBatchOf777: ent2.csv === ent.csv, unguardedFormulaCells: injected.length, guardedReferenceSample: body.find((r) => r.some((c) => c.startsWith("'@")))?.find((c) => c.startsWith("'@")) ?? null, firstLocalDate: body[0]?.[0], lastLocalDate: body.at(-1)?.[0] }
  const [stl, stlMs] = await ms(() => reports.settlementsCsv(org, admin, { from: '2026-11-01', to: '2026-12-31' }))
  const sRows = parse(stl.csv).slice(1), sHead = parse(stl.csv)[0]
  out.checks.settlementsCsv = { filename: stl.filename, rows: stl.rows, ms: stlMs, expectedRows: 300, statusCounts: sRows.reduce((m, r) => ((m[r[sHead.indexOf('Situação')]] = (m[r[sHead.indexOf('Situação')]] ?? 0) + 1), m), {}) }
  let tooLong = null; try { await reports.entriesCsv(org, admin, { from: '2025-01-01', to: '2026-12-31' }) } catch (e) { tooLong = e.status ?? e.message }
  out.checks.periodOver366Days = tooLong
  // 6. Isolamento: a outra empresa só vê os seus 500.
  const fe = await reports.entriesCsv(foreign, admin, { month: '2026-11' })
  out.checks.isolation = { foreignRows: fe.rows, expected: 500, leaksMainOrg: parse(fe.csv).slice(1).some((r) => cards.some((c) => r.includes(c.id))) }
  // 7. Alertas (padrões 7/3 dias; depois 30/1).
  const now = new Date('2026-12-02T15:00:00Z')
  const [al, alMs] = await ms(() => reports.alerts(org, now))
  await reports.updateAlertSettings(org, admin, { settlementOverdueDays: 30, pendingRefundDays: 1 })
  const al2 = await reports.alerts(org, new Date('2026-12-04T15:00:00Z'))
  const nonCash = await db.financialReceiptEntry.count({ where: { orgId: org, kind: 'RECEIPT', method: { not: 'CASH' }, occurredAt: { lt: new Date(now.getTime() - 7 * 864e5) }, settlements: { none: { status: 'ACTIVE' } } } })
  out.checks.alerts = { ms: alMs, default: { settings: al.settings, overdue: al.overdueSettlements.count, expectedOverdue: nonCash, overdueItems: al.overdueSettlements.items.length, pendingRefunds: al.pendingRefunds.count }, after30_1: { overdue: al2.overdueSettlements.count, pendingRefunds: al2.pendingRefunds.count, pendingRefundAgeDays: al2.pendingRefunds.items[0]?.ageDays } }
  // 8. Relatório de caixa (dezembro), paginação, filtro por operador e CSV.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date())
  const [cr, crMs] = await ms(() => cash.cash(org, { from: '2026-12-01', to: today }))
  const cr2 = await cash.cash(org, { from: '2026-12-01', to: today, page: 2 })
  const one = await cash.cash(org, { from: '2026-12-01', to: today, operatorUserId: ops[1] })
  const [cc, ccMs] = await ms(() => cash.cashCsv(org, admin, { from: '2026-12-01', to: today }))
  const t = cr.totalsByCurrency[0]
  out.checks.cashReport = {
    ms: crMs, csvMs: ccMs, csvRows: cc.rows, sessions: cr.sessions.total, pages: cr.sessions.pages, page1: cr.sessions.items.length, page2: cr2.sessions.items.length,
    operators: cr.operators.length, operatorFilterSessions: one.sessions.total, totals: { salesCount: t.salesCount, totalSoldCents: t.totalSoldCents, receivedByMethod: t.receivedByMethod, cashRefundsCents: t.cashRefundsCents, reversalsCount: t.reversalsCount, reversedSuppliesCents: t.reversedSuppliesCents, withdrawalsCents: t.withdrawalsCents, refundsOnSales: t.refundsOnSales, closedSessions: t.closedSessions, expectedCents: t.expectedCents, countedCents: t.countedCents, differenceCents: t.differenceCents, sessionsWithDifference: t.sessionsWithDifference },
    expected: { salesCount: 120, totalSoldCents: 180000, closedExpectedCents: expectedPosCash, differenceCents: 23 * -50 + 18 * 20, sessionsWithDifference: 41 /* 59 fechadas: 23×−0,50, 18×0, 18×+0,20 */ },
    ledgerCheck: cr.ledgerCheck, formulaOperatorGuarded: parse(cc.csv).slice(1).some((r) => r.includes('\'+Operador "fórmula"')),
  }
  // 9. Imutabilidade, conciliação e auditoria.
  const recon = await ledger.reconcile(org)
  out.checks.immutability = { entriesBefore, entriesAfter: await db.financialReceiptEntry.count({ where: { orgId: org } }), settlementsBefore, settlementsAfter: await db.receiptSettlement.count({ where: { orgId: org } }), reconciliation: recon.status }
  out.checks.audit = await db.auditEvent.groupBy({ by: ['action'], where: { orgId: org, action: { in: ['FINANCIAL_LEDGER_EXPORTED', 'CASH_REPORT_EXPORTED', 'FINANCIAL_ALERT_SETTINGS_CHANGED'] } }, _count: true }).then((g) => Object.fromEntries(g.map((x) => [x.action, x._count])))
  console.log(JSON.stringify(out, null, 2))
  await db.$disconnect()
})().catch((e) => { console.error(e); process.exit(1) })
