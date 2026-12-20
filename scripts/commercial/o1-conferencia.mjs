#!/usr/bin/env node
/**
 * Nexo Modular (Lote P) — conferência do relatório O1 agregado, sem `jq` (só Node.js, sem dependências e sem
 * `apps/api/dist`). Lê o arquivo gravado pelo comando do §11.2 do runbook e imprime só campos agregados.
 *
 * Uso: node scripts/commercial/o1-conferencia.mjs o1-homologacao-agregados.json
 *
 * Recusa (código 3) um arquivo que não seja agregado (`aggregatesOnly` diferente de `true`, lista `tenants`
 * ou itens da demonstração presentes) e nunca imprime valores com aparência de id (UUID ou cuid). A saída
 * pode ser enviada ao Claude. Códigos: 0 conferência ok; 2 arquivo ausente ou inválido; 3 conferência reprovada.
 */
import { readFileSync } from 'node:fs'
import process from 'node:process'

const file = process.argv[2]
if (!file) {
  console.error('[o1] informe o arquivo: node scripts/commercial/o1-conferencia.mjs o1-homologacao-agregados.json')
  process.exit(2)
}
let report
try {
  // PowerShell (`Out-File -Encoding utf8`) grava com BOM; `railway ssh` pode deixar texto antes do JSON.
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '')
  report = JSON.parse(text.slice(text.indexOf('{')))
} catch (error) {
  console.error(`[o1] não foi possível ler o JSON: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}

const ID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\bc[a-z0-9]{24}\b/i
const usage = report.usage ?? {}
const modules = (list) => (Array.isArray(list) ? list.map((item) => item?.module).filter(Boolean) : null)
const summary = {
  readOnly: report.readOnly,
  commercialStage: report.commercialStage,
  enforcementActive: report.enforcement?.active,
  aggregatesOnly: report.aggregatesOnly,
  catalog: report.catalog ? { version: report.catalog.version, status: report.catalog.status, source: report.catalog.source } : null,
  tenantCount: report.tenantCount,
  tenantsWithProjectedLosses: report.tenantsWithProjectedLosses,
  lossesByModule: report.lossesByModule,
  plans: report.byPlan ? Object.fromEntries(Object.entries(report.byPlan).map(([plan, value]) => [plan, value?.tenants ?? null])) : null,
  usage: {
    windowDays: usage.windowDays,
    notMeasured: modules(usage.notMeasured),
    partiallyMeasured: modules(usage.partiallyMeasured),
    tenantsUsingByModule: usage.tenantsUsingByModule,
    tenantsLosingUsedModules: usage.tenantsLosingUsedModules,
    tenantsLosingDormantModules: usage.tenantsLosingDormantModules,
    tenantsLosingUnmeasuredModules: usage.tenantsLosingUnmeasuredModules,
    lossesUnmeasuredByModule: usage.lossesUnmeasuredByModule,
  },
  tenantsWithDeniedFeatures: report.featureAccess?.tenantsWithDeniedFeatures,
  validation: report.validation ? { valid: report.validation.valid, errors: report.validation.errors, warnings: report.validation.warnings } : null,
  demo: report.demo ? { scope: report.demo.scope, organizations: report.demo.organizations, reusable: report.demo.reusable } : null,
}

const problems = []
if (report.aggregatesOnly !== true) problems.push('aggregatesOnly diferente de true (rode com --aggregates)')
if ('tenants' in report) problems.push('o arquivo tem a lista tenants (não envie)')
if (report.demo && 'items' in report.demo) problems.push('o arquivo tem demo.items (não envie)')
if (report.readOnly !== true) problems.push('readOnly diferente de true')
if (report.commercialStage !== 'off') problems.push(`commercialStage = ${report.commercialStage} (esperado off)`)
if (report.enforcement?.active !== false) problems.push('enforcement.active diferente de false')
if (report.validation?.valid !== true) problems.push('validation.valid diferente de true')
if (!summary.usage.partiallyMeasured?.includes('governanca_avancada')) problems.push('governanca_avancada fora de usage.partiallyMeasured (build anterior ao Lote O?)')
if (usage.lossesUnmeasuredByModule === undefined) problems.push('usage.lossesUnmeasuredByModule ausente (build anterior ao Lote O?)')

const out = JSON.stringify({ ...summary, conferencia: problems.length ? { ok: false, problems } : { ok: true } }, null, 2)
if (ID.test(out)) {
  console.error('[o1] a saída teria um valor com aparência de id; nada foi impresso. Não envie o arquivo.')
  process.exit(3)
}
console.log(out)
if (problems.length) process.exitCode = 3
