#!/usr/bin/env node
// §35 — fotografia e comparação dos meses financeiros (SOMENTE LEITURA). Ferramenta do roteiro de homologação (checklist
// seção 13): fotografa o resultado mensal (antes e depois de taxas, despesas, recebidos, reembolsos, taxas), as taxas do
// razão e a conciliação de cada mês de uma empresa; depois compara e aponta qualquer mês que mudou.
//
// Uso (após `pnpm exec nest build` em apps/api; DATABASE_URL do ambiente de homologação, nunca produção sem aprovação):
//   node scripts/financial-month-snapshot.js snapshot <orgId> <AAAA-MM inicial> <AAAA-MM final> <arquivo.json>
//   node scripts/financial-month-snapshot.js compare <arquivo.json> [--allow AAAA-MM,...]
// `compare` sai com código 1 se algum mês fora de --allow mudou. Não grava nada no banco.
const path = require('path')
const D = path.resolve(__dirname, '../dist')

// Campos do resultado que descrevem o MÊS (não o estado atual: valores em aberto/risco e reembolsos pendentes ficam fora).
const RESULT_KEYS = ['month', 'currency', 'totalRevenueMonth', 'refundedAmountMonth', 'netRevenueMonth', 'totalExpensesMonth',
  'totalFixedExpensesMonth', 'totalVariableExpensesMonth', 'netMonthlyResult', 'feesMonth', 'feesBreakdown', 'feesOtherCurrencies',
  'netMonthlyResultAfterFees', 'expensesByCategory', 'expensesOtherCurrencies', 'otherCurrencies']

function months(from, to) {
  const out = []
  const valid = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v))
  if (!valid(from) || !valid(to)) throw new Error('Período inválido (AAAA-MM).')
  let [y, m] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  if (y * 12 + m > ty * 12 + tm) throw new Error('Período inválido (AAAA-MM).')
  while (y * 12 + m <= ty * 12 + tm) { out.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1 } }
  if (out.length > 60) throw new Error('No máximo 60 meses por fotografia.')
  return out
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] === undefined ? null : o[k]]))

async function snapshot(db, orgId, list) {
  const { ExpensesService } = require(D + '/expenses/expenses.service')
  const { FinancialLedgerService } = require(D + '/finance/financial-ledger')
  const expenses = new ExpensesService(db, { log: async () => undefined })
  const ledger = new FinancialLedgerService(db)
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { id: true, currency: true, timezone: true } })
  if (!org) throw new Error('Empresa não encontrada.')
  const out = { takenAt: new Date().toISOString(), orgId, timezone: org.timezone, currency: org.currency, months: {} }
  for (const month of list) {
    const r = await expenses.getMonthlyFinancialResult(orgId, month)
    const s = await ledger.summary(orgId, month)
    out.months[month] = {
      result: pick(r, RESULT_KEYS),
      kpiSource: r.kpiSource,
      ledgerFees: s.rows.map((x) => ({ origin: x.origin, currency: x.currency, feesCents: x.feesCents, receivedCents: x.receivedCents, refundedCents: x.refundedCents })),
    }
  }
  out.reconciliation = (await ledger.reconcile(orgId)).status
  return out
}

/** Diferenças por mês entre duas fotografias (campos do mês; fuso, moeda e fonte dos KPIs também). */
function compare(before, after, allow = []) {
  const changes = []
  for (const k of ['timezone', 'currency']) if (before[k] !== after[k]) changes.push({ month: '*', field: k, before: before[k], after: after[k] })
  for (const month of Object.keys(before.months)) {
    const a = before.months[month], b = after.months[month]
    if (!b) { changes.push({ month, field: '*', before: 'presente', after: 'ausente' }); continue }
    for (const key of [...RESULT_KEYS.map((k) => 'result.' + k), 'kpiSource', 'ledgerFees']) {
      const get = (o) => key.split('.').reduce((v, p) => (v == null ? v : v[p]), o)
      const x = JSON.stringify(get(a)), y = JSON.stringify(get(b))
      if (x !== y) changes.push({ month, field: key, before: get(a), after: get(b) })
    }
  }
  const blocking = changes.filter((c) => !allow.includes(c.month))
  return { changes, blocking, ok: blocking.length === 0 }
}

module.exports = { snapshot, compare, months, RESULT_KEYS }

if (require.main === module) {
  ;(async () => {
    const { PrismaClient } = require('@prisma/client')
    const [mode, ...args] = process.argv.slice(2)
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('Defina DATABASE_URL.')
    const db = new PrismaClient({ datasources: { db: { url } } })
    try {
      if (mode === 'snapshot') {
        const [orgId, from, to, file] = args
        if (!orgId || !file) throw new Error('Uso: snapshot <orgId> <AAAA-MM> <AAAA-MM> <arquivo.json>')
        const snap = await snapshot(db, orgId, months(from, to))
        require('fs').writeFileSync(file, JSON.stringify(snap, null, 2))
        console.log(JSON.stringify({ file, months: Object.keys(snap.months).length, reconciliation: snap.reconciliation }))
      } else if (mode === 'compare') {
        const [file, flag, list] = args
        const before = JSON.parse(require('fs').readFileSync(file, 'utf8'))
        const allow = flag === '--allow' && list ? list.split(',') : []
        const after = await snapshot(db, before.orgId, Object.keys(before.months))
        const result = { ...compare(before, after, allow), reconciliation: after.reconciliation }
        console.log(JSON.stringify(result, null, 2))
        if (!result.ok || result.reconciliation !== 'MATCHED') process.exitCode = 1
      } else throw new Error('Modo: snapshot | compare')
    } finally { await db.$disconnect() }
  })().catch((e) => { console.error(e.message || e); process.exit(1) })
}
