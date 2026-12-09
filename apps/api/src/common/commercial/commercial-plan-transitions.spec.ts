/**
 * Lote H — matriz de transições sobre TODAS as rotas da API, com a decisão do MOD-03b em `enforce`
 * (simulado; o estágio real continua `off`): contratação personalizada, upgrade, downgrade,
 * proteção do legado e rollback, nas composições v2 (vigente) e v3 (rascunho, não gravada).
 */
import { join } from 'node:path'
import { routeMetadataInventory } from '../../auth/permissions-inventory'
import { commercialAccessDecision } from './commercial-access-decision'
import {
  getCommercialCatalog,
  getCommercialCatalogV3Draft,
  type CommercialCatalog,
  type CommercialModuleId,
  type TraditionalPlanCode,
} from './commercial-catalog'
import { COMMERCIAL_ENFORCEMENT_STAGE, LEGACY_FULL_ACCESS, MODULAR_ENFORCED, resolveEntitlements } from './commercial-entitlements'

const ROUTES = routeMetadataInventory(join(__dirname, '..', '..')).map((route) => ({
  key: route.route,
  method: route.route.split(' ')[0],
  path: route.path,
  authenticated: route.authenticated,
}))

const PLANS: TraditionalPlanCode[] = ['FREE', 'STARTER', 'PRO', 'BUSINESS']
const CATALOGS: Array<[string, CommercialCatalog]> = [['v2', getCommercialCatalog()], ['v3 (rascunho)', getCommercialCatalogV3Draft()]]
type Override = { featureKey: string; enabled: boolean }

function deniedRoutes(catalog: CommercialCatalog, plan: TraditionalPlanCode, policy: string, overrides: Override[] = []) {
  const resolved = resolveEntitlements({
    catalog, planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides,
    policy: { key: policy, migrationKey: 'LOTE-H/teste', source: 'snapshot' },
  })
  const denied = new Map<string, CommercialModuleId[]>()
  for (const route of ROUTES) {
    const decision = commercialAccessDecision(route, () => resolved, 'enforce')
    if (decision.outcome === 'deny') denied.set(route.key, decision.missing)
  }
  return denied
}

const keys = (map: Map<string, unknown>) => new Set(map.keys())

describe('Lote H: matriz de transições de plano (decisão MOD-03b simulada em enforce)', () => {
  it('pré-condição: nada disso está ativo', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
  })

  describe.each(CATALOGS)('catálogo %s', (_label, catalog) => {
    it('legado: zero rotas recusadas em qualquer plano', () => {
      for (const plan of PLANS) expect(deniedRoutes(catalog, plan, LEGACY_FULL_ACCESS).size).toBe(0)
    })

    it('upgrade nunca perde acesso (recusas monótonas: FREE ⊇ STARTER ⊇ PRO ⊇ BUSINESS)', () => {
      for (let i = 1; i < PLANS.length; i += 1) {
        const lower = keys(deniedRoutes(catalog, PLANS[i - 1], MODULAR_ENFORCED))
        const higher = deniedRoutes(catalog, PLANS[i], MODULAR_ENFORCED)
        for (const route of higher.keys()) expect(lower.has(route)).toBe(true)
      }
    })

    it('downgrade só perde rotas dos módulos que saem da composição', () => {
      for (let i = PLANS.length - 1; i > 0; i -= 1) {
        const from = PLANS[i]
        const to = PLANS[i - 1]
        const fromModules = new Set(catalog.planComposition.find((c) => c.plan === from)!.modules)
        const toModules = new Set(catalog.planComposition.find((c) => c.plan === to)!.modules)
        const leaving = new Set([...fromModules].filter((id) => !toModules.has(id)))
        const before = keys(deniedRoutes(catalog, from, MODULAR_ENFORCED))
        for (const [route, missing] of deniedRoutes(catalog, to, MODULAR_ENFORCED)) {
          if (before.has(route)) continue
          expect(missing.some((id) => leaving.has(id))).toBe(true)
        }
      }
    })

    it('rollback para o legado: recusas somem por completo, em qualquer plano', () => {
      expect(deniedRoutes(catalog, 'FREE', MODULAR_ENFORCED).size).toBeGreaterThan(0)
      for (const plan of PLANS) expect(deniedRoutes(catalog, plan, LEGACY_FULL_ACCESS).size).toBe(0)
    })

    it('contratação personalizada: módulo avulso libera suas rotas e as dependências obrigatórias', () => {
      const base = deniedRoutes(catalog, 'FREE', MODULAR_ENFORCED)
      const custom = deniedRoutes(catalog, 'FREE', MODULAR_ENFORCED, [{ featureKey: 'module:compras_fornecedores', enabled: true }])
      const freed = [...base.keys()].filter((route) => !custom.has(route))
      expect(freed.length).toBeGreaterThan(0)
      // compras_fornecedores exige estoque_produtos: as rotas de estoque também são liberadas.
      expect(freed.some((route) => / \/commerce\/purchase-orders/.test(route))).toBe(true)
      expect(freed.some((route) => / \/commerce\/products/.test(route))).toBe(true)
      for (const missing of custom.values()) {
        expect(missing).not.toContain('compras_fornecedores')
        expect(missing).not.toContain('estoque_produtos')
      }
    })

    it('revogação por override retira só o módulo revogado (FI-1: cobrança da OS segue com Gestão de serviços)', () => {
      const pro = deniedRoutes(catalog, 'PRO', MODULAR_ENFORCED)
      const revoked = deniedRoutes(catalog, 'PRO', MODULAR_ENFORCED, [{ featureKey: 'module:financeiro', enabled: false }])
      for (const [route, missing] of revoked) {
        if (!pro.has(route)) expect(missing).toEqual(['financeiro'])
      }
      expect(revoked.has('GET /finance/charges/stats')).toBe(true)
      expect(revoked.has('GET /finance/charges')).toBe(false)
    })

    it('override de módulo desconhecido é ignorado e não muda nenhuma decisão', () => {
      const base = deniedRoutes(catalog, 'STARTER', MODULAR_ENFORCED)
      const noisy = deniedRoutes(catalog, 'STARTER', MODULAR_ENFORCED, [{ featureKey: 'module:nao_existe', enabled: true }, { featureKey: 'whatsapp', enabled: true }])
      expect([...noisy.keys()].sort()).toEqual([...base.keys()].sort())
    })
  })

  it('v3 em rascunho não muda nenhuma decisão de rota da API em relação à v2 (só o web muda)', () => {
    for (const plan of PLANS) {
      const v2 = deniedRoutes(getCommercialCatalog(), plan, MODULAR_ENFORCED)
      const v3 = deniedRoutes(getCommercialCatalogV3Draft(), plan, MODULAR_ENFORCED)
      expect([...v3.entries()].sort()).toEqual([...v2.entries()].sort())
    }
  })
})
