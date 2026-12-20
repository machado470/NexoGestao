/**
 * Lote L (I-3) — estado comercial de cada organização no `forTenant` (`GET /commercial/entitlements`).
 *
 * `enforcement` vem de `tenantEnforcementView(política, estágio)`: só `enforce` com política modular liga o
 * web; sombra informa o modo sem mudar a tela; `off` e legado são idênticos ao de antes da I-3.
 */
import { SubscriptionStatus } from '@prisma/client'
import { decideRequiredModules } from './commercial-access-decision'
import { getCommercialCatalog, type CommercialModuleId } from './commercial-catalog'
import { COMMERCIAL_ENFORCEMENT_STAGE, LEGACY_FULL_ACCESS, MODULAR_ENFORCED, type CommercialEnforcementStage } from './commercial-entitlements'
import { CommercialEntitlementsService } from './commercial-entitlements.service'

const catalog = getCommercialCatalog()
const INACTIVE = { active: false, mode: 'inactive' }

function build(stage: CommercialEnforcementStage | undefined, policies: Record<string, string | null>) {
  const policy = {
    getContext: jest.fn(async () => ({
      subscription: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date('2099-01-01T00:00:00Z') },
      planName: 'FREE', planDisplayName: 'FREE', limits: {}, features: {}, featureOverrides: [],
    })),
  }
  const prisma = {
    subscriptionCommercialSnapshot: {
      findFirst: jest.fn(async ({ where }: { where: { orgId: string } }) =>
        policies[where.orgId] ? { entitlementPolicy: policies[where.orgId], migrationKey: 'LOTE-L/spec', capturedAt: new Date('2026-12-09T00:00:00Z') } : null),
    },
  }
  const catalogService = { getCurrent: jest.fn(async () => ({ catalog, status: 'proposal', source: 'database' })) }
  const service = stage === undefined
    ? new CommercialEntitlementsService(prisma as never, policy as never, catalogService as never)
    : new CommercialEntitlementsService(prisma as never, policy as never, catalogService as never, undefined, undefined, stage)
  return { service, policies }
}

describe('Lote L (I-3): estado comercial da organização no forTenant', () => {
  it('estágio versionado é off e, sem token, o serviço usa a constante', async () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    const { service } = build(undefined, { modular: MODULAR_ENFORCED })
    expect((await service.forTenant('modular', 'ADMIN')).enforcement).toEqual(INACTIVE)
  })

  it('off: toda organização recebe exatamente o estado de antes da I-3', async () => {
    const { service } = build('off', { modular: MODULAR_ENFORCED, legacy: LEGACY_FULL_ACCESS, unknown: 'POLITICA_NOVA', none: null })
    for (const orgId of ['modular', 'legacy', 'unknown', 'none']) {
      const view = await service.forTenant(orgId, 'ADMIN')
      const resolved = await service.resolve(orgId)
      expect(view.enforcement).toEqual(INACTIVE)
      expect(view.enforcement).toEqual(resolved.enforcement) // o mesmo valor que o forTenant devolvia antes
    }
  })

  it('shadow: informa o modo só para a política modular, sem ligar o web', async () => {
    const { service } = build('shadow', { modular: MODULAR_ENFORCED, legacy: LEGACY_FULL_ACCESS, unknown: 'POLITICA_NOVA' })
    expect((await service.forTenant('modular', 'ADMIN')).enforcement).toEqual({ active: false, mode: 'shadow' })
    expect((await service.forTenant('legacy', 'ADMIN')).enforcement).toEqual(INACTIVE)
    expect((await service.forTenant('unknown', 'ADMIN')).enforcement).toEqual(INACTIVE)
  })

  it('enforce: só a organização modular liga o web; legado e política desconhecida nunca', async () => {
    const { service } = build('enforce', { modular: MODULAR_ENFORCED, legacy: LEGACY_FULL_ACCESS, unknown: 'POLITICA_NOVA', none: null })
    const modular = await service.forTenant('modular', 'ADMIN')
    expect(modular.enforcement).toEqual({ active: true, mode: 'enforce' })
    expect(modular.modules.find((m) => m.id === 'financeiro')?.granted).toBe(false) // FREE modular sem Financeiro
    for (const orgId of ['legacy', 'unknown', 'none']) {
      const view = await service.forTenant(orgId, 'ADMIN')
      expect(view.enforcement).toEqual(INACTIVE)
      expect(view.modules.filter((m) => m.availability !== 'unavailable').every((m) => m.granted)).toBe(true)
    }
  })

  it('isolamento: chamadas intercaladas de organizações diferentes não se misturam', async () => {
    const { service } = build('enforce', { modular: MODULAR_ENFORCED, legacy: LEGACY_FULL_ACCESS })
    const views = await Promise.all(['modular', 'legacy', 'modular', 'legacy'].map((orgId) => service.forTenant(orgId, 'ADMIN')))
    expect(views.map((v) => v.enforcement.active)).toEqual([true, false, true, false])
    expect(views.map((v) => v.policy.key)).toEqual([MODULAR_ENFORCED, LEGACY_FULL_ACCESS, MODULAR_ENFORCED, LEGACY_FULL_ACCESS])
  })

  it('mudança de política vale na leitura seguinte (sem cache) e o rollback devolve o acesso integral', async () => {
    const { service, policies } = build('enforce', { org: LEGACY_FULL_ACCESS })
    expect((await service.forTenant('org', 'ADMIN')).enforcement).toEqual(INACTIVE)
    policies.org = MODULAR_ENFORCED
    expect((await service.forTenant('org', 'ADMIN')).enforcement).toEqual({ active: true, mode: 'enforce' })
    policies.org = LEGACY_FULL_ACCESS
    const rolledBack = await service.forTenant('org', 'ADMIN')
    expect(rolledBack.enforcement).toEqual(INACTIVE)
    expect(rolledBack.modules.filter((m) => m.availability !== 'unavailable').every((m) => m.granted)).toBe(true)
  })

  it('coerência API ⇔ web: o `granted` exposto é exatamente o que a guarda HTTP decide, módulo a módulo', async () => {
    for (const stage of ['off', 'shadow', 'enforce'] as const) {
      for (const policyKey of [MODULAR_ENFORCED, LEGACY_FULL_ACCESS]) {
        const { service } = build(stage, { org: policyKey })
        const view = await service.forTenant('org', 'ADMIN')
        const resolved = await service.resolve('org')
        for (const module of view.modules) {
          const decision = decideRequiredModules(module.id as CommercialModuleId, [module.id as CommercialModuleId], () => resolved, stage)
          if (view.enforcement.active) expect([module.id, module.granted]).toEqual([module.id, decision.allowed])
          // Sem restrição ligada na tela, nada some: o direito efetivo de hoje (todos concedidos).
          else if (module.availability !== 'unavailable') expect([module.id, module.granted]).toEqual([module.id, true])
          // A tela nunca bloqueia o que a API libera.
          if (decision.allowed && module.availability !== 'unavailable') expect([module.id, module.granted]).toEqual([module.id, true])
        }
      }
    }
  })
})
