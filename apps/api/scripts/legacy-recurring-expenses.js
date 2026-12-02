#!/usr/bin/env node
// §36 (G5) — SOMENTE LEITURA. Despesas recorrentes arquivadas antes da §35 (inativas, sem `endedAt`) ficam fora de TODOS
// os meses. Este relatório mostra, por empresa, cada uma delas e o efeito de uma eventual decisão do proprietário de
// preencher `endedAt` com `updatedAt` (última alteração, estimativa do arquivamento): os meses que voltariam a contar a
// despesa e o valor por mês, na moeda da despesa (sem conversão). Nada é gravado.
//
// Uso: DATABASE_URL=... node scripts/legacy-recurring-expenses.js [orgId] > relatorio.json
const { PrismaClient } = require('@prisma/client')

const monthIn = (date, timeZone) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(date)
  return `${p.find((x) => x.type === 'year').value}-${p.find((x) => x.type === 'month').value}`
}
const monthsBetween = (from, to) => {
  const out = []
  let [y, m] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  while (y * 12 + m <= ty * 12 + tm && out.length < 240) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1 } }
  return out
}

async function report(db, orgId) {
  const orgs = await db.organization.findMany({ where: orgId ? { id: orgId } : {}, select: { id: true, timezone: true, currency: true }, orderBy: { id: 'asc' } })
  const out = []
  for (const org of orgs) {
    const rows = await db.expense.findMany({
      where: { orgId: org.id, recurrence: 'MONTHLY', isActive: false, endedAt: null },
      select: { id: true, title: true, amountCents: true, currency: true, occurredAt: true, updatedAt: true },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    })
    if (!rows.length) continue
    const tz = org.timezone || 'UTC'
    const impact = {}
    const expenses = rows.map((e) => {
      const currency = (e.currency || org.currency).toUpperCase()
      const from = monthIn(e.occurredAt, tz), to = monthIn(e.updatedAt, tz)
      const months = from <= to ? monthsBetween(from, to) : []
      for (const m of months) {
        const key = `${m}|${currency}`
        impact[key] = (impact[key] || 0) + e.amountCents
      }
      return { id: e.id, title: e.title, amountCents: e.amountCents, currency, startMonth: from, candidateEndedAt: e.updatedAt.toISOString(), candidateEndMonth: to, monthsThatWouldCount: months.length }
    })
    out.push({
      orgId: org.id, timezone: tz, count: rows.length, expenses,
      // Se a decisão for preencher com updatedAt: quanto cada mês passaria a ter de despesa a mais (resultado menor).
      impactIfBackfilledWithUpdatedAt: Object.entries(impact).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, cents]) => ({ month: key.split('|')[0], currency: key.split('|')[1], additionalExpensesCents: cents })),
    })
  }
  return { generatedAt: new Date().toISOString(), readOnly: true, organizations: out.length, items: out }
}

module.exports = { report, monthIn, monthsBetween }

if (require.main === module) {
  ;(async () => {
    if (!process.env.DATABASE_URL) throw new Error('Defina DATABASE_URL.')
    const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } })
    try { console.log(JSON.stringify(await report(db, process.argv[2]), null, 2)) } finally { await db.$disconnect() }
  })().catch((e) => { console.error(e.message || e); process.exit(1) })
}
