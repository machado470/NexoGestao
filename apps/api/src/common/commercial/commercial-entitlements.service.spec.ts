import { SubscriptionStatus } from '@prisma/client'
import { getCommercialCatalog } from './commercial-catalog'
import { CommercialEntitlementsService } from './commercial-entitlements.service'

const catalog = getCommercialCatalog()
const context = (planName: string) => ({
  subscription: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date('2099-01-01T00:00:00Z') },
  planName,
  planDisplayName: planName,
  limits: { message_sends: 1 },
  features: { advanced_automation: false },
  featureOverrides: [],
})

function build(plans: Record<string, string>, snapshots: Record<string, unknown> = {}) {
  const policy = { getContext: jest.fn(async (orgId: string) => context(plans[orgId])) }
  const prisma = {
    subscriptionCommercialSnapshot: { findFirst: jest.fn(async ({ where }: any) => snapshots[where.orgId] ?? null) },
    organization: { findMany: jest.fn(async () => Object.keys(plans).map((id) => ({ id, name: `Org ${id}` }))) },
  }
  const catalogService = { getCurrent: jest.fn(async () => ({ catalog, status: 'proposal', source: 'database' })) }
  const service = new CommercialEntitlementsService(prisma as any, policy as any, catalogService as any)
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
    expect(finance).toEqual({ id: 'financeiro', name: expect.any(String), availability: 'available', granted: true, roleAllowed: false, allowed: false })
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

  it('impacto agrega quem perderia módulos pela composição proposta', async () => {
    const { service } = build({ a: 'FREE', b: 'BUSINESS' })
    const impact = await service.projectionImpact()
    expect(impact.tenantCount).toBe(2)
    expect(impact.tenantsWithProjectedLosses).toBe(1)
    expect(impact.lossesByModule.financeiro).toBe(1)
    expect(impact.tenants.find((t) => t.orgId === 'b')!.projectedLosses).toEqual([])
  })

  it('registra rotas sem área comercial para diagnóstico', () => {
    const { service } = build({})
    expect(service.unclassifiedRoutes()).toEqual(['GET /rota-nova'])
  })
})
