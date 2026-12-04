// §37 — análise de impacto das decisões 1–5 da ADR 0007 nos bancos locais (dados fictícios), SOMENTE LEITURA, com as
// funções de simulação de `finance/adr0007-proposals.ts` (build em apps/api/dist). Nada é gravado e nenhuma regra é
// ativada: mede quantas empresas e meses cada opção recomendada mudaria se fosse aprovada.
// Uso, a partir de apps/api (após `pnpm build`):
//   node ../../docs/audits/2026/evidencias-auditoria-financeira/impacto-adr0007-lote37.js <AAAA-MM inicial> <AAAA-MM final> <url>... > impacto.json
const path = require('path')
const D = path.resolve(process.cwd(), 'dist')
const { PrismaClient } = require(require.resolve('@prisma/client', { paths: [process.cwd()] }))
const { simulateChargebacks, simulateFullRefundRule, ADR0007_RULES_ACTIVE } = require(D + '/finance/adr0007-proposals')
const { ExpensesService } = require(D + '/expenses/expenses.service')
const { CommerceService } = require(D + '/commerce/commerce.service')
const { CommerceController } = require(D + '/commerce/commerce.controller')
const snapshotTool = require(path.resolve(process.cwd(), 'scripts/financial-month-snapshot.js'))
const legacy = require(path.resolve(process.cwd(), 'scripts/legacy-recurring-expenses.js'))

;(async () => {
  const [from, to, ...urls] = process.argv.slice(2)
  const months = snapshotTool.months(from, to)
  const timeline = { log: async () => undefined }
  const out = { generatedAt: new Date().toISOString(), readOnly: true, rulesActive: ADR0007_RULES_ACTIVE, months, databases: {} }
  for (const url of urls) {
    const db = new PrismaClient({ datasources: { db: { url } } })
    const expenses = new ExpensesService(db, timeline)
    const health = new CommerceController(new CommerceService(db), expenses)
    const orgs = await db.organization.findMany({ select: { id: true, timezone: true }, orderBy: { id: 'asc' } })
    const r = {
      organizations: orgs.length,
      // 1. Chargeback C: entries that would be booked from the audited dispute history.
      chargeback: { disputes: await db.paymentDispute.count(), organizationsWithEntries: 0, entries: 0 },
      // 2. Fechamento B + bloqueio de fuso: retroactive activity already in the audit trail (what a closing would turn into adjustments).
      closing: { timezoneChanges: 0, organizationsWithTimezoneChange: 0, expenseEditsAudited: await db.auditEvent.count({ where: { action: { in: ['EXPENSE_UPDATED', 'EXPENSE_DELETED'] } } }) },
      // 3. Autoridade única: org-months where the financial health screen differs from the official monthly result.
      singleAuthority: { orgMonths: 0, orgMonthsWithDifferences: 0, byField: {} },
      // 4. Estorno integral: unsettled receipts the rule would remove from the settlement alert.
      fullRefund: { organizationsAffected: 0, wouldClose: 0 },
      // 5. Recorrentes antigas: what the controlled recovery would change (report only).
      legacyRecurring: { organizations: 0, expenses: 0, orgMonthsAffected: 0 },
    }
    for (const org of orgs) {
      const cb = await simulateChargebacks(db, org.id, org.timezone || 'UTC')
      if (cb.entries.length) { r.chargeback.organizationsWithEntries += 1; r.chargeback.entries += cb.entries.length }
      const tzChanges = (await db.auditEvent.findMany({ where: { orgId: org.id, action: 'ORGANIZATION_SETTINGS_UPDATED' }, select: { metadata: true } }))
        .filter((a) => a.metadata && a.metadata.timezoneBefore && a.metadata.timezoneBefore !== a.metadata.timezoneAfter).length
      if (tzChanges) { r.closing.timezoneChanges += tzChanges; r.closing.organizationsWithTimezoneChange += 1 }
      for (const month of months) {
        const h = await health.health(org.id, month)
        r.singleAuthority.orgMonths += 1
        if (h.differences && h.differences.length) {
          r.singleAuthority.orgMonthsWithDifferences += 1
          for (const d of h.differences) r.singleAuthority.byField[d.field] = (r.singleAuthority.byField[d.field] || 0) + 1
        }
      }
      const fr = await simulateFullRefundRule(db, org.id)
      const closes = fr.reduce((n, x) => n + x.wouldClose, 0)
      if (closes) { r.fullRefund.organizationsAffected += 1; r.fullRefund.wouldClose += closes }
    }
    const rep = await legacy.report(db)
    r.legacyRecurring = { organizations: rep.organizations, expenses: rep.items.reduce((n, i) => n + i.count, 0),
      orgMonthsAffected: rep.items.reduce((n, i) => n + new Set(i.impactIfBackfilledWithUpdatedAt.map((x) => x.month)).size, 0) }
    out.databases[url.split('/').pop()] = r
    await db.$disconnect()
  }
  console.log(JSON.stringify(out, null, 2))
})().catch((e) => { console.error(e); process.exit(1) })
