/**
 * Lote I — validação do relatório de impacto O1 (`scripts/commercial/entitlements-impact.mjs`).
 *
 * O relatório roda na homologação em transação `READ ONLY` (o proprietário executa pelo `railway ssh`).
 * Esta função confere a saída antes de qualquer decisão: garantia de leitura, restrições inativas,
 * consistência aritmética entre os totais e os recortes por plano e módulo, ids conhecidos, ausência de
 * dados pessoais e cobertura por organização, plano e módulo. Pura: lê só o JSON.
 *
 * Uso: `node scripts/commercial/entitlements-impact.mjs --usage --features --demo --validate`
 * (a validação vem no campo `validation` da mesma saída) ou
 * `node scripts/commercial/validate-impact-report.mjs < relatorio.json`.
 */
import { getCommercialCatalog, type CommercialCatalog } from './commercial-catalog'

export type ImpactReportValidation = {
  valid: boolean
  errors: string[]
  warnings: string[]
  coverage: {
    tenants: number
    plans: Record<string, number>
    plansWithoutTenants: string[]
    modulesWithLosses: string[]
    modulesWithoutLosses: string[]
    sections: { usage: boolean; features: boolean; demo: boolean; tenants: boolean }
  }
}

type Counts = Record<string, number>
const PLAN_CODES = ['FREE', 'STARTER', 'PRO', 'BUSINESS'] as const
/** Chaves que nunca podem aparecer: o relatório é só de ids e contagens. */
const PERSONAL_KEYS = new Set(['name', 'email', 'phone', 'document', 'cpf', 'cnpj', 'address', 'toPhone', 'fromPhone'])
const EMAIL = /[^\s@"]+@[^\s@"]+\.[a-z]{2,}/i

const isCounts = (value: unknown): value is Counts =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.values(value as object).every((n) => Number.isInteger(n) && (n as number) >= 0)

function sum(values: Counts[], key?: string) {
  return values.reduce((total, item) => total + (key ? item[key] ?? 0 : Object.values(item).reduce((a, b) => a + b, 0)), 0)
}

function personalDataPaths(value: unknown, path = '$', out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item, i) => personalDataPaths(item, `${path}[${i}]`, out))
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (PERSONAL_KEYS.has(key)) out.push(`${path}.${key}`)
      personalDataPaths(item, `${path}.${key}`, out)
    }
  } else if (typeof value === 'string' && EMAIL.test(value)) out.push(path)
  return out
}

export function validateImpactReport(report: unknown, catalog: CommercialCatalog = getCommercialCatalog()): ImpactReportValidation {
  const errors: string[] = []
  const warnings: string[] = []
  const r = (report ?? {}) as Record<string, any>
  const moduleIds = new Set<string>(catalog.modules.map((m) => m.id))
  const check = (condition: unknown, message: string) => {
    if (!condition) errors.push(message)
  }

  // 1. Garantias de execução.
  check(r.readOnly === true, 'readOnly diferente de true: o relatório não comprova a transação somente leitura')
  check(r.enforcement?.active === false, 'enforcement.active diferente de false: restrições não podem estar ativas')
  check(typeof r.catalogVersion === 'string' && r.catalog?.version === r.catalogVersion, 'versão do catálogo divergente entre catalog.version e catalogVersion')
  if (r.catalog?.version && r.catalog.version !== catalog.version) warnings.push(`catálogo do relatório (${r.catalog.version}) difere do catálogo de referência (${catalog.version})`)
  if (r.catalog?.status === 'published') warnings.push('catálogo publicado no ambiente: conferir autorização (a v3 não deve estar publicada)')

  // 2. Totais por organização e plano.
  const byPlan = (r.byPlan ?? {}) as Record<string, { tenants: number; withLosses: number; lossesByModule: Counts }>
  const tenantCount = Number(r.tenantCount)
  check(Number.isInteger(tenantCount) && tenantCount >= 0, 'tenantCount inválido')
  check(Number.isInteger(r.tenantsWithProjectedLosses) && r.tenantsWithProjectedLosses <= tenantCount, 'tenantsWithProjectedLosses inválido ou maior que tenantCount')
  const plans = Object.values(byPlan)
  check(plans.reduce((t, p) => t + (p?.tenants ?? 0), 0) === tenantCount, 'soma de byPlan.tenants difere de tenantCount')
  check(plans.reduce((t, p) => t + (p?.withLosses ?? 0), 0) === r.tenantsWithProjectedLosses, 'soma de byPlan.withLosses difere de tenantsWithProjectedLosses')
  for (const [code, plan] of Object.entries(byPlan)) {
    check((PLAN_CODES as readonly string[]).includes(code), `plano desconhecido: ${code}`)
    check(plan.withLosses <= plan.tenants, `${code}: withLosses maior que tenants`)
    check(isCounts(plan.lossesByModule), `${code}: lossesByModule inválido`)
    for (const [id, count] of Object.entries(plan.lossesByModule ?? {})) check(count <= plan.withLosses, `${code}: perdas de ${id} maiores que organizações com perdas`)
  }

  // 3. Perdas por módulo.
  const lossesByModule = (r.lossesByModule ?? {}) as Counts
  check(isCounts(lossesByModule), 'lossesByModule inválido')
  // União das chaves do total e de cada plano: um módulo presente só por plano também é conferido (ausente = 0).
  const lossKeys = new Set([...Object.keys(lossesByModule), ...plans.flatMap((p) => Object.keys(p?.lossesByModule ?? {}))])
  for (const id of lossKeys) {
    const count = lossesByModule[id] ?? 0
    check(moduleIds.has(id), `módulo desconhecido em lossesByModule: ${id}`)
    check(count === sum(plans.map((p) => p.lossesByModule ?? {}), id), `lossesByModule.${id} difere da soma por plano`)
    check(count <= (r.tenantsWithProjectedLosses ?? 0), `lossesByModule.${id} maior que tenantsWithProjectedLosses`)
  }

  // 4. R6: uso e funcionalidades.
  if (r.usage) {
    const usage = r.usage
    check(usage.windowDays === 90, 'usage.windowDays diferente de 90')
    check(usage.tenantsLosingUsedModules <= (r.tenantsWithProjectedLosses ?? 0), 'usage.tenantsLosingUsedModules maior que organizações com perdas')
    for (const [id, count] of Object.entries((usage.lossesInUseByModule ?? {}) as Counts)) {
      check(count <= (lossesByModule[id] ?? 0), `usage.lossesInUseByModule.${id} maior que lossesByModule.${id}`)
    }
    for (const [id, count] of Object.entries((usage.tenantsUsingByModule ?? {}) as Counts)) {
      check(moduleIds.has(id), `módulo desconhecido em usage: ${id}`)
      check(count <= tenantCount, `usage.tenantsUsingByModule.${id} maior que tenantCount`)
    }
    if (usage.tenantsLosingUsedModules > 0) warnings.push(`${usage.tenantsLosingUsedModules} organização(ões) perderiam módulos em uso: decisão D4 antes de qualquer restrição`)
  }
  if (r.featureAccess) {
    check(r.featureAccess.basis === 'projected_composition', 'featureAccess.basis inesperado')
    check(r.featureAccess.tenantsWithDeniedFeatures <= tenantCount, 'featureAccess.tenantsWithDeniedFeatures maior que tenantCount')
  }
  if (r.demo) {
    check(Number.isInteger(r.demo.organizations) && r.demo.reusable <= r.demo.organizations, 'demo: contagens inválidas')
    check(Array.isArray(r.demo.items) && r.demo.items.length === r.demo.organizations, 'demo: items difere de organizations')
  }
  if (Array.isArray(r.tenants)) check(r.tenants.length === tenantCount, 'lista de organizações difere de tenantCount')

  // 5. Sem dados pessoais.
  for (const path of personalDataPaths(report)) errors.push(`dado pessoal no relatório: ${path}`)

  // 6. Cobertura.
  if (tenantCount === 0) warnings.push('nenhuma organização no ambiente: o relatório não sustenta decisão nenhuma')
  const planCounts = Object.fromEntries(PLAN_CODES.map((code) => [code, byPlan[code]?.tenants ?? 0]))
  const plansWithoutTenants = PLAN_CODES.filter((code) => !planCounts[code])
  if (tenantCount > 0 && plansWithoutTenants.length) warnings.push(`planos sem organizações no ambiente: ${plansWithoutTenants.join(', ')}`)
  const withLosses = Object.keys(lossesByModule).filter((id) => lossesByModule[id] > 0).sort()
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    coverage: {
      tenants: Number.isInteger(tenantCount) ? tenantCount : 0,
      plans: planCounts,
      plansWithoutTenants,
      modulesWithLosses: withLosses,
      modulesWithoutLosses: [...moduleIds].filter((id) => !withLosses.includes(id)).sort(),
      sections: { usage: Boolean(r.usage), features: Boolean(r.featureAccess), demo: Boolean(r.demo), tenants: Array.isArray(r.tenants) },
    },
  }
}
