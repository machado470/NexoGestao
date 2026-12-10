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
    // R6: duas despesas recentes e uma antiga (fora da janela de 90 dias) na organização FREE.
    const expense = (createdAt: Date) => ({ orgId: orgWithout, title: `QA R6 ${qa}`, amountCents: 100, category: 'WATER' as const, occurredAt: createdAt, createdAt })
    await prisma.expense.createMany({
      data: [expense(now), expense(new Date(now.getTime() - 10 * 86_400_000)), expense(new Date(now.getTime() - 120 * 86_400_000))],
    })
    // Lote C: a pessoa do administrador não conta como uso de Gestão de equipe; um técnico sem usuário conta.
    const admin = await prisma.user.create({ data: { orgId: orgWithout, email: `r6-admin-${qa}@test.invalid`, role: 'ADMIN', active: true } })
    await prisma.person.create({ data: { orgId: orgWithout, userId: admin.id, name: 'QA R6 administrador', role: 'ADMIN' } })
    await prisma.person.create({ data: { orgId: orgWithout, name: 'QA R6 técnico', role: 'TECH' } })
    // Pessoa antiga (fora da janela) na outra organização: aparece só na última atividade.
    await prisma.person.create({ data: { orgId: orgWithPlan, name: 'QA R6 antigo', role: 'TECH', createdAt: new Date(now.getTime() - 200 * 86_400_000) } })
    service.registerRoutes([{ path: '/finance/charges', roles: ['ADMIN', 'MANAGER'] }, { path: '/service-orders', roles: [] }])
  })

  afterAll(async () => {
    try {
      await prisma.expense.deleteMany({ where: { orgId: { in: [orgWithPlan, orgWithout] } } })
      await prisma.person.deleteMany({ where: { orgId: { in: [orgWithPlan, orgWithout] } } })
      await prisma.user.deleteMany({ where: { orgId: { in: [orgWithPlan, orgWithout] } } })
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

  it('R6: uso e funcionalidades críticas numa transação READ ONLY, sem alterar a saída padrão', async () => {
    const counts = async () => Promise.all([prisma.subscription.count(), prisma.expense.count(), prisma.person.count(), prisma.tenantFeatureOverride.count()])
    const before = await counts()
    const collect = async (svc: CommercialEntitlementsService, options: { usage?: boolean; features?: boolean }) => {
      const tenants: any[] = []
      let cursor: string | undefined
      do {
        const page = await svc.projectionImpact({ limit: 500, cursor, ...options })
        tenants.push(...page.tenants)
        cursor = page.page.nextCursor ?? undefined
      } while (cursor)
      return tenants
    }
    const { plain, withR6, summary } = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
      const svc = new CommercialEntitlementsService(tx as any, new CommercialPolicyService(tx as any, new TenantOperationsService()), new CommercialCatalogService(tx as any))
      return {
        plain: await collect(svc, {}),
        withR6: await collect(svc, { usage: true, features: true }),
        summary: await svc.projectionImpactSummary(undefined, { usage: true, features: true }),
      }
    })
    expect(await counts()).toEqual(before)

    // Sem flags, os campos de sempre; com flags, os mesmos valores mais as seções R6.
    expect(plain.find((t) => t.orgId === orgWithout)).not.toHaveProperty('usage')
    const free = withR6.find((t) => t.orgId === orgWithout)
    const { usage, usageBySource, lastUsedAt, lossesInUse, lossesInDormantUse, lossesUnmeasured, featureAccessDenied, ...base } = free
    // Lote O: perdas em módulos sem medida (ou medidos em parte, sem registro) ficam à parte, nunca "sem uso".
    expect(lossesUnmeasured).toEqual(expect.arrayContaining(['governanca_avancada', 'inteligencia_empresarial']))
    expect(lossesUnmeasured.filter((id: string) => (lossesInUse ?? []).includes(id))).toEqual([])
    expect(base).toEqual(plain.find((t) => t.orgId === orgWithout))

    // Só as duas despesas dentro da janela contam; o FREE perderia o Financeiro, que usa.
    expect(usage.financeiro).toBe(2)
    expect(lossesInUse).toContain('financeiro')
    // Pessoas: o administrador fica de fora; só o técnico conta.
    expect(usage.gestao_equipe).toBe(1)
    expect(usageBySource['gestao_equipe.person']).toBe(1)
    // Última atividade usa todo o histórico; Financeiro em uso não é "parado".
    expect(lastUsedAt.financeiro).not.toBeNull()
    expect(lossesInDormantUse).not.toContain('financeiro')
    const pro = withR6.find((t) => t.orgId === orgWithPlan)
    expect(pro.usage.gestao_equipe).toBe(0)
    expect(pro.lastUsedAt.gestao_equipe).not.toBeNull()
    expect(featureAccessDenied).toEqual(['lembrete_cobranca'])
    expect(withR6.find((t) => t.orgId === orgWithPlan).featureAccessDenied).toEqual([])
    expect(summary.usage!.lossesInUseByModule.financeiro).toBeGreaterThanOrEqual(1)
    expect(summary.featureAccess!.tenantsWithDeniedFeatures).toBeGreaterThanOrEqual(1)
  })

  it('Lote E: troca de plano grava snapshot novo de legado e muda só o projetado; acesso efetivo igual', async () => {
    const free = await prisma.plan.findUniqueOrThrow({ where: { name: PlanName.FREE } })
    const subscription = await prisma.subscription.findFirstOrThrow({ where: { orgId: orgWithPlan } })
    const snapshotsBefore = await prisma.subscriptionCommercialSnapshot.findMany({ where: { orgId: orgWithPlan }, orderBy: { capturedAt: 'asc' } })
    const before = await service.resolve(orgWithPlan)
    try {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { planId: free.id } })
      const after = await service.resolve(orgWithPlan)
      expect(before.plan.code).toBe('PRO')
      expect(after.plan.code).toBe('FREE')
      // A troca grava um snapshot novo (`PLAN_CHANGED`), só por acréscimo, ainda com a política de
      // legado (o trigger do MOD-02b fixa `LEGACY_FULL_ACCESS` até o MOD-03b). Os anteriores não mudam.
      expect(after.policy).toMatchObject({ key: before.policy.key, migrationKey: before.policy.migrationKey, source: 'snapshot', supported: true })
      const snapshotsAfter = await prisma.subscriptionCommercialSnapshot.findMany({ where: { orgId: orgWithPlan }, orderBy: { capturedAt: 'asc' } })
      expect(snapshotsAfter.slice(0, snapshotsBefore.length)).toEqual(snapshotsBefore)
      expect(snapshotsAfter.slice(snapshotsBefore.length)).toEqual([
        expect.objectContaining({ planId: free.id, reason: 'PLAN_CHANGED', entitlementPolicy: 'LEGACY_FULL_ACCESS', migrationKey: 'MOD-02b/2026-12-07' }),
      ])
      // Hoje nada é aplicado: o efetivo é o mesmo nos dois planos.
      expect(after.modules.map((m) => [m.id, m.effective])).toEqual(before.modules.map((m) => [m.id, m.effective]))
      // O projetado segue o plano de destino; o override de Governança atravessa a troca.
      expect(before.projectedLosses).toEqual([])
      expect(after.projectedLosses).toEqual(expect.arrayContaining(['financeiro', 'estoque_produtos', 'whatsapp']))
      expect(after.projectedLosses).not.toContain('governanca_avancada')
      expect(after.modules.find((m) => m.id === 'governanca_avancada')!.projected).toEqual({ granted: true, source: 'override' })
    } finally {
      await prisma.subscription.update({ where: { id: subscription.id }, data: { planId: subscription.planId } })
    }
    expect((await service.resolve(orgWithPlan)).plan.code).toBe('PRO')
  })
})
