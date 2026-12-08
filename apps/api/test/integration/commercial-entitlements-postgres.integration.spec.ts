import { PlanName, PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import { CommercialCatalogService } from '../../src/common/commercial/commercial-catalog.service'
import { CommercialEntitlementsService } from '../../src/common/commercial/commercial-entitlements.service'
import { CommercialPolicyService } from '../../src/common/commercial/commercial-policy.service'
import { TenantOperationsService } from '../../src/common/tenant-ops/tenant-ops.service'
import { describeRealIntegration } from './infra-guards'

/**
 * MOD-03a com PostgreSQL real: direitos resolvidos a partir do snapshot criado pelo
 * trigger do MOD-02b, sem escrita em assinaturas e com isolamento entre organizações.
 */
describeRealIntegration('Direitos comerciais (MOD-03a) / PostgreSQL real', () => {
  jest.setTimeout(60000)
  const prisma = new PrismaClient()
  const policy = new CommercialPolicyService(prisma as any, new TenantOperationsService())
  const service = new CommercialEntitlementsService(prisma as any, policy, new CommercialCatalogService(prisma as any))
  const qa = randomUUID().slice(0, 8)
  const orgWithPlan = randomUUID()
  const orgWithout = randomUUID()

  beforeAll(async () => {
    await prisma.plan.upsert({ where: { name: PlanName.FREE }, update: {}, create: { name: PlanName.FREE, displayName: 'Free', priceCents: 0 } })
    const pro = await prisma.plan.upsert({ where: { name: PlanName.PRO }, update: {}, create: { name: PlanName.PRO, displayName: 'Pro', priceCents: 13990 } })
    await prisma.organization.create({ data: { id: orgWithPlan, name: 'Direitos QA PRO', slug: `direitos-pro-${qa}` } })
    await prisma.organization.create({ data: { id: orgWithout, name: 'Direitos QA sem assinatura', slug: `direitos-sem-${qa}` } })
    const now = new Date()
    await prisma.subscription.create({
      data: { orgId: orgWithPlan, planId: pro.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000) },
    })
    await prisma.tenantFeatureOverride.create({ data: { orgId: orgWithPlan, featureKey: 'module:governanca_avancada', enabled: true, reason: 'QA MOD-03a' } })
    service.registerRoutes([{ path: '/finance/charges', roles: ['ADMIN', 'MANAGER'] }, { path: '/service-orders', roles: [] }])
  })

  afterAll(async () => {
    try {
      await prisma.tenantFeatureOverride.deleteMany({ where: { orgId: { in: [orgWithPlan, orgWithout] } } })
      await prisma.subscription.deleteMany({ where: { orgId: { in: [orgWithPlan, orgWithout] } } })
      await prisma.organization.deleteMany({ where: { id: { in: [orgWithPlan, orgWithout] } } })
    } finally {
      await prisma.$disconnect()
    }
  })

  it('usa a política do snapshot criado pelo trigger e preserva todos os módulos existentes', async () => {
    const resolved = await service.resolve(orgWithPlan)
    expect(resolved.policy).toMatchObject({ key: 'LEGACY_FULL_ACCESS', migrationKey: 'MOD-02b/2026-12-07', source: 'snapshot', supported: true })
    expect(resolved.plan.code).toBe('PRO')
    expect(resolved.modules.filter((m) => m.availability !== 'unavailable').every((m) => m.effective.granted)).toBe(true)
    const governance = resolved.modules.find((m) => m.id === 'governanca_avancada')!
    expect(governance.projected).toEqual({ granted: true, source: 'override' })
    expect(resolved.projectedLosses).toEqual([])
  })

  it('organização sem assinatura: FREE em memória, política padrão e nenhuma assinatura criada', async () => {
    const before = await prisma.subscription.count({ where: { orgId: orgWithout } })
    const resolved = await service.resolve(orgWithout)
    expect(before).toBe(0)
    expect(await prisma.subscription.count({ where: { orgId: orgWithout } })).toBe(0)
    expect(resolved.plan.code).toBe('FREE')
    expect(resolved.policy).toMatchObject({ key: 'LEGACY_FULL_ACCESS', source: 'default' })
    expect(resolved.projectedLosses.length).toBeGreaterThan(0)
  })

  it('isolamento: override e snapshot de uma organização não aparecem na outra', async () => {
    const other = await service.resolve(orgWithout)
    expect(other.modules.find((m) => m.id === 'governanca_avancada')!.override).toBeNull()
    const tenantView = await service.forTenant(orgWithout, 'MANAGER')
    expect(JSON.stringify(tenantView)).not.toContain(orgWithPlan)
  })

  it('o impacto é somente leitura e paginado: assinaturas, snapshots e overrides ficam iguais', async () => {
    const counts = async () => Promise.all([prisma.subscription.count(), prisma.subscriptionCommercialSnapshot.count(), prisma.tenantFeatureOverride.count()])
    const before = await counts()
    const tenants: Array<{ orgId: string; projectedLosses: string[]; plan: string; policy: string }> = []
    let cursor: string | undefined
    do {
      const page = await service.projectionImpact({ limit: 2, cursor })
      tenants.push(...page.tenants)
      cursor = page.page.nextCursor ?? undefined
    } while (cursor)
    const summary = await service.projectionImpactSummary()
    expect(await counts()).toEqual(before)
    expect(new Set(tenants.map((t) => t.orgId)).size).toBe(tenants.length)
    expect(tenants.length).toBe(await prisma.organization.count())
    expect(summary.tenantCount).toBe(tenants.length)
    expect(summary.tenantsWithProjectedLosses).toBe(tenants.filter((t) => t.projectedLosses.length).length)
    expect(tenants.find((t) => t.orgId === orgWithout)!.projectedLosses.length).toBeGreaterThan(0)
  })

  it('o lote do relatório dá o mesmo resultado que a resolução individual', async () => {
    const tenants: Array<{ orgId: string; projectedLosses: string[]; plan: string; policy: string }> = []
    let cursor: string | undefined
    do {
      const page = await service.projectionImpact({ limit: 500, cursor })
      tenants.push(...page.tenants)
      cursor = page.page.nextCursor ?? undefined
    } while (cursor)
    for (const orgId of [orgWithPlan, orgWithout]) {
      const single = await service.resolve(orgId)
      expect(tenants.find((t) => t.orgId === orgId)).toMatchObject({ plan: single.plan.code, policy: single.policy.key, projectedLosses: single.projectedLosses })
    }
  })
})
