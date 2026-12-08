import { SubscriptionStatus } from '@prisma/client'
import { getCommercialCatalog } from './commercial-catalog'
import { CommercialEntitlementsService, IMPACT_DEFAULT_PAGE, IMPACT_MAX_PAGE, clampImpactLimit } from './commercial-entitlements.service'

const catalog = getCommercialCatalog()
const context = (planName: string) => ({
  subscription: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date('2099-01-01T00:00:00Z') },
  planName,
  planDisplayName: planName,
  limits: { message_sends: 1 },
  features: { advanced_automation: false },
  featureOverrides: [],
})

function build(plans: Record<string, string>, snapshots: Record<string, unknown> = {}, cls?: unknown) {
  const policy = {
    getContext: jest.fn(async (orgId: string) => context(plans[orgId])),
    getContextsReadOnly: jest.fn(async (orgIds: string[]) => new Map(orgIds.map((id) => [id, context(plans[id])]))),
  }
  const ids = Object.keys(plans).sort()
  const prisma = {
    subscriptionCommercialSnapshot: {
      findFirst: jest.fn(async ({ where }: any) => snapshots[where.orgId] ?? null),
      findMany: jest.fn(async ({ where }: any) =>
        where.orgId.in.filter((id: string) => snapshots[id]).map((id: string) => ({ orgId: id, ...(snapshots[id] as object) }))),
    },
    organization: {
      findMany: jest.fn(async ({ where, take }: any) =>
        ids.filter((id) => !where?.id?.gt || id > where.id.gt).slice(0, take).map((id) => ({ id, name: `Org ${id}` }))),
    },
  }
  const catalogService = { getCurrent: jest.fn(async () => ({ catalog, status: 'proposal', source: 'database' })) }
  const service = new CommercialEntitlementsService(prisma as any, policy as any, catalogService as any, undefined, cls as any)
  service.registerRoutes([
    { path: '/finance/charges', roles: ['ADMIN', 'MANAGER'] },
    { path: '/service-orders', roles: [] },
    { path: '/rota-nova', roles: ['ADMIN'], route: 'GET /rota-nova' },
  ])
  return { service, policy, prisma }
}

describe('CommercialEntitlementsService (MOD-03a)', () => {
  it('lê o contexto comercial em modo somente leitura e a política do snapshot mais recente da organização', async () => {
    const capturedAt = new Date('2026-12-07T15:00:00Z')
    const { service, policy, prisma } = build({ a: 'FREE' }, { a: { entitlementPolicy: 'LEGACY_FULL_ACCESS', migrationKey: 'MOD-02b/2026-12-07', capturedAt } })
    const resolved = await service.resolve('a')
    expect(policy.getContext).toHaveBeenCalledWith('a', undefined, { readOnly: true })
    expect(prisma.subscriptionCommercialSnapshot.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { orgId: 'a' }, orderBy: { capturedAt: 'desc' } }))
    expect(resolved.policy).toMatchObject({ key: 'LEGACY_FULL_ACCESS', source: 'snapshot', capturedAt })
  })

  it('visão do tenant não expõe projeção, perdas nem composição', async () => {
    const { service } = build({ a: 'FREE' })
    const view = await service.forTenant('a', 'STAFF')
    const serialized = JSON.stringify(view)
    expect(serialized).not.toMatch(/projected|projectedLosses|plan_composition|compositionValidated|not_in_plan/)
    const finance = view.modules.find((m) => m.id === 'financeiro')!
    expect(finance).toEqual({ id: 'financeiro', name: expect.any(String), availability: 'available', routes: expect.arrayContaining(['/finance', '/financial-ledger']), granted: true, roleAllowed: false, allowed: false })
    expect(view.modules.find((m) => m.id === 'gestao_servicos')).toMatchObject({ granted: true, roleAllowed: true, allowed: true })
  })

  it('compatibilidade: todo módulo existente segue concedido para todos os planos', async () => {
    const { service } = build({ a: 'FREE', b: 'STARTER', c: 'PRO', d: 'BUSINESS' })
    for (const org of ['a', 'b', 'c', 'd']) {
      const view = await service.forTenant(org, 'ADMIN')
      expect(view.modules.filter((m) => m.availability !== 'unavailable').every((m) => m.granted)).toBe(true)
      expect(view.enforcement.active).toBe(false)
    }
  })

  it('impacto agrega quem perderia módulos pela composição proposta, por plano e por módulo', async () => {
    const { service } = build({ a: 'FREE', b: 'BUSINESS' })
    const impact = await service.projectionImpact()
    expect(impact.tenantCount).toBe(2)
    expect(impact.tenantsWithProjectedLosses).toBe(1)
    expect(impact.lossesByModule.financeiro).toBe(1)
    expect(impact.byPlan.FREE).toMatchObject({ tenants: 1, withLosses: 1 })
    expect(impact.byPlan.BUSINESS).toEqual({ tenants: 1, withLosses: 0, lossesByModule: {} })
    expect(impact.tenants.find((t) => t.orgId === 'b')!.projectedLosses).toEqual([])
    expect(impact.page).toEqual({ limit: IMPACT_DEFAULT_PAGE, cursor: null, nextCursor: null })
  })

  it('impacto usa número fixo de consultas por página, qualquer que seja o número de organizações', async () => {
    const calls = async (n: number) => {
      const plans = Object.fromEntries(Array.from({ length: n }, (_, i) => [`org-${String(i).padStart(4, '0')}`, i % 2 ? 'PRO' : 'FREE']))
      const { service, policy, prisma } = build(plans)
      await service.projectionImpact({ limit: IMPACT_MAX_PAGE })
      return {
        organizations: prisma.organization.findMany.mock.calls.length,
        contexts: policy.getContextsReadOnly.mock.calls.length,
        perOrgContext: policy.getContext.mock.calls.length,
        snapshots: prisma.subscriptionCommercialSnapshot.findMany.mock.calls.length,
        perOrgSnapshot: prisma.subscriptionCommercialSnapshot.findFirst.mock.calls.length,
      }
    }
    const expected = { organizations: 1, contexts: 1, perOrgContext: 0, snapshots: 1, perOrgSnapshot: 0 }
    expect(await calls(3)).toEqual(expected)
    expect(await calls(400)).toEqual(expected)
  })

  it('impacto pagina por cursor estável (id), sem repetir nem pular organizações', async () => {
    const { service } = build({ e: 'FREE', a: 'FREE', d: 'PRO', b: 'STARTER', c: 'BUSINESS' })
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const impact = await service.projectionImpact({ limit: 2, cursor })
      seen.push(...impact.tenants.map((t) => t.orgId))
      cursor = impact.page.nextCursor ?? undefined
      pages += 1
    } while (cursor)
    expect(seen).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(pages).toBe(3)
  })

  it('limite fora da faixa é ajustado (padrão 100, máximo 500)', () => {
    expect(clampImpactLimit(undefined)).toBe(IMPACT_DEFAULT_PAGE)
    expect(clampImpactLimit(0)).toBe(1)
    expect(clampImpactLimit(10_000)).toBe(IMPACT_MAX_PAGE)
    expect(clampImpactLimit(7.9)).toBe(7)
  })

  it('resumo percorre todas as páginas e soma por plano, sem lista nominal', async () => {
    const n = IMPACT_MAX_PAGE * 2 + 3
    const plans = Object.fromEntries(Array.from({ length: n }, (_, i) => [`org-${String(i).padStart(5, '0')}`, i < 3 ? 'BUSINESS' : 'FREE']))
    const { service, prisma } = build(plans)
    const summary = await service.projectionImpactSummary()
    expect(prisma.organization.findMany).toHaveBeenCalledTimes(3)
    expect(summary.tenantCount).toBe(n)
    expect(summary.tenantsWithProjectedLosses).toBe(n - 3)
    expect(summary.byPlan.BUSINESS).toEqual({ tenants: 3, withLosses: 0, lossesByModule: {} })
    expect(summary.byPlan.FREE.lossesByModule.financeiro).toBe(n - 3)
    expect(JSON.stringify(summary)).not.toMatch(/org-0|"tenants":\[/)
  })

  it('registra rotas sem área comercial para diagnóstico', () => {
    const { service } = build({})
    expect(service.unclassifiedRoutes()).toEqual(['GET /rota-nova'])
  })

  describe('escopo multi-tenant (P2 da #1316)', () => {
    const httpScope = (values: Record<string, unknown>) => ({ isActive: () => true, get: (key: string) => values[key] })

    it('em requisição HTTP sem o contexto da plataforma, as leituras entre organizações falham fechadas', async () => {
      const { service, policy } = build({ a: 'FREE', b: 'PRO' }, {}, httpScope({ isHttpRequest: true, orgId: 'a' }))
      await expect(service.projectionImpact()).rejects.toThrow('Leitura entre organizações')
      await expect(service.projectionImpactSummary()).rejects.toThrow('Leitura entre organizações')
      await expect(service.resolveForPlatform('b')).rejects.toThrow('Leitura entre organizações')
      await expect(service.resolve('b')).rejects.toThrow('outra organização')
      expect(policy.getContextsReadOnly).not.toHaveBeenCalled()
      expect(policy.getContext).not.toHaveBeenCalled()
    })

    it('a própria organização continua resolvida no escopo do tenant', async () => {
      const { service } = build({ a: 'FREE' }, {}, httpScope({ isHttpRequest: true, orgId: 'a' }))
      await expect(service.forTenant('a', 'ADMIN')).resolves.toMatchObject({ plan: { code: 'FREE' } })
    })

    it('com o contexto da plataforma, lê qualquer organização', async () => {
      const { service } = build({ a: 'FREE', b: 'PRO' }, {}, httpScope({ isHttpRequest: true, orgId: 'a', platformCrossTenantRead: true }))
      await expect(service.resolveForPlatform('b')).resolves.toMatchObject({ plan: { code: 'PRO' } })
      await expect(service.projectionImpactSummary()).resolves.toMatchObject({ tenantCount: 2 })
    })

    it('fora de HTTP (scripts e jobs) não há escopo de tenant no Prisma', async () => {
      const { service } = build({ a: 'FREE', b: 'PRO' }, {}, { isActive: () => false, get: () => undefined })
      await expect(service.projectionImpactSummary()).resolves.toMatchObject({ tenantCount: 2 })
    })
  })
})
