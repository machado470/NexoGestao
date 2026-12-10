/**
 * Lote I — auditoria dos fluxos assíncronos e do WhatsApp, cobertura por organização/plano/módulo,
 * coerência API ⇔ web do modo por organização e validação do relatório O1. Nada é ativado.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { routeMetadataInventory } from '../../auth/permissions-inventory'
import { commercialAccessDecision, tenantEnforcementView } from './commercial-access-decision'
import {
  COMMERCIAL_ASYNC_CHECKPOINTS,
  COMMERCIAL_ASYNC_FLOWS,
  WHATSAPP_OUTBOUND_ORIGINS,
  commercialAsyncDecision,
  commercialAsyncNeedsEntitlements,
  type CommercialAsyncAction,
} from './commercial-async-actions'
import { getCommercialCatalog, getCommercialCatalogV3Draft, type TraditionalPlanCode } from './commercial-catalog'
import {
  COMMERCIAL_ENFORCEMENT_STAGE,
  LEGACY_FULL_ACCESS,
  MODULAR_ENFORCED,
  classifyRoutePath,
  resolveEntitlements,
  type CommercialEnforcementStage,
} from './commercial-entitlements'
import { MODULE_USAGE_NOT_MEASURED, MODULE_USAGE_SOURCES } from './commercial-impact-usage'
import { validateImpactReport } from './commercial-impact-report-validation'

const SRC = join(__dirname, '..', '..')
const PLANS: TraditionalPlanCode[] = ['FREE', 'STARTER', 'PRO', 'BUSINESS']
const STAGES: CommercialEnforcementStage[] = ['off', 'shadow', 'enforce']
const ACTIONS = Object.keys(COMMERCIAL_ASYNC_CHECKPOINTS) as CommercialAsyncAction[]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.ts$/.test(name) && !/\.(spec|test|d)\.ts$/.test(name) ? [path] : []
  })
}
const FILES = sourceFiles(SRC).map((file) => ({ rel: relative(SRC, file), text: readFileSync(file, 'utf8') }))

function entitlements(plan: TraditionalPlanCode, policy: string, overrides: Array<{ featureKey: string; enabled: boolean }> = []) {
  return resolveEntitlements({
    catalog: getCommercialCatalog(), planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides,
    policy: { key: policy, migrationKey: 'LOTE-I/teste', source: 'snapshot' },
  })
}

describe('Lote I: fluxos assíncronos e WhatsApp', () => {
  it('todo agendador e toda fila da API estão classificados (um fluxo novo faz o teste falhar)', () => {
    const async = FILES.filter(({ text }) => /@Cron\(|@Interval\(|new Worker\(/.test(text)).map(({ rel }) => rel).sort()
    expect(async).toEqual(COMMERCIAL_ASYNC_FLOWS.map((flow) => flow.file).sort())
  })

  it('a única criação de mensagem de saída é o ponto whatsapp.outbound (WhatsAppService.enqueueMessage)', () => {
    const creates = FILES.flatMap(({ rel, text }) => [...text.matchAll(/whatsAppMessage\.(create|createMany|upsert)\(\{[\s\S]{0,600}?direction:\s*'(\w+)'/g)].map((m) => `${rel}:${m[2]}`))
    expect(creates.filter((item) => item.endsWith(':OUTBOUND'))).toEqual(['whatsapp/whatsapp.service.ts:OUTBOUND'])
    const service = FILES.find(({ rel }) => rel === 'whatsapp/whatsapp.service.ts')!.text
    const enqueue = service.slice(service.indexOf('async enqueueMessage('), service.indexOf('async updateMessageStatus('))
    expect(enqueue).toContain("direction: 'OUTBOUND'")
    expect(COMMERCIAL_ASYNC_CHECKPOINTS['whatsapp.outbound'].at).toBe('WhatsAppService.enqueueMessage')
  })

  it('envios ao provedor só despacham mensagens já admitidas (claim de QUEUED com assinatura válida)', () => {
    const senders = FILES.filter(({ rel, text }) => /\.sendText\(/.test(text) && !rel.startsWith('whatsapp/providers/')).map(({ rel }) => rel).sort()
    expect(senders).toEqual(['queue/processors/whatsapp.processor.ts', 'whatsapp/whatsapp.dispatcher.job.ts'])
    const service = FILES.find(({ rel }) => rel === 'whatsapp/whatsapp.service.ts')!.text
    expect(service.match(/subscriptionAllowsDispatch\(/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('toda origem de envio de WhatsApp está inventariada (origem nova exige classificação)', () => {
    const pattern = /\.(sendTemplateMessage|enqueueMessage|sendManualMessage|queueMessage|sendPaymentReminderWhatsApp)\(/
    const origins = FILES.filter(({ rel, text }) => rel !== 'whatsapp/whatsapp.service.ts' && pattern.test(text)).map(({ rel }) => rel).sort()
    expect(origins).toEqual(WHATSAPP_OUTBOUND_ORIGINS.map((item) => item.file).sort())
  })

  it('pontos de verificação: off não lê direitos; legado nunca bloqueia; sombra só registra; enforce recusa sem o módulo', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    expect(commercialAsyncNeedsEntitlements()).toBe(false)
    for (const action of ACTIONS) {
      const resolve = jest.fn(() => entitlements('FREE', MODULAR_ENFORCED))
      expect(commercialAsyncDecision(action, resolve)).toMatchObject({ outcome: 'allow', reason: 'stage_off' })
      expect(resolve).not.toHaveBeenCalled()
      for (const stage of STAGES) {
        expect(commercialAsyncDecision(action, () => entitlements('FREE', LEGACY_FULL_ACCESS), stage).allowed).toBe(true)
      }
      expect(commercialAsyncDecision(action, () => entitlements('FREE', MODULAR_ENFORCED), 'shadow')).toMatchObject({ outcome: 'would_deny', allowed: true })
      expect(commercialAsyncDecision(action, () => entitlements('FREE', MODULAR_ENFORCED), 'enforce')).toMatchObject({ outcome: 'deny', allowed: false })
      expect(commercialAsyncDecision(action, () => entitlements('BUSINESS', MODULAR_ENFORCED), 'enforce').outcome).toBe('allow')
    }
  })

  it('checkpoints coerentes com a guarda HTTP: mesmo módulo exigido pelas rotas da mesma área', () => {
    expect(COMMERCIAL_ASYNC_CHECKPOINTS['whatsapp.outbound'].requires).toEqual([classifyRoutePath('/whatsapp/messages')])
    expect(COMMERCIAL_ASYNC_CHECKPOINTS['financeiro.report_schedule'].requires).toEqual([classifyRoutePath('/finance/ledger/report-schedule')])
    expect(COMMERCIAL_ASYNC_CHECKPOINTS['governanca.enforcement_run'].requires).toEqual([classifyRoutePath('/governance/runs')])
    for (const flow of COMMERCIAL_ASYNC_FLOWS) {
      if (flow.treatment === 'checkpoint') expect(flow.checkpoint && COMMERCIAL_ASYNC_CHECKPOINTS[flow.checkpoint].area).toBe(flow.area)
    }
  })
})

describe('Lote I: cobertura por organização, plano e módulo', () => {
  const routes = routeMetadataInventory(SRC)
  const catalog = getCommercialCatalog()

  it('todo módulo vendável tem rotas na API, ou está explicitamente indisponível', () => {
    const areas = new Set(routes.map((route) => classifyRoutePath(route.path)))
    for (const module of catalog.modules) {
      if (module.availability === 'unavailable') continue
      expect([module.id, areas.has(module.id)]).toEqual([module.id, true])
    }
  })

  it('todo módulo tem medição de uso (R6) ou motivo registrado para não ter', () => {
    for (const module of catalog.modules) {
      const measured = Boolean((MODULE_USAGE_SOURCES as Record<string, unknown>)[module.id])
      const explained = Boolean((MODULE_USAGE_NOT_MEASURED as Record<string, unknown>)[module.id])
      expect([module.id, measured || explained]).toEqual([module.id, true])
    }
  })

  it('toda combinação plano × política × módulo tem decisão determinística, em v2 e v3', () => {
    for (const cat of [getCommercialCatalog(), getCommercialCatalogV3Draft()]) {
      for (const plan of PLANS) {
        const composition = new Set(cat.planComposition.find((c) => c.plan === plan)!.modules)
        for (const policy of [LEGACY_FULL_ACCESS, MODULAR_ENFORCED]) {
          const resolved = resolveEntitlements({
            catalog: cat, planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides: [],
            policy: { key: policy, migrationKey: 'LOTE-I/teste', source: 'snapshot' },
          })
          for (const module of resolved.modules) {
            const route = { method: 'GET', path: routes.find((r) => r.authenticated && classifyRoutePath(r.path) === module.id)?.path ?? '', authenticated: true }
            if (!route.path) continue
            const decision = commercialAccessDecision(route, () => resolved, 'enforce')
            if (policy === LEGACY_FULL_ACCESS) expect(decision.outcome).toBe('allow')
            else if (module.availability !== 'unavailable') expect(decision.outcome === 'allow').toBe(module.projected.granted)
            if (policy === MODULAR_ENFORCED && composition.has(module.id)) expect(decision.outcome).toBe('allow')
          }
        }
      }
    }
  })

  it('organizações são independentes: a decisão de uma nunca usa direitos de outra', () => {
    const pilot = entitlements('FREE', MODULAR_ENFORCED)
    const neighbour = entitlements('FREE', LEGACY_FULL_ACCESS)
    const route = { method: 'GET', path: '/finance/charges/stats', authenticated: true }
    expect(commercialAccessDecision(route, () => pilot, 'enforce').outcome).toBe('deny')
    expect(commercialAccessDecision(route, () => neighbour, 'enforce').outcome).toBe('allow')
    expect(commercialAsyncDecision('whatsapp.outbound', () => neighbour, 'enforce').outcome).toBe('allow')
  })
})

describe('Lote I: coerência API ⇔ BFF ⇔ web do modo por organização e rollback', () => {
  it('estágio off: idêntico ao que a API devolve hoje, para qualquer política', () => {
    for (const policy of [LEGACY_FULL_ACCESS, MODULAR_ENFORCED, 'DESCONHECIDA', null]) {
      expect(tenantEnforcementView(policy)).toEqual(entitlements('FREE', policy ?? LEGACY_FULL_ACCESS).enforcement)
    }
  })

  it('sombra nunca liga o web; só enforce com política modular liga', () => {
    expect(tenantEnforcementView(MODULAR_ENFORCED, 'shadow')).toEqual({ active: false, mode: 'shadow' })
    expect(tenantEnforcementView(MODULAR_ENFORCED, 'enforce')).toEqual({ active: true, mode: 'enforce' })
    expect(tenantEnforcementView(LEGACY_FULL_ACCESS, 'enforce')).toEqual({ active: false, mode: 'inactive' })
  })

  it('rollback (política legada ou estágio off) desliga as três camadas ao mesmo tempo', () => {
    const route = { method: 'GET', path: '/finance/charges/stats', authenticated: true }
    for (const [policy, stage] of [[LEGACY_FULL_ACCESS, 'enforce'], [MODULAR_ENFORCED, 'off']] as const) {
      const resolved = entitlements('FREE', policy)
      expect(commercialAccessDecision(route, () => resolved, stage).allowed).toBe(true)
      for (const action of ACTIONS) expect(commercialAsyncDecision(action, () => resolved, stage).allowed).toBe(true)
      expect(tenantEnforcementView(policy, stage).active).toBe(false)
    }
  })
})

describe('Lote I: validação do relatório O1', () => {
  const base = () => ({
    generatedAt: '2026-12-09T00:00:00.000Z', readOnly: true,
    catalog: { version: getCommercialCatalog().version, status: 'proposal', source: 'database' },
    enforcement: { active: false }, catalogVersion: getCommercialCatalog().version,
    tenantCount: 3, tenantsWithProjectedLosses: 2,
    lossesByModule: { financeiro: 2, whatsapp: 1 },
    byPlan: {
      FREE: { tenants: 2, withLosses: 2, lossesByModule: { financeiro: 2, whatsapp: 1 } },
      BUSINESS: { tenants: 1, withLosses: 0, lossesByModule: {} },
    },
    usage: { windowDays: 90, notMeasured: [], tenantsUsingByModule: { financeiro: 2 }, tenantsUsingBySource: {}, tenantsLosingUsedModules: 1, lossesInUseByModule: { financeiro: 1 }, tenantsLosingDormantModules: 0, lossesInDormantUseByModule: {}, byPlan: {
      FREE: { tenantsLosingUsedModules: 1, lossesInUseByModule: { financeiro: 1 }, tenantsLosingDormantModules: 0, lossesInDormantUseByModule: {} },
      BUSINESS: { tenantsLosingUsedModules: 0, lossesInUseByModule: {}, tenantsLosingDormantModules: 0, lossesInDormantUseByModule: {} },
    } },
    featureAccess: { basis: 'projected_composition', features: [], tenantsWithDeniedFeatures: 2, deniedByFeature: { 'finance.charges': 2 }, byPlan: {
      FREE: { tenants: 2, tenantsWithDeniedFeatures: 2, deniedByFeature: { 'finance.charges': 2 } },
      BUSINESS: { tenants: 1, tenantsWithDeniedFeatures: 0, deniedByFeature: {} },
    } },
    demo: { scope: 'DEMO_BOOTSTRAP', organizations: 1, reusable: 1, items: [{ orgId: 'o1' }] },
  })

  it('relatório consistente é válido, com cobertura e alertas de decisão', () => {
    const result = validateImpactReport(base())
    expect(result.errors).toEqual([])
    expect(result.valid).toBe(true)
    expect(result.coverage).toMatchObject({ tenants: 3, plans: { FREE: 2, STARTER: 0, PRO: 0, BUSINESS: 1 }, plansWithoutTenants: ['STARTER', 'PRO'], modulesWithLosses: ['financeiro', 'whatsapp'] })
    expect(result.warnings.join(' ')).toMatch(/perderiam módulos em uso/)
    expect(result.warnings.join(' ')).toMatch(/planos sem organizações/)
  })

  it('recusa relatório sem garantia de leitura ou com restrições ativas', () => {
    expect(validateImpactReport({ ...base(), readOnly: false }).errors[0]).toMatch(/readOnly/)
    expect(validateImpactReport({ ...base(), enforcement: { active: true } }).valid).toBe(false)
  })

  it('Lote M: exige o estágio comercial off quando o relatório o informa; build anterior só gera alerta', () => {
    expect(validateImpactReport({ ...base(), commercialStage: 'off' }).valid).toBe(true)
    expect(validateImpactReport({ ...base(), commercialStage: 'off' }).warnings.join(' ')).not.toMatch(/estágio comercial/)
    for (const stage of ['shadow', 'enforce', 'qualquer']) {
      const result = validateImpactReport({ ...base(), commercialStage: stage })
      expect(result.valid).toBe(false)
      expect(result.errors.join(' ')).toMatch(/estágio comercial/)
    }
    const legacy = validateImpactReport(base())
    expect(legacy.valid).toBe(true)
    expect(legacy.warnings.join(' ')).toMatch(/estágio comercial ausente/)
  })

  it('Lote N: relatório só de agregados (--aggregates) é válido sem ids; com ids ou tenants, não', () => {
    const { items: _items, ...demoTotals } = base().demo
    const aggregates = { ...base(), commercialStage: 'off', aggregatesOnly: true, demo: demoTotals }
    expect(validateImpactReport(aggregates)).toMatchObject({ valid: true, errors: [] })
    expect(JSON.stringify(aggregates)).not.toContain('o1')
    expect(validateImpactReport({ ...aggregates, demo: base().demo }).errors.join(' ')).toMatch(/não pode ter items/)
    expect(validateImpactReport({ ...aggregates, tenants: [] }).errors.join(' ')).toMatch(/não pode ter tenants/)
    // Sem a marca, a lista de ids continua obrigatória.
    expect(validateImpactReport({ ...base(), demo: demoTotals }).valid).toBe(false)
  })

  it('recusa totais inconsistentes e ids desconhecidos', () => {
    expect(validateImpactReport({ ...base(), tenantCount: 4 }).valid).toBe(false)
    expect(validateImpactReport({ ...base(), lossesByModule: { financeiro: 1, whatsapp: 1 } }).valid).toBe(false)
    const unknown = base()
    unknown.byPlan = { ...unknown.byPlan, GOLD: { tenants: 0, withLosses: 0, lossesByModule: {} } } as never
    expect(validateImpactReport(unknown).errors).toContain('plano desconhecido: GOLD')
    // Codex #1339: módulo só nas perdas por plano, ausente do total, também é inconsistência.
    const onlyByPlan = base()
    onlyByPlan.lossesByModule = { whatsapp: 1 } as never
    expect(validateImpactReport(onlyByPlan).errors).toContain('lossesByModule.financeiro difere da soma por plano')
    const unknownByPlan = base()
    unknownByPlan.byPlan.BUSINESS = { tenants: 1, withLosses: 0, lossesByModule: { modulo_x: 0 } } as never
    expect(validateImpactReport(unknownByPlan).errors).toContain('módulo desconhecido em lossesByModule: modulo_x')
    const usage = base()
    usage.usage.lossesInUseByModule = { financeiro: 5 }
    expect(validateImpactReport(usage).valid).toBe(false)
  })

  // Codex #1339 (3ª revisão): negativos e frações não podem fechar as somas.
  it('exige contagens inteiras e não negativas', () => {
    const negative = { ...base(), tenantCount: 1, tenantsWithProjectedLosses: -1, lossesByModule: {}, byPlan: { FREE: { tenants: 1, withLosses: -1, lossesByModule: {} } }, usage: undefined, featureAccess: undefined }
    const errors = validateImpactReport(negative).errors
    expect(errors).toContain('tenantsWithProjectedLosses inválido ou maior que tenantCount')
    expect(errors).toContain('FREE: tenants e withLosses devem ser inteiros não negativos')
    const fractional = base()
    fractional.byPlan.FREE.tenants = 2.5
    fractional.byPlan.BUSINESS.tenants = 0.5
    expect(validateImpactReport(fractional).errors).toContain('FREE: tenants e withLosses devem ser inteiros não negativos')
    const usage = base()
    usage.usage.byPlan.BUSINESS.tenantsLosingDormantModules = -1
    usage.usage.byPlan.FREE.tenantsLosingDormantModules = 1
    expect(validateImpactReport(usage).errors).toContain('usage.byPlan.BUSINESS: contagens devem ser inteiros não negativos')
  })

  // Codex #1339 (2ª revisão): os totais de uso não podem divergir do recorte por plano.
  it('reconcilia o uso (D4) e o acesso a funcionalidades com o recorte por plano', () => {
    const hidden = base()
    hidden.usage.tenantsLosingUsedModules = 0
    hidden.usage.lossesInUseByModule = {} as never
    const result = validateImpactReport(hidden)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('usage.tenantsLosingUsedModules difere da soma por plano')
    expect(result.errors).toContain('usage.lossesInUseByModule.financeiro difere da soma por plano')
    expect(result.warnings.join(' ')).toMatch(/1 organização\(ões\) perderiam módulos em uso/)
    const overPlan = base()
    overPlan.usage.byPlan.FREE.lossesInUseByModule = { financeiro: 1, whatsapp: 2 } as never
    overPlan.usage.lossesInUseByModule = { financeiro: 1, whatsapp: 2 } as never
    expect(validateImpactReport(overPlan).errors).toContain('usage.byPlan.FREE.lossesInUseByModule.whatsapp maior que byPlan.FREE.lossesByModule.whatsapp')
    const denied = base()
    denied.featureAccess.byPlan.BUSINESS.tenantsWithDeniedFeatures = 1
    expect(validateImpactReport(denied).errors).toContain('featureAccess.tenantsWithDeniedFeatures difere da soma por plano')
  })

  // Codex #1339 (2ª revisão): com `--tenants`, o resumo é recalculado da lista de organizações.
  it('reconcilia a lista de organizações com o resumo por plano e módulo', () => {
    const tenants = () => [
      { orgId: 'o1', plan: 'FREE', policy: 'MODULAR_ENFORCED', projectedLosses: ['financeiro', 'whatsapp'], lossesInUse: ['financeiro'] },
      { orgId: 'o2', plan: 'FREE', policy: 'MODULAR_ENFORCED', projectedLosses: ['financeiro'] },
      { orgId: 'o3', plan: 'BUSINESS', policy: 'LEGACY_FULL_ACCESS', projectedLosses: [] },
    ]
    expect(validateImpactReport({ ...base(), tenants: tenants() }).errors).toEqual([])

    const zero = { ...base(), tenantCount: 1, tenantsWithProjectedLosses: 0, lossesByModule: {}, byPlan: { FREE: { tenants: 1, withLosses: 0, lossesByModule: {} } }, usage: undefined, featureAccess: undefined,
      tenants: [{ orgId: 'o1', plan: 'FREE', policy: 'MODULAR_ENFORCED', projectedLosses: ['financeiro', 'unknown_module'] }] }
    const errors = validateImpactReport(zero).errors
    expect(errors).toContain('tenants[0]: módulo desconhecido em projectedLosses: unknown_module')
    expect(errors).toContain('tenantsWithProjectedLosses difere da lista de organizações')
    expect(errors).toContain('byPlan.FREE difere da lista de organizações')
    expect(errors).toContain('byPlan.FREE.lossesByModule.financeiro difere da lista de organizações')

    const wrongUse = tenants()
    wrongUse[2].lossesInUse = ['agenda'] as never
    expect(validateImpactReport({ ...base(), tenants: wrongUse }).errors).toContain('tenants[2]: lossesInUse inclui agenda fora de projectedLosses')
  })

  it('Lote O: perdas sem medida são reconciliadas e geram alerta; relatório anterior só gera alerta', () => {
    const withUnmeasured = () => {
      const report = base() as Record<string, any>
      report.usage.tenantsLosingUnmeasuredModules = 1
      report.usage.lossesUnmeasuredByModule = { whatsapp: 1 }
      report.usage.byPlan.FREE.tenantsLosingUnmeasuredModules = 1
      report.usage.byPlan.FREE.lossesUnmeasuredByModule = { whatsapp: 1 }
      report.usage.byPlan.BUSINESS.tenantsLosingUnmeasuredModules = 0
      report.usage.byPlan.BUSINESS.lossesUnmeasuredByModule = {}
      return report
    }
    const ok = validateImpactReport(withUnmeasured())
    expect(ok.errors).toEqual([])
    expect(ok.warnings.join(' ')).toMatch(/1 organização\(ões\) perderiam módulos sem medida de uso \(whatsapp\): uso desconhecido, não ausente/)
    expect(ok.warnings.join(' ')).not.toMatch(/build anterior ao Lote O/)
    expect(validateImpactReport(base()).warnings.join(' ')).toMatch(/build anterior ao Lote O/)

    const hidden = withUnmeasured()
    hidden.usage.tenantsLosingUnmeasuredModules = 0
    expect(validateImpactReport(hidden).errors).toContain('usage.tenantsLosingUnmeasuredModules difere da soma por plano')
    const byModule = withUnmeasured()
    byModule.usage.lossesUnmeasuredByModule = {}
    expect(validateImpactReport(byModule).errors).toContain('usage.lossesUnmeasuredByModule.whatsapp difere da soma por plano')
    const negative = withUnmeasured()
    negative.usage.byPlan.BUSINESS.tenantsLosingUnmeasuredModules = -1
    expect(validateImpactReport(negative).errors).toContain('usage.byPlan.BUSINESS: contagens devem ser inteiros não negativos')

    // Na lista de organizações, uma perda tem uma só classificação de uso.
    const tenants = [
      { orgId: 'o1', plan: 'FREE', policy: 'MODULAR_ENFORCED', projectedLosses: ['financeiro', 'whatsapp'], lossesInUse: ['financeiro'], lossesUnmeasured: ['financeiro'] },
      { orgId: 'o2', plan: 'FREE', policy: 'MODULAR_ENFORCED', projectedLosses: ['financeiro'] },
      { orgId: 'o3', plan: 'BUSINESS', policy: 'LEGACY_FULL_ACCESS', projectedLosses: [], lossesUnmeasured: ['agenda'] },
    ]
    const errors = validateImpactReport({ ...base(), tenants }).errors
    expect(errors).toContain('tenants[0]: perda classificada em mais de uma categoria de uso')
    expect(errors).toContain('tenants[2]: lossesUnmeasured inclui agenda fora de projectedLosses')
  })

  it('recusa dados pessoais em qualquer seção', () => {
    const report = base() as Record<string, any>
    report.tenants = [{ orgId: 'o1', name: 'Empresa' }, { orgId: 'o2' }, { orgId: 'o3', contact: 'pessoa@empresa.com.br' }]
    const errors = validateImpactReport(report).errors
    expect(errors).toContain('dado pessoal no relatório: $.tenants[0].name')
    expect(errors).toContain('dado pessoal no relatório: $.tenants[2].contact')
  })

  it('ambiente vazio é válido, mas não sustenta decisão', () => {
    const empty = { ...base(), tenantCount: 0, tenantsWithProjectedLosses: 0, lossesByModule: {}, byPlan: {}, usage: undefined, featureAccess: undefined, demo: undefined }
    const result = validateImpactReport(empty)
    expect(result.valid).toBe(true)
    expect(result.warnings).toContain('nenhuma organização no ambiente: o relatório não sustenta decisão nenhuma')
  })
})
