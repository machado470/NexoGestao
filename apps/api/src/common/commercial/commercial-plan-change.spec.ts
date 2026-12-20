import { SubscriptionStatus } from '@prisma/client'
import { getCommercialCatalog, getCommercialCatalogV3Draft } from './commercial-catalog'
import { EntitlementInput, LEGACY_FULL_ACCESS, resolveEntitlements } from './commercial-entitlements'

/**
 * Lote E — preparação dos testes de mudança de plano (para o MOD-03b).
 *
 * Hoje nada é aplicado: com a política `legacy_full_access`, o direito **efetivo** não muda com o
 * plano. O que muda é o direito **projetado** pela composição proposta. Estes testes fixam o que
 * cada troca de plano faria quando as restrições forem ligadas, sem Stripe, cobrança ou assinatura.
 */
const PLANS = ['FREE', 'STARTER', 'PRO', 'BUSINESS'] as const
type Plan = (typeof PLANS)[number]
const now = new Date('2026-12-09T12:00:00Z')

describe.each([
  ['v2 em vigor', getCommercialCatalog()],
  ['v3 rascunho', getCommercialCatalogV3Draft()],
] as const)('mudança de plano — %s', (_label, catalog) => {
  const input = (planCode: Plan, overrides: EntitlementInput['overrides'] = []): EntitlementInput => ({
    catalog,
    subscription: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date('2027-01-09T12:00:00Z') },
    planCode,
    planDisplayName: planCode,
    capabilities: {},
    limits: {},
    overrides,
    policy: { key: LEGACY_FULL_ACCESS, migrationKey: 'MOD-02b/2026-12-07', source: 'snapshot', capturedAt: now },
    now,
  })
  const projected = (plan: Plan, overrides: EntitlementInput['overrides'] = []) =>
    new Set(resolveEntitlements(input(plan, overrides)).modules.filter((m) => m.projected.granted).map((m) => m.id))
  const effective = (plan: Plan) =>
    resolveEntitlements(input(plan)).modules.map((m) => [m.id, m.effective.granted, m.effective.source])
  const change = (from: Plan, to: Plan, overrides: EntitlementInput['overrides'] = []) => {
    const before = projected(from, overrides)
    const after = projected(to, overrides)
    return {
      gained: [...after].filter((id) => !before.has(id)).sort(),
      lost: [...before].filter((id) => !after.has(id)).sort(),
    }
  }

  it('hoje nenhuma troca de plano muda o direito efetivo (legado, restrições desligadas)', () => {
    for (const from of PLANS) for (const to of PLANS) expect(effective(to)).toEqual(effective(from))
  })

  it('subir de plano só acrescenta módulos; descer só retira', () => {
    for (let i = 0; i < PLANS.length; i++) {
      for (let j = i + 1; j < PLANS.length; j++) {
        expect(change(PLANS[i], PLANS[j]).lost).toEqual([])
        expect(change(PLANS[j], PLANS[i]).gained).toEqual([])
      }
    }
  })

  it('perdas projetadas em cada descida de plano', () => {
    expect(change('STARTER', 'FREE').lost).toEqual(['estoque_produtos', 'financeiro', 'gestao_equipe'])
    expect(change('PRO', 'STARTER').lost).toEqual(['compras_fornecedores', 'gestao_fiscal', 'inteligencia_empresarial', 'vendas_pdv', 'whatsapp'])
    expect(change('BUSINESS', 'PRO').lost).toEqual(['governanca_avancada'])
    // Gestão de serviços e CRM ficam em todos os planos: a jornada da OS nunca se perde numa troca.
    for (const plan of PLANS) for (const id of ['gestao_servicos', 'comercial_crm']) expect(projected(plan).has(id as never)).toBe(true)
  })

  it('override por organização atravessa a troca de plano, com as dependências', () => {
    const overrides = [{ featureKey: 'module:compras_fornecedores', enabled: true }]
    expect(change('PRO', 'FREE', overrides).lost).not.toContain('compras_fornecedores')
    expect(change('PRO', 'FREE', overrides).lost).not.toContain('estoque_produtos')
    const free = resolveEntitlements(input('FREE', overrides))
    expect(free.modules.find((m) => m.id === 'compras_fornecedores')?.projected).toEqual({ granted: true, source: 'override' })
    expect(free.modules.find((m) => m.id === 'estoque_produtos')?.projected).toEqual({ granted: true, source: 'dependency' })
  })

  it('override negativo retira o módulo em qualquer plano', () => {
    const overrides = [{ featureKey: 'module:whatsapp', enabled: false }]
    for (const plan of PLANS) expect(projected(plan, overrides).has('whatsapp')).toBe(false)
  })

  it('`projectedLosses` acompanha o plano de destino', () => {
    for (const plan of PLANS) {
      const losses = resolveEntitlements(input(plan)).projectedLosses
      const kept = projected(plan)
      expect(losses.every((id) => !kept.has(id))).toBe(true)
    }
    expect(resolveEntitlements(input('BUSINESS')).projectedLosses).toEqual([])
  })
})
