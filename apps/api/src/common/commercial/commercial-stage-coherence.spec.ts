/**
 * Lote M — coerência das etapas I-1, I-2 e I-3 antes da I-4 (modo sombra).
 *
 * As três camadas já integradas decidem a partir do mesmo estágio e da mesma composição:
 * - I-1, guarda HTTP: `commercialAccessDecision` (rotas classificadas por `COMMERCIAL_AREA_RULES`);
 * - I-2, pontos assíncronos: `commercialAsyncDecision` (`COMMERCIAL_ASYNC_CHECKPOINTS`);
 * - I-3, estado no web: `tenantEnforcementView` + `granted` do `forTenant` (projeção só quando ativo).
 *
 * Para todo estágio × política × plano × módulo, as três concordam: o que a guarda recusa, o ponto
 * assíncrono do mesmo módulo também recusa e o web mostra como não contratado; em sombra, as duas decisões
 * só projetam a recusa e o web não muda; em `off`, nenhuma consulta de direitos e nada muda.
 */
import { commercialAccessDecision, tenantEnforcementView } from './commercial-access-decision'
import { COMMERCIAL_ASYNC_CHECKPOINTS, commercialAsyncDecision, type CommercialAsyncAction } from './commercial-async-actions'
import { getCommercialCatalog, type CommercialModuleId, type TraditionalPlanCode } from './commercial-catalog'
import {
  COMMERCIAL_AREA_RULES,
  COMMERCIAL_ENFORCEMENT_STAGE,
  LEGACY_FULL_ACCESS,
  MODULAR_ENFORCED,
  classifyRoutePath,
  commercialExtraRequirements,
  resolveEntitlements,
  type CommercialEnforcementStage,
} from './commercial-entitlements'

const catalog = getCommercialCatalog()
const STAGES: CommercialEnforcementStage[] = ['off', 'shadow', 'enforce']
const POLICIES = [LEGACY_FULL_ACCESS, MODULAR_ENFORCED, 'POLITICA_DESCONHECIDA', null]
const PLANS: TraditionalPlanCode[] = ['FREE', 'STARTER', 'PRO', 'BUSINESS']

/** Uma rota HTTP por módulo, que exige só aquele módulo. */
const ROUTES = new Map<CommercialModuleId, string>()
for (const rule of COMMERCIAL_AREA_RULES) {
  if (rule.area === 'core' || ROUTES.has(rule.area) || rule.prefix.includes(':')) continue
  if (classifyRoutePath(rule.prefix) !== rule.area) continue
  if (commercialExtraRequirements(`GET ${rule.prefix}`).length) continue
  ROUTES.set(rule.area, rule.prefix)
}
const ASYNC_BY_MODULE = new Map<CommercialModuleId, CommercialAsyncAction>(
  (Object.entries(COMMERCIAL_ASYNC_CHECKPOINTS) as Array<[CommercialAsyncAction, { area: CommercialModuleId }]>).map(([action, c]) => [c.area, action]),
)

function resolved(plan: TraditionalPlanCode, policy: string | null) {
  return resolveEntitlements({
    catalog, planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides: [],
    policy: policy ? { key: policy, migrationKey: 'LOTE-M/coerencia', source: 'snapshot' } : undefined,
  })
}

describe('Lote M: coerência entre I-1 (HTTP), I-2 (assíncrono) e I-3 (web)', () => {
  it('cobertura: todo ponto assíncrono tem rota HTTP do mesmo módulo, e há rotas para vários módulos', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    expect(ROUTES.size).toBeGreaterThanOrEqual(5)
    for (const module of ASYNC_BY_MODULE.keys()) expect(ROUTES.has(module)).toBe(true)
  })

  it.each(STAGES)('estágio %s: as três camadas concordam para toda política, plano e módulo', (stage) => {
    for (const policy of POLICIES) {
      for (const plan of PLANS) {
        const entitlements = resolved(plan, policy)
        const resolve = jest.fn(() => entitlements)
        const view = tenantEnforcementView(entitlements.policy.key, stage)
        for (const [module, path] of ROUTES) {
          const http = commercialAccessDecision({ method: 'GET', path, authenticated: true }, resolve, stage)
          const projected = entitlements.modules.find((m) => m.id === module)!
          const webGranted = view.active ? projected.projected.granted : projected.effective.granted
          const context = `${stage}/${policy}/${plan}/${module}`

          // I-1 ⇔ I-3: o web mostra como não contratado exatamente o que a guarda recusa.
          expect({ context, deny: http.outcome === 'deny' }).toEqual({ context, deny: !webGranted })
          // Sombra: nunca recusa e nunca muda a tela; só projeta (mesma projeção do `enforce`).
          if (stage !== 'enforce') expect(http.outcome).not.toBe('deny')
          if (stage !== 'enforce') expect(webGranted).toBe(true)
          if (stage === 'shadow' && policy === MODULAR_ENFORCED) expect(http.outcome === 'would_deny').toBe(!projected.projected.granted)

          // I-1 ⇔ I-2: o ponto assíncrono do mesmo módulo decide igual à rota.
          const action = ASYNC_BY_MODULE.get(module)
          if (action) {
            const async = commercialAsyncDecision(action, resolve, stage)
            expect({ context, outcome: async.outcome, missing: async.missing }).toEqual({ context, outcome: http.outcome, missing: http.missing })
          }
        }
        // `off`: nenhuma camada lê direitos.
        if (stage === 'off') expect(resolve).not.toHaveBeenCalled()
        // Legado e política desconhecida: nunca restringidos nem projetados, em estágio algum.
        if (policy !== MODULAR_ENFORCED) expect(view).toEqual({ active: false, mode: 'inactive' })
      }
    }
  })

  it('a recusa real só existe em enforce, com política modular e módulo fora do plano', () => {
    const free = resolved('FREE', MODULAR_ENFORCED)
    const missing = [...ROUTES.keys()].filter((module) => !free.modules.find((m) => m.id === module)!.projected.granted)
    expect(missing.length).toBeGreaterThan(0)
    for (const module of missing) {
      const decision = commercialAccessDecision({ method: 'GET', path: ROUTES.get(module)!, authenticated: true }, () => free, 'enforce')
      expect(decision.outcome).toBe('deny')
      expect(decision.missing).toContain(module)
    }
  })
})
