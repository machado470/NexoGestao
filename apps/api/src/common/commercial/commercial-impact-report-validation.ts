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

/** Contagem: inteiro não negativo. Negativos e frações poderiam fechar as somas e certificar evidência impossível. */
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0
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
  /** Total == soma das partes para cada chave da união; `bound` (quando há) limita cada chave e exige id de módulo conhecido. */
  const reconcileCounts = (label: string, total: unknown, parts: unknown[], bound: Counts | null) => {
    const aggregate = (total ?? {}) as Counts
    check(isCounts(aggregate) && parts.every((p) => p === undefined || isCounts(p)), `${label} inválido`)
    const items = parts.map((p) => (p ?? {}) as Counts)
    for (const id of new Set([...Object.keys(aggregate), ...items.flatMap((p) => Object.keys(p))])) {
      const count = aggregate[id] ?? 0
      check(count === sum(items, id), `${label}.${id} difere da soma por plano`)
      if (bound) {
        check(moduleIds.has(id), `módulo desconhecido em ${label}: ${id}`)
        check(count <= (bound[id] ?? 0), `${label}.${id} maior que lossesByModule.${id}`)
      }
    }
  }
  /** Recalcula plano/módulo a partir da lista de organizações e compara com o resumo declarado. */
  const reconcileTenants = (tenants: any[]) => {
    check(tenants.length === tenantCount, 'lista de organizações difere de tenantCount')
    const derived: Record<string, { tenants: number; withLosses: number; lossesByModule: Counts }> = {}
    let withLossesTotal = 0
    tenants.forEach((tenant, i) => {
      const losses: unknown = tenant?.projectedLosses
      const plan = String(tenant?.plan)
      check(typeof tenant?.orgId === 'string' && tenant.orgId.length > 0, `tenants[${i}]: orgId ausente`)
      check((PLAN_CODES as readonly string[]).includes(plan), `tenants[${i}]: plano desconhecido: ${plan}`)
      if (!Array.isArray(losses)) return void check(false, `tenants[${i}]: projectedLosses inválido`)
      check(new Set(losses).size === losses.length, `tenants[${i}]: projectedLosses com módulo repetido`)
      for (const id of losses) check(moduleIds.has(String(id)), `tenants[${i}]: módulo desconhecido em projectedLosses: ${id}`)
      for (const key of ['lossesInUse', 'lossesInDormantUse', 'lossesUnmeasured'] as const) {
        for (const id of (tenant?.[key] ?? []) as unknown[]) check(losses.includes(id), `tenants[${i}]: ${key} inclui ${id} fora de projectedLosses`)
      }
      // Lote O: uma perda é em uso, dormente ou sem medida, nunca duas coisas ao mesmo tempo.
      const classified = ['lossesInUse', 'lossesInDormantUse', 'lossesUnmeasured'].flatMap((key) => (tenant?.[key] ?? []) as unknown[])
      check(new Set(classified).size === classified.length, `tenants[${i}]: perda classificada em mais de uma categoria de uso`)
      const into = (derived[plan] ??= { tenants: 0, withLosses: 0, lossesByModule: {} })
      into.tenants += 1
      if (losses.length) {
        into.withLosses += 1
        withLossesTotal += 1
      }
      for (const id of losses) into.lossesByModule[String(id)] = (into.lossesByModule[String(id)] ?? 0) + 1
    })
    check(withLossesTotal === r.tenantsWithProjectedLosses, 'tenantsWithProjectedLosses difere da lista de organizações')
    for (const code of new Set([...Object.keys(derived), ...Object.keys(byPlan)])) {
      const fromList = derived[code] ?? { tenants: 0, withLosses: 0, lossesByModule: {} }
      const declared = byPlan[code] ?? { tenants: 0, withLosses: 0, lossesByModule: {} }
      check(fromList.tenants === declared.tenants && fromList.withLosses === declared.withLosses, `byPlan.${code} difere da lista de organizações`)
      for (const id of new Set([...Object.keys(fromList.lossesByModule), ...Object.keys(declared.lossesByModule ?? {})])) {
        check((fromList.lossesByModule[id] ?? 0) === (declared.lossesByModule?.[id] ?? 0), `byPlan.${code}.lossesByModule.${id} difere da lista de organizações`)
      }
    }
  }

  // 1. Garantias de execução.
  check(r.readOnly === true, 'readOnly diferente de true: o relatório não comprova a transação somente leitura')
  check(r.enforcement?.active === false, 'enforcement.active diferente de false: restrições não podem estar ativas')
  // Lote M: o O1 é o pré-requisito da I-4 e precisa ser medido com o estágio comercial `off`.
  if (r.commercialStage === undefined) warnings.push('estágio comercial ausente: build anterior ao Lote M; confirmar `off` pelo deploy')
  else check(r.commercialStage === 'off', `estágio comercial ${String(r.commercialStage)}: o O1 deve ser medido com o estágio off`)
  check(typeof r.catalogVersion === 'string' && r.catalog?.version === r.catalogVersion, 'versão do catálogo divergente entre catalog.version e catalogVersion')
  if (r.catalog?.version && r.catalog.version !== catalog.version) warnings.push(`catálogo do relatório (${r.catalog.version}) difere do catálogo de referência (${catalog.version})`)
  if (r.catalog?.status === 'published') warnings.push('catálogo publicado no ambiente: conferir autorização (a v3 não deve estar publicada)')

  // 2. Totais por organização e plano.
  const byPlan = (r.byPlan ?? {}) as Record<string, { tenants: number; withLosses: number; lossesByModule: Counts }>
  const tenantCount = Number(r.tenantCount)
  check(isCount(r.tenantCount), 'tenantCount inválido')
  check(isCount(r.tenantsWithProjectedLosses) && r.tenantsWithProjectedLosses <= tenantCount, 'tenantsWithProjectedLosses inválido ou maior que tenantCount')
  const plans = Object.values(byPlan)
  check(plans.reduce((t, p) => t + (p?.tenants ?? 0), 0) === tenantCount, 'soma de byPlan.tenants difere de tenantCount')
  check(plans.reduce((t, p) => t + (p?.withLosses ?? 0), 0) === r.tenantsWithProjectedLosses, 'soma de byPlan.withLosses difere de tenantsWithProjectedLosses')
  for (const [code, plan] of Object.entries(byPlan)) {
    check((PLAN_CODES as readonly string[]).includes(code), `plano desconhecido: ${code}`)
    check(isCount(plan?.tenants) && isCount(plan?.withLosses), `${code}: tenants e withLosses devem ser inteiros não negativos`)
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

  // 4. R6: uso e funcionalidades. Cada total é reconciliado com o recorte por plano: um total zerado não
  // pode esconder organizações que perderiam módulos em uso só porque o detalhe por plano diverge.
  if (r.usage) {
    const usage = r.usage
    check(usage.windowDays === 90, 'usage.windowDays diferente de 90')
    const usagePlans = (usage.byPlan ?? {}) as Record<string, Record<string, any>>
    check(usagePlans && typeof usagePlans === 'object' && !Array.isArray(usagePlans), 'usage.byPlan inválido')
    for (const [code, plan] of Object.entries(usagePlans)) {
      check(isCount(plan?.tenantsLosingUsedModules ?? 0) && isCount(plan?.tenantsLosingDormantModules ?? 0) && isCount(plan?.tenantsLosingUnmeasuredModules ?? 0), `usage.byPlan.${code}: contagens devem ser inteiros não negativos`)
      check(code in byPlan, `usage.byPlan.${code} sem plano correspondente em byPlan`)
      for (const key of ['tenantsLosingUsedModules', 'tenantsLosingUnmeasuredModules'] as const) {
        check((plan?.[key] ?? 0) <= (byPlan[code]?.withLosses ?? 0), `usage.byPlan.${code}: ${key} maior que withLosses`)
      }
      for (const [id, count] of Object.entries((plan?.lossesInUseByModule ?? {}) as Counts)) {
        check(count <= (byPlan[code]?.lossesByModule?.[id] ?? 0), `usage.byPlan.${code}.lossesInUseByModule.${id} maior que byPlan.${code}.lossesByModule.${id}`)
      }
    }
    const parts = Object.values(usagePlans)
    for (const key of ['tenantsLosingUsedModules', 'tenantsLosingDormantModules'] as const) {
      check(Number.isInteger(usage[key]) && usage[key] >= 0, `usage.${key} inválido`)
      check(usage[key] === parts.reduce((t, p) => t + (p?.[key] ?? 0), 0), `usage.${key} difere da soma por plano`)
    }
    // Lote O: perdas sem medida. Ausente = relatório anterior ao Lote O (alerta abaixo).
    if (usage.tenantsLosingUnmeasuredModules !== undefined) {
      const key = 'tenantsLosingUnmeasuredModules'
      check(Number.isInteger(usage[key]) && usage[key] >= 0 && usage[key] <= (r.tenantsWithProjectedLosses ?? 0), `usage.${key} inválido`)
      check(usage[key] === parts.reduce((t, p) => t + (p?.[key] ?? 0), 0), `usage.${key} difere da soma por plano`)
    } else {
      warnings.push('relatório sem perdas sem medida (build anterior ao Lote O): perdas em módulos não medidos não estão separadas')
    }
    for (const key of ['lossesInUseByModule', 'lossesInDormantUseByModule', 'lossesUnmeasuredByModule'] as const) {
      reconcileCounts(`usage.${key}`, usage[key], parts.map((p) => p?.[key]), lossesByModule)
    }
    check(usage.tenantsLosingUsedModules <= (r.tenantsWithProjectedLosses ?? 0), 'usage.tenantsLosingUsedModules maior que organizações com perdas')
    check(isCounts(usage.tenantsUsingByModule ?? {}), 'usage.tenantsUsingByModule inválido')
    for (const [id, count] of Object.entries((usage.tenantsUsingByModule ?? {}) as Counts)) {
      check(moduleIds.has(id), `módulo desconhecido em usage: ${id}`)
      check(count <= tenantCount, `usage.tenantsUsingByModule.${id} maior que tenantCount`)
    }
    const losingUsed = Math.max(Number(usage.tenantsLosingUsedModules) || 0, parts.reduce((t, p) => t + (p?.tenantsLosingUsedModules ?? 0), 0))
    if (losingUsed > 0) warnings.push(`${losingUsed} organização(ões) perderiam módulos em uso: decisão D4 antes de qualquer restrição`)
    const unmeasured = Number(usage.tenantsLosingUnmeasuredModules) || 0
    if (unmeasured > 0) {
      const modules = Object.keys((usage.lossesUnmeasuredByModule ?? {}) as Counts).sort().join(', ')
      warnings.push(`${unmeasured} organização(ões) perderiam módulos sem medida de uso (${modules}): uso desconhecido, não ausente; exige verificação antes de qualquer restrição`)
    }
  }
  if (r.featureAccess) {
    const access = r.featureAccess
    check(access.basis === 'projected_composition', 'featureAccess.basis inesperado')
    check(isCount(access.tenantsWithDeniedFeatures) && access.tenantsWithDeniedFeatures <= tenantCount, 'featureAccess.tenantsWithDeniedFeatures maior que tenantCount')
    const parts = Object.values((access.byPlan ?? {}) as Record<string, Record<string, any>>)
    check(access.tenantsWithDeniedFeatures === parts.reduce((t, p) => t + (p?.tenantsWithDeniedFeatures ?? 0), 0), 'featureAccess.tenantsWithDeniedFeatures difere da soma por plano')
    for (const [code, plan] of Object.entries((access.byPlan ?? {}) as Record<string, Record<string, any>>)) {
      check(code in byPlan, `featureAccess.byPlan.${code} sem plano correspondente em byPlan`)
      check(isCount(plan?.tenants) && isCount(plan?.tenantsWithDeniedFeatures), `featureAccess.byPlan.${code}: contagens devem ser inteiros não negativos`)
      check(plan?.tenants === byPlan[code]?.tenants, `featureAccess.byPlan.${code}.tenants difere de byPlan.${code}.tenants`)
      check((plan?.tenantsWithDeniedFeatures ?? 0) <= (plan?.tenants ?? 0), `featureAccess.byPlan.${code}: tenantsWithDeniedFeatures maior que tenants`)
    }
    reconcileCounts('featureAccess.deniedByFeature', access.deniedByFeature, parts.map((p) => p?.deniedByFeature), null)
  }
  if (r.demo) {
    check(isCount(r.demo.organizations) && isCount(r.demo.reusable) && r.demo.reusable <= r.demo.organizations, 'demo: contagens inválidas')
    // Lote N: `--aggregates` tira a lista de ids depois da validação do relatório inteiro.
    if (r.aggregatesOnly !== true) check(Array.isArray(r.demo.items) && r.demo.items.length === r.demo.organizations, 'demo: items difere de organizations')
    else check(r.demo.items === undefined, 'demo: relatório só de agregados não pode ter items')
  }
  if (r.aggregatesOnly === true) check(r.tenants === undefined, 'relatório só de agregados não pode ter tenants')
  // Com `--tenants`, o resumo é recalculado a partir da lista: o detalhe por organização não pode contradizer os totais.
  if (r.tenants !== undefined) {
    check(Array.isArray(r.tenants), 'tenants deve ser uma lista')
    if (Array.isArray(r.tenants)) reconcileTenants(r.tenants)
  }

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
