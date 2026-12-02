#!/usr/bin/env node
// §36 (G5) — SOMENTE LEITURA. Despesas recorrentes arquivadas antes da §35 (inativas, sem `endedAt`) ficam fora de TODOS
// os meses. Este relatório mostra, por empresa, cada uma delas e o efeito de uma eventual decisão do proprietário de
// preencher `endedAt` com `updatedAt` (última alteração, estimativa do arquivamento): os meses que voltariam a contar a
// despesa e o valor por mês, na moeda da despesa (sem conversão). Nada é gravado.
//
// Uso: DATABASE_URL=... node scripts/legacy-recurring-expenses.js [orgId] > relatorio.json
//
// §37 — recuperação CONTROLADA (só depois da decisão 5 da ADR 0007, em homologação antes de produção): uma empresa por
// vez, com a impressão digital (`fingerprint`) do relatório aprovado. Se qualquer despesa mudou depois do relatório, nada é
// gravado. Transacional (linhas bloqueadas), idempotente (só preenche `endedAt` ainda vazio) e auditado por despesa
// (EXPENSE_ENDED_AT_RECOVERED, antes/depois). Exige LEGACY_RECURRING_APPLY_APPROVED=yes.
//   DATABASE_URL=... LEGACY_RECURRING_APPLY_APPROVED=yes node scripts/legacy-recurring-expenses.js apply <orgId> <fingerprint>
const { createHash } = require('crypto')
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
      orgId: org.id, timezone: tz, count: rows.length, fingerprint: fingerprint(org.id, expenses), expenses,
      // Se a decisão for preencher com updatedAt: quanto cada mês passaria a ter de despesa a mais (resultado menor).
      impactIfBackfilledWithUpdatedAt: Object.entries(impact).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, cents]) => ({ month: key.split('|')[0], currency: key.split('|')[1], additionalExpensesCents: cents })),
    })
  }
  return { generatedAt: new Date().toISOString(), readOnly: true, organizations: out.length, items: out }
}

/** What the owner approves: exactly these expenses, with exactly these candidate dates and amounts. */
function fingerprint(orgId, expenses) {
  const canonical = expenses.map((e) => [e.id, e.candidateEndedAt, e.amountCents, e.currency]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  return createHash('sha256').update(JSON.stringify([orgId, canonical])).digest('hex').slice(0, 32)
}

/**
 * §37 — fills `endedAt = updatedAt` for one organization's legacy recurring expenses, only if the current report still has
 * the approved fingerprint. One transaction: candidate rows locked, conditional update (never overwrites an `endedAt`),
 * one audit event per expense actually changed. A second run (or a concurrent one) changes nothing.
 */
async function apply(db, orgId, approvedFingerprint, actor = 'script:legacy-recurring-expenses') {
  if (!orgId || !approvedFingerprint) throw new Error('Informe a empresa e a impressão digital do relatório aprovado.')
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Expense" WHERE "orgId" = ${orgId} AND recurrence = 'MONTHLY' AND "isActive" = false AND "endedAt" IS NULL ORDER BY id FOR UPDATE`
    const current = (await report(tx, orgId)).items[0]
    if (!current) return { orgId, applied: 0, alreadyApplied: true }
    if (current.fingerprint !== approvedFingerprint) throw new Error('Relatório mudou desde a aprovação (impressão digital diferente). Nada foi gravado.')
    let applied = 0
    for (const e of current.expenses) {
      const endedAt = new Date(e.candidateEndedAt)
      const { count } = await tx.expense.updateMany({ where: { id: e.id, orgId, recurrence: 'MONTHLY', isActive: false, endedAt: null }, data: { endedAt } })
      if (count !== 1) continue
      applied += 1
      await tx.auditEvent.create({ data: { orgId, action: 'EXPENSE_ENDED_AT_RECOVERED', entityType: 'EXPENSE', entityId: e.id,
        context: 'Despesa recorrente arquivada antes da §35: data de encerramento recuperada (ADR 0007, decisão 5)',
        metadata: { actor, fingerprint: approvedFingerprint, before: { endedAt: null }, after: { endedAt: endedAt.toISOString() }, startMonth: e.startMonth, endMonth: e.candidateEndMonth, amountCents: e.amountCents, currency: e.currency } } })
    }
    return { orgId, applied, alreadyApplied: false, fingerprint: approvedFingerprint, impact: current.impactIfBackfilledWithUpdatedAt }
  })
}

module.exports = { report, apply, fingerprint, monthIn, monthsBetween }

if (require.main === module) {
  ;(async () => {
    if (!process.env.DATABASE_URL) throw new Error('Defina DATABASE_URL.')
    const db = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } })
    try {
      if (process.argv[2] === 'apply') {
        if (process.env.LEGACY_RECURRING_APPLY_APPROVED !== 'yes') throw new Error('Recuperação exige aprovação do proprietário (LEGACY_RECURRING_APPLY_APPROVED=yes).')
        console.log(JSON.stringify(await apply(db, process.argv[3], process.argv[4]), null, 2))
      } else console.log(JSON.stringify(await report(db, process.argv[2]), null, 2))
    } finally { await db.$disconnect() }
  })().catch((e) => { console.error(e.message || e); process.exit(1) })
}
