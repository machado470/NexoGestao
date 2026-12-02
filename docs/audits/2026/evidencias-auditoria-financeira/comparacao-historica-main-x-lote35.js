// §35 — compara o resultado mensal de todas as empresas entre dois builds da API (main × branch), últimos 12 meses.
// Uso: build da main em /tmp/main35 (git worktree) e da branch em apps/api; node comparacao-historica-main-x-lote35.js <bancos...>
const { PrismaClient } = require('@prisma/client')
const Old = require('/tmp/main35/apps/api/dist/expenses/expenses.service').ExpensesService
const New = require('/home/user/NexoGestao/apps/api/dist/expenses/expenses.service').ExpensesService
const keys = ['totalRevenueMonth','refundedAmountMonth','netRevenueMonth','totalExpensesMonth','netMonthlyResult','feesMonth','netMonthlyResultAfterFees','expensesByCategory']
;(async () => {
  const out = []
  for (const name of process.argv.slice(2)) {
    const db = new PrismaClient({ datasources: { db: { url: `postgresql://nexo@127.0.0.1:55439/${name}` } } })
    const t = { log: async () => undefined }, a = new Old(db, t), b = new New(db, t)
    const orgs = await db.organization.findMany({ select: { id: true } })
    const months = []; for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(2026, 11 - i, 1)); months.push(d.toISOString().slice(0, 7)) }
    let compared = 0; const diffs = []
    for (const o of orgs) for (const m of months) {
      let x, y
      try { x = await a.getMonthlyFinancialResult(o.id, m); y = await b.getMonthlyFinancialResult(o.id, m) } catch (e) { continue }
      compared++
      for (const k of keys) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) diffs.push({ org: o.id.slice(0, 8), month: m, field: k, main: x[k], branch: y[k], foreignExpenses: y.expensesOtherCurrencies })
    }
    out.push({ db: name, orgs: orgs.length, orgMonthsCompared: compared, differences: diffs })
    await db.$disconnect()
  }
  console.log(JSON.stringify(out, null, 1))
})()
