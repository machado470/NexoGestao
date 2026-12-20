// §36 — fotografia (script da §35, somente leitura) de TODAS as empresas dos bancos locais, 13 meses (2025-12 a 2026-12),
// antes (build da main 78b82aa) e depois (build da branch §36), e comparação mês a mês.
// Uso, a partir de apps/api (para resolver @prisma/client e o script):
//   node ../../docs/audits/2026/evidencias-auditoria-financeira/fotografias-antes-depois-lote36.js snapshot <saida.json> <url>...
//   node ../../docs/audits/2026/evidencias-auditoria-financeira/fotografias-antes-depois-lote36.js compare <antes.json> <depois.json>
const path = require('path')
const tool = require(path.resolve(process.cwd(), 'scripts/financial-month-snapshot.js'))
const { PrismaClient } = require(require.resolve('@prisma/client', { paths: [process.cwd()] }))
;(async () => {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === 'snapshot') {
    const [out, ...urls] = args
    const all = {}
    for (const url of urls) {
      const db = new PrismaClient({ datasources: { db: { url } } })
      const name = url.split('/').pop()
      all[name] = {}
      for (const o of await db.organization.findMany({ select: { id: true }, orderBy: { id: 'asc' } }))
        all[name][o.id] = await tool.snapshot(db, o.id, tool.months('2025-12', '2026-12'))
      await db.$disconnect()
    }
    require('fs').writeFileSync(out, JSON.stringify(all))
  } else if (mode === 'compare') {
    const [bf, af] = args
    const b = JSON.parse(require('fs').readFileSync(bf, 'utf8')), a = JSON.parse(require('fs').readFileSync(af, 'utf8'))
    const perDb = {}, diffs = [], recon = {}
    for (const db of Object.keys(b)) {
      perDb[db] = { organizations: Object.keys(b[db]).length, orgMonths: 0 }
      for (const org of Object.keys(b[db])) {
        if (!a[db] || !a[db][org]) { diffs.push({ db, org: org.slice(0, 8), month: '*', field: 'ausente depois' }); continue }
        perDb[db].orgMonths += Object.keys(b[db][org].months).length
        for (const c of tool.compare(b[db][org], a[db][org]).changes) diffs.push({ db, org: org.slice(0, 8), ...c })
        recon[a[db][org].reconciliation] = (recon[a[db][org].reconciliation] || 0) + 1
      }
    }
    console.log(JSON.stringify({ base: 'main 78b82aa (antes) × branch §36 (depois)', data: 'bancos locais com dados fictícios', months: tool.months('2025-12', '2026-12'),
      fields: tool.RESULT_KEYS.concat(['kpiSource', 'ledgerFees']), perDatabase: perDb,
      orgMonths: Object.values(perDb).reduce((n, d) => n + d.orgMonths, 0), differences: diffs.length, items: diffs, reconciliationAfter: recon,
      ok: diffs.length === 0 && Object.keys(recon).every((k) => k === 'MATCHED') }, null, 2))
  } else throw new Error('Modo: snapshot | compare')
})().catch((e) => { console.error(e); process.exit(1) })
