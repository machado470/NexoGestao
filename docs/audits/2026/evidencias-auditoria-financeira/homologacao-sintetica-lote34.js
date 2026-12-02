// §34 — ensaio sintético (banco isolado e descartável, dados fictícios): ADR 0006 opção B no resultado mensal.
// Uso: `pnpm exec nest build` em apps/api e `node homologacao-sintetica-lote34.js <url-do-banco-isolado>`.
const { PrismaClient } = require('@prisma/client')
const { randomUUID: uuid } = require('crypto')
const D = require('path').resolve(__dirname, '../../../../apps/api/dist')
const { FinancialLedgerService } = require(D + '/finance/financial-ledger')
const { ExpensesService } = require(D + '/expenses/expenses.service')
const { localParts, zonedAt } = require(D + '/common/finance/receipt-ledger')
const url = process.argv[2]
if (!url || /production|prod\b/i.test(url)) throw new Error('Informe um banco isolado e descartável.')
const db = new PrismaClient({ datasources: { db: { url } } })
const ledger = new FinancialLedgerService(db), expenses = new ExpensesService(db, {})
const ms = async (fn) => { const t = process.hrtime.bigint(); const r = await fn(); return [r, Number((process.hrtime.bigint() - t) / 1000000n)] }
const keys = ['totalRevenueMonth', 'refundedAmountMonth', 'totalExpensesMonth', 'netMonthlyResult', 'feesMonth', 'feesBreakdown', 'feesByOrigin', 'feesOtherCurrencies', 'netMonthlyResultAfterFees']
const pick = (r) => Object.fromEntries(keys.map((k) => [k, r[k]]))

;(async () => {
  const tz = 'America/Sao_Paulo', org = uuid(), foreign = uuid(), admin = uuid()
  const p = localParts(new Date(), tz), two = (n) => String(n).padStart(2, '0')
  const months = [-3, -2, -1, 0].map((d) => { const x = new Date(Date.UTC(p.year, p.month - 1 + d, 1)); return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, key: `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}` } })
  const past = months.slice(0, 3), current = months[3]
  const out = { database: 'banco isolado descartável homolog34 (migrações do zero)', data: 'fictícios, gerados no próprio banco', months: months.map((m) => m.key), checks: {} }
  await db.organization.createMany({ data: [org, foreign].map((id, i) => ({ id, name: `Homologação §34 ${i ? 'outra' : 'principal'}`, slug: 'h34-' + id.slice(0, 8), currency: 'BRL', timezone: tz })) })
  await db.user.create({ data: { id: admin, orgId: org, role: 'ADMIN', active: true, email: `h34-${admin}@exemplo.invalid` } })

  // 1. 4.500 recebimentos Pix/cartão (BRL) + 150 em USD nos 3 meses passados; 300 na outra empresa; despesas por mês;
  //    liquidação em massa 0–4 dias depois (limitada a agora), taxa 0–3,5%.
  const start = `${past[0].key}-01 03:00:00`
  const [, seedMs] = await ms(async () => {
    for (const [o, n, cur] of [[org, 4500, 'BRL'], [org, 150, 'USD'], [foreign, 300, 'BRL']]) {
      const cust = await db.customer.create({ data: { orgId: o, name: 'Cliente Fictício §34', phone: '1190034' + uuid().slice(0, 4) } })
      await db.$executeRawUnsafe(`
        WITH g AS (SELECT i, gen_random_uuid()::text AS cid, (1000 + (i * 37) % 90000) AS amt,
                   (timestamp '${start}' + ((i * 1290.0 * 6000 / ${n}) || ' seconds')::interval) AS at,
                   (ARRAY['PIX','CARD'])[1 + i % 2] AS m FROM generate_series(1, ${n}) i),
        c AS (INSERT INTO "Charge"(id, "orgId", "customerId", "amountCents", currency, "dueDate", status, "paidAt", "updatedAt")
              SELECT cid, '${o}', '${cust.id}', amt, '${cur}', at, 'PAID', at, now() FROM g RETURNING id)
        INSERT INTO "Payment"(id, "orgId", "chargeId", "amountCents", method, "paidAt")
        SELECT gen_random_uuid()::text, '${o}', g.cid, g.amt, g.m::"PaymentMethod", g.at FROM g`)
    }
    for (const m of months) {
      await db.expense.create({ data: { orgId: org, title: 'Aluguel fictício', amountCents: 350000, category: 'HOUSING', type: 'FIXED', occurredAt: zonedAt(m.y, m.mo, 5, 12, tz) } })
    }
    await db.$executeRawUnsafe(`
      INSERT INTO "ReceiptSettlement"(id, "orgId", "entryId", "grossCents", "feeCents", "netCents", "settledAt", reference, "entryKey", "requestHash", "actorUserId")
      SELECT gen_random_uuid()::text, e."orgId", e.id, e."amountCents", (e."amountCents" * ((row_number() OVER (ORDER BY e.id)) % 36) / 1000)::int,
             e."amountCents" - (e."amountCents" * ((row_number() OVER (ORDER BY e.id)) % 36) / 1000)::int,
             LEAST(e."occurredAt" + (((row_number() OVER (ORDER BY e.id)) % 5) || ' days')::interval, now() - interval '1 minute'),
             'EXTRATO-FICTICIO', 'h34-' || e.id, 'h34', '${admin}'
      FROM "FinancialReceiptEntry" e WHERE e."orgId" IN ('${org}', '${foreign}') AND e.kind = 'RECEIPT'`)
  })
  out.checks.seed = { ms: seedMs, entries: await db.financialReceiptEntry.count({ where: { orgId: org } }), settlements: await db.receiptSettlement.count({ where: { orgId: org } }) }

  // 2. Resultado de cada mês antes das anulações; verificação: taxas = resumo do razão (BRL) e depois = antes − taxas.
  const before = {}, coherence = {}
  const brlFees = async (o, key) => (await ledger.summary(o, key)).rows.filter((r) => r.currency === 'BRL').reduce((t, r) => t + r.feesCents, 0)
  const usdFees = async (o, key) => (await ledger.summary(o, key)).rows.filter((r) => r.currency === 'USD').reduce((t, r) => t + r.feesCents, 0)
  for (const m of months) {
    const r = await expenses.getMonthlyFinancialResult(org, m.key)
    before[m.key] = pick(r)
    coherence[m.key] = { feesEqualLedger: r.feesMonth === await brlFees(org, m.key), afterEqualsBeforeMinusFees: r.netMonthlyResultAfterFees === r.netMonthlyResult - r.feesMonth,
      usdApart: (r.feesOtherCurrencies.find((o) => o.currency === 'USD')?.feesCents ?? 0) === await usdFees(org, m.key) }
  }
  const foreignBefore = await Promise.all(months.map((m) => expenses.getMonthlyFinancialResult(foreign, m.key).then(pick)))

  // 3. 450 anulações agora (150 por mês passado, só BRL) e 180 novas liquidações no mês atual (serviço real).
  const victims = []
  for (const m of past) {
    victims.push(...await db.$queryRawUnsafe(`SELECT s.id, s."entryId", s."feeCents" FROM "ReceiptSettlement" s JOIN "FinancialReceiptEntry" e ON e.id = s."entryId"
      WHERE s."orgId" = $1 AND s.status = 'ACTIVE' AND e.currency = 'BRL'
      AND to_char(((s."settledAt" AT TIME ZONE 'UTC') AT TIME ZONE '${tz}'), 'YYYY-MM') = $2 ORDER BY s.id LIMIT 150`, org, m.key))
  }
  const [, voidMs] = await ms(async () => { for (const v of victims) await ledger.voidSettlement(org, admin, v.id, { reason: 'Taxa conferida com o extrato (ensaio)' }) })
  const resettled = victims.slice(0, 180)
  const [, resettleMs] = await ms(async () => {
    for (const v of resettled) await ledger.settle(org, admin, v.entryId, { entryKey: 'h34r-' + v.id, feeCents: Math.min(v.feeCents + 1, 1000), settledAt: new Date(Date.now() - 1000).toISOString(), reference: 'CORRECAO' })
  })
  out.checks.operations = { voided: victims.length, voidMs, resettled: resettled.length, resettleMs }

  // 4. Verificações depois.
  const after = {}, timings = {}
  for (const m of months) { const [r, t] = await ms(() => expenses.getMonthlyFinancialResult(org, m.key)); after[m.key] = r; timings[m.key] = t }
  const voidedFees = victims.reduce((t, v) => t + v.feeCents, 0)
  const resettledFees = resettled.reduce((t, v) => t + Math.min(v.feeCents + 1, 1000), 0)
  const cur = after[current.key]
  out.checks.coherenceBefore = coherence
  out.checks.pastMonthsUnchanged = past.every((m) => JSON.stringify(pick(after[m.key])) === JSON.stringify(before[m.key]))
  out.checks.netBeforeFeesUnchanged = months.every((m) => after[m.key].netMonthlyResult === before[m.key].netMonthlyResult)
  out.checks.currentMonth = {
    netMonthlyResult: cur.netMonthlyResult, feesBefore: before[current.key].feesMonth, feesAfter: cur.feesMonth,
    deltaCents: cur.feesMonth - before[current.key].feesMonth, expectedDeltaCents: resettledFees - voidedFees,
    netMonthlyResultAfterFees: cur.netMonthlyResultAfterFees, afterEqualsBeforeMinusFees: cur.netMonthlyResultAfterFees === cur.netMonthlyResult - cur.feesMonth,
    feesEqualLedger: cur.feesMonth === await brlFees(org, current.key), negativeFees: cur.feesMonth < 0,
  }
  out.checks.monthlyResultMs = timings
  out.checks.foreignUnchanged = JSON.stringify(await Promise.all(months.map((m) => expenses.getMonthlyFinancialResult(foreign, m.key).then(pick)))) === JSON.stringify(foreignBefore)
  out.checks.reconciliation = (await ledger.reconcile(org)).status
  const c = out.checks
  out.ok = Object.values(c.coherenceBefore).every((x) => x.feesEqualLedger && x.afterEqualsBeforeMinusFees && x.usdApart) && c.pastMonthsUnchanged && c.netBeforeFeesUnchanged &&
    c.currentMonth.deltaCents === c.currentMonth.expectedDeltaCents && c.currentMonth.afterEqualsBeforeMinusFees && c.currentMonth.feesEqualLedger && c.foreignUnchanged && c.reconciliation === 'MATCHED'
  console.log(JSON.stringify(out, null, 2))
  await db.$disconnect()
  if (!out.ok) process.exit(1)
})().catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1) })
