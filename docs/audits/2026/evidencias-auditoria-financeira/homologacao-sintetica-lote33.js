// §33 — ensaio sintético (banco isolado e descartável, dados fictícios): taxas com anulação como lançamento inverso.
// Uso: `pnpm exec nest build` em apps/api e `node homologacao-sintetica-lote33.js <url-do-banco-isolado>`.
const { PrismaClient } = require('@prisma/client')
const { randomUUID: uuid } = require('crypto')
const D = require('path').resolve(__dirname, '../../../../apps/api/dist')
const { FinancialLedgerService } = require(D + '/finance/financial-ledger')
const { FinancialReportsService } = require(D + '/finance/financial-reports')
const { localParts } = require(D + '/common/finance/receipt-ledger')
const url = process.argv[2]
if (!url || /production|prod\b/i.test(url)) throw new Error('Informe um banco isolado e descartável.')
const db = new PrismaClient({ datasources: { db: { url } } })
const ledger = new FinancialLedgerService(db), reports = new FinancialReportsService(db)
const ms = async (fn) => { const t = process.hrtime.bigint(); const r = await fn(); return [r, Number((process.hrtime.bigint() - t) / 1000000n)] }
const parse = (csv) => {
  const rows = []; let row = [], cell = '', q = false; const t = csv.replace(/^﻿/, '')
  for (let i = 0; i < t.length; i++) { const c = t[i]
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') q = false; else cell += c }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = '' } else if (c === '\r') {} else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' } else cell += c }
  return rows }
const feeKeys = ['feesCents', 'settlementFeesCents', 'voidedFeesCents', 'settledNetCents', 'settlementsCount', 'voidedSettlementsCount', 'receivedCents', 'refundedCents']
const pick = (rows) => rows.map((r) => Object.fromEntries([['k', `${r.origin}|${r.currency}`], ...feeKeys.map((k) => [k, r[k]])]))

;(async () => {
  const tz = 'America/Sao_Paulo', org = uuid(), foreign = uuid(), admin = uuid()
  const now = new Date(), p = localParts(now, tz), two = (n) => String(n).padStart(2, '0')
  const months = [-3, -2, -1, 0].map((d) => { const x = new Date(Date.UTC(p.year, p.month - 1 + d, 1)); return `${x.getUTCFullYear()}-${two(x.getUTCMonth() + 1)}` })
  const past = months.slice(0, 3), current = months[3]
  const out = { database: 'banco isolado descartável homolog33 (124 migrações do zero)', data: 'fictícios, gerados no próprio banco', months, checks: {} }
  await db.organization.createMany({ data: [org, foreign].map((id, i) => ({ id, name: `Homologação §33 ${i ? 'outra' : 'principal'}`, slug: 'h33-' + id.slice(0, 8), currency: 'BRL', timezone: tz })) })
  await db.user.create({ data: { id: admin, orgId: org, role: 'ADMIN', active: true, email: `h33-${admin}@exemplo.invalid` } })

  // 1. 6.000 recebimentos Pix/cartão nos 3 meses anteriores (fuso da empresa) e 300 na outra empresa; liquidação em
  //    massa 0–4 dias depois (limitada a agora), taxa 0–3,5%.
  const start = `${past[0]}-01 03:00:00`
  const [, seedMs] = await ms(async () => {
    for (const [o, n] of [[org, 6000], [foreign, 300]]) {
      const cust = await db.customer.create({ data: { orgId: o, name: 'Cliente Fictício §33', phone: '1190033' + o.slice(0, 4) } })
      await db.$executeRawUnsafe(`
        WITH g AS (SELECT i, gen_random_uuid()::text AS cid, (1000 + (i * 37) % 90000) AS amt,
                   (timestamp '${start}' + ((i * 1290.0 * 6000 / ${n}) || ' seconds')::interval) AS at,
                   (ARRAY['PIX','CARD'])[1 + i % 2] AS m FROM generate_series(1, ${n}) i),
        c AS (INSERT INTO "Charge"(id, "orgId", "customerId", "amountCents", "dueDate", status, "paidAt", "updatedAt")
              SELECT cid, '${o}', '${cust.id}', amt, at, 'PAID', at, now() FROM g RETURNING id)
        INSERT INTO "Payment"(id, "orgId", "chargeId", "amountCents", method, "paidAt")
        SELECT gen_random_uuid()::text, '${o}', g.cid, g.amt, g.m::"PaymentMethod", g.at FROM g`)
    }
    const actor = (await db.user.findFirst({ where: { orgId: org } })).id
    await db.$executeRawUnsafe(`
      INSERT INTO "ReceiptSettlement"(id, "orgId", "entryId", "grossCents", "feeCents", "netCents", "settledAt", reference, "entryKey", "requestHash", "actorUserId")
      SELECT gen_random_uuid()::text, e."orgId", e.id, e."amountCents", (e."amountCents" * ((row_number() OVER (ORDER BY e.id)) % 36) / 1000)::int,
             e."amountCents" - (e."amountCents" * ((row_number() OVER (ORDER BY e.id)) % 36) / 1000)::int,
             LEAST(e."occurredAt" + (((row_number() OVER (ORDER BY e.id)) % 5) || ' days')::interval, now() - interval '1 minute'),
             'EXTRATO-FICTICIO', 'h33-' || e.id, 'h33', '${actor}'
      FROM "FinancialReceiptEntry" e WHERE e."orgId" IN ('${org}', '${foreign}') AND e.kind = 'RECEIPT'`)
  })
  out.checks.seed = { ms: seedMs, entries: await db.financialReceiptEntry.count({ where: { orgId: org } }), settlements: await db.receiptSettlement.count({ where: { orgId: org } }) }

  // 2. Fotografia dos meses passados (resumo e arquivo do contador) antes das anulações.
  const before = {}
  for (const m of months) before[m] = pick((await ledger.summary(org, m)).rows)
  const foreignBefore = pick((await ledger.summary(foreign)).rows)
  const entriesBefore = await db.financialReceiptEntry.count({ where: { orgId: org } })
  // Fórmula antiga (só liquidações ATIVAS pela data da liquidação), para medir o defeito corrigido.
  const oldFees = async (m) => {
    const [y, mo] = m.split('-').map(Number)
    const r = await db.$queryRawUnsafe(`SELECT COALESCE(SUM("feeCents"),0)::bigint f FROM "ReceiptSettlement" WHERE "orgId" = $1 AND status = 'ACTIVE'
      AND to_char((("settledAt" AT TIME ZONE 'UTC') AT TIME ZONE '${tz}'), 'YYYY-MM') = $2`, org, `${y}-${two(mo)}`)
    return Number(r[0].f)
  }
  const oldBefore = {}; for (const m of past) oldBefore[m] = await oldFees(m)

  // 3. 600 anulações agora (200 por mês passado) e 250 novas liquidações das mesmas entradas no mês atual (serviço real).
  const victims = []
  for (const m of past) {
    const [y, mo] = m.split('-').map(Number)
    victims.push(...await db.$queryRawUnsafe(`SELECT id, "entryId", "feeCents" FROM "ReceiptSettlement" WHERE "orgId" = $1 AND status = 'ACTIVE'
      AND to_char((("settledAt" AT TIME ZONE 'UTC') AT TIME ZONE '${tz}'), 'YYYY-MM') = $2 ORDER BY id LIMIT 200`, org, `${y}-${two(mo)}`))
  }
  const [, voidMs] = await ms(async () => { for (const v of victims) await ledger.voidSettlement(org, admin, v.id, { reason: 'Taxa conferida com o extrato (ensaio)' }) })
  const resettled = victims.slice(0, 250)
  const [, resettleMs] = await ms(async () => {
    for (const v of resettled) await ledger.settle(org, admin, v.entryId, { entryKey: 'h33r-' + v.id, feeCents: Math.min(v.feeCents + 1, 1000), settledAt: new Date(Date.now() - 1000).toISOString(), reference: 'CORRECAO' })
  })
  out.checks.operations = { voided: victims.length, voidMs, resettled: resettled.length, resettleMs }

  // 4. Verificações.
  const after = {}
  const timings = {}
  for (const m of months) { const [s, t] = await ms(() => ledger.summary(org, m)); after[m] = pick(s.rows); timings[m] = t }
  const pastUnchanged = past.every((m) => JSON.stringify(after[m]) === JSON.stringify(before[m]))
  const voidedFees = victims.reduce((t, v) => t + v.feeCents, 0)
  const resettledFees = resettled.reduce((t, v) => t + Math.min(v.feeCents + 1, 1000), 0)
  const sumRows = (rows, k) => rows.reduce((t, r) => t + r[k], 0)
  const cur = after[current], curBefore = before[current]
  const csvChecks = {}
  for (const m of months) {
    const [res, t] = await ms(() => reports.settlementsCsv(org, admin, { month: m }))
    const [header, ...rows] = parse(res.csv)
    const effect = Math.round(rows.reduce((s, r) => s + Number(r[header.length - 2]), 0) * 100)
    csvChecks[m] = { rows: res.rows, ms: t, effectCents: effect, summaryFeesCents: sumRows(after[m], 'feesCents'), equal: effect === sumRows(after[m], 'feesCents'),
      voidRowsFromOtherPeriods: rows.filter((r) => r[1] === 'Anulação de liquidação de outro período').length }
  }
  const all = (await ledger.summary(org)).rows
  const active = await db.receiptSettlement.aggregate({ where: { orgId: org, status: 'ACTIVE' }, _sum: { feeCents: true, netCents: true } })
  const oldAfter = {}; for (const m of past) oldAfter[m] = await oldFees(m)
  out.checks.pastMonthsUnchangedAfterVoids = pastUnchanged
  out.checks.oldFormulaWouldHaveChanged = Object.fromEntries(past.map((m) => [m, { before: oldBefore[m], after: oldAfter[m], dropCents: oldBefore[m] - oldAfter[m] }]))
  out.checks.currentMonth = {
    feesBeforeCents: sumRows(curBefore, 'feesCents'), feesAfterCents: sumRows(cur, 'feesCents'),
    expectedDeltaCents: resettledFees - voidedFees, deltaCents: sumRows(cur, 'feesCents') - sumRows(curBefore, 'feesCents'),
    voidedFeesCents: sumRows(cur, 'voidedFeesCents'), voidedSettlementsCount: sumRows(cur, 'voidedSettlementsCount'),
    negative: sumRows(cur, 'feesCents') < 0,
  }
  out.checks.allTimeEqualsActive = sumRows(all, 'feesCents') === active._sum.feeCents && sumRows(all, 'settledNetCents') === active._sum.netCents
  out.checks.csvEffectEqualsSummary = csvChecks
  out.checks.summaryMs = timings
  out.checks.entriesUnchanged = (await db.financialReceiptEntry.count({ where: { orgId: org } })) === entriesBefore
  out.checks.reconciliation = (await ledger.reconcile(org)).status
  out.checks.foreignUnchanged = JSON.stringify(pick((await ledger.summary(foreign)).rows)) === JSON.stringify(foreignBefore)
  out.checks.audit = await db.auditEvent.groupBy({ by: ['action'], where: { orgId: org }, _count: true })
  out.ok = pastUnchanged && out.checks.currentMonth.deltaCents === out.checks.currentMonth.expectedDeltaCents && out.checks.allTimeEqualsActive &&
    Object.values(csvChecks).every((c) => c.equal) && out.checks.entriesUnchanged && out.checks.reconciliation === 'MATCHED' && out.checks.foreignUnchanged
  console.log(JSON.stringify(out, null, 2))
  await db.$disconnect()
  if (!out.ok) process.exit(1)
})().catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1) })
