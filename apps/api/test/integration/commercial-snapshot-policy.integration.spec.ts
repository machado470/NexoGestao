import { PlanName, PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import { CommercialCatalogService } from '../../src/common/commercial/commercial-catalog.service'
import { CommercialEntitlementsService } from '../../src/common/commercial/commercial-entitlements.service'
import { CommercialPolicyService } from '../../src/common/commercial/commercial-policy.service'
import { TenantOperationsService } from '../../src/common/tenant-ops/tenant-ops.service'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote F — a política de acesso dos snapshots é herdada nas mudanças de plano.
 *
 * Sem histórico, a assinatura recebe a política padrão (legado, igual a hoje). Com uma política
 * já registrada para a organização (a que o MOD-03b vai aplicar), subir ou descer de plano não
 * reabre o acesso integral. Overrides (exceções autorizadas) atravessam as trocas. Cada
 * organização só herda do próprio histórico.
 */
describeRealIntegration('Política herdada nas mudanças de plano (Lote F) / PostgreSQL real', () => {
  jest.setTimeout(60000)
  const prisma = new PrismaClient()
  const service = new CommercialEntitlementsService(
    prisma as any,
    new CommercialPolicyService(prisma as any, new TenantOperationsService()),
    new CommercialCatalogService(prisma as any),
  )
  const qa = randomUUID().slice(0, 8)
  const governed = randomUUID()
  const neighbour = randomUUID()
  const fresh = randomUUID()
  const orgs = [governed, neighbour, fresh]
  const RESTRICTED = 'QA_LOTE_F_RESTRICTED'
  const plans: Record<string, string> = {}
  const period = () => {
    const now = new Date()
    return { currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000) }
  }
  const snapshots = (orgId: string) =>
    prisma.subscriptionCommercialSnapshot.findMany({ where: { orgId }, orderBy: { capturedAt: 'asc' } })
  const changePlan = (orgId: string, plan: PlanName) =>
    prisma.subscription.update({ where: { orgId }, data: { planId: plans[plan] } })

  beforeAll(async () => {
    const prices: Record<string, number> = { FREE: 0, STARTER: 4990, PRO: 13990, BUSINESS: 29990 }
    for (const name of [PlanName.FREE, PlanName.STARTER, PlanName.PRO, PlanName.BUSINESS]) {
      const plan = await prisma.plan.upsert({ where: { name }, update: {}, create: { name, displayName: name, priceCents: prices[name] } })
      plans[name] = plan.id
    }
    for (const id of orgs) await prisma.organization.create({ data: { id, name: `Lote F ${qa}`, slug: `lote-f-${id.slice(0, 8)}` } })
    await prisma.subscription.create({ data: { orgId: governed, planId: plans.PRO, status: 'ACTIVE', ...period() } })
    await prisma.subscription.create({ data: { orgId: neighbour, planId: plans.PRO, status: 'ACTIVE', ...period() } })
    // Exceção autorizada da organização governada.
    await prisma.tenantFeatureOverride.create({ data: { orgId: governed, featureKey: 'module:whatsapp', enabled: true, reason: 'QA Lote F' } })
  })

  afterAll(async () => {
    try {
      const where = { orgId: { in: orgs } }
      await prisma.tenantFeatureOverride.deleteMany({ where })
      await prisma.subscription.deleteMany({ where }) // snapshots saem em cascata
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } })
    } finally {
      await prisma.$disconnect()
    }
  })

  it('assinatura nova sem histórico recebe a política padrão (comportamento de hoje)', async () => {
    const [first] = await snapshots(governed)
    expect(first).toMatchObject({ reason: 'SUBSCRIPTION_CREATED', entitlementPolicy: 'LEGACY_FULL_ACCESS', migrationKey: 'MOD-02b/2026-12-07' })
    expect((await service.resolve(governed)).policy).toMatchObject({ key: 'LEGACY_FULL_ACCESS', source: 'snapshot', supported: true })
  })

  it('com política registrada, subir e descer de plano não reabre o acesso integral', async () => {
    const subscription = await prisma.subscription.findUniqueOrThrow({ where: { orgId: governed } })
    // Simula a política que o MOD-03b vai registrar (snapshot só por acréscimo).
    await prisma.subscriptionCommercialSnapshot.create({
      data: {
        subscriptionId: subscription.id, orgId: governed, planId: plans.PRO, planName: PlanName.PRO, planDisplayName: 'PRO',
        priceCents: 13990, entitlementPolicy: RESTRICTED, migrationKey: 'QA/lote-f', reason: 'QA_POLICY', capturedAt: new Date(),
      },
    })
    for (const plan of [PlanName.BUSINESS, PlanName.FREE, PlanName.STARTER] as const) {
      await changePlan(governed, plan)
      const last = (await snapshots(governed)).at(-1)!
      expect(last).toMatchObject({ reason: 'PLAN_CHANGED', planId: plans[plan], entitlementPolicy: RESTRICTED, migrationKey: 'QA/lote-f' })
      const resolved = await service.resolve(governed)
      expect(resolved.plan.code).toBe(plan)
      expect(resolved.policy).toMatchObject({ key: RESTRICTED, source: 'snapshot' })
    }
  })

  it('exceções autorizadas atravessam as trocas de plano', async () => {
    await changePlan(governed, PlanName.FREE)
    const resolved = await service.resolve(governed)
    expect(resolved.modules.find((m) => m.id === 'whatsapp')!.projected).toEqual({ granted: true, source: 'override' })
    expect(resolved.projectedLosses).not.toContain('whatsapp')
  })

  it('isolamento: a política de uma organização não passa para outra', async () => {
    await changePlan(neighbour, PlanName.STARTER)
    await changePlan(neighbour, PlanName.BUSINESS)
    const neighbourSnapshots = await snapshots(neighbour)
    expect(neighbourSnapshots.map((s) => s.entitlementPolicy)).toEqual(['LEGACY_FULL_ACCESS', 'LEGACY_FULL_ACCESS', 'LEGACY_FULL_ACCESS'])
    expect((await service.resolve(neighbour)).policy.key).toBe('LEGACY_FULL_ACCESS')
    expect((await service.resolve(governed)).policy.key).toBe(RESTRICTED)
  })

  it('duas trocas na mesma transação ficam ordenadas e a última vale', async () => {
    await prisma.subscription.create({ data: { orgId: fresh, planId: plans.FREE, status: 'ACTIVE', ...period() } })
    await prisma.$transaction(async (tx) => {
      await tx.subscription.update({ where: { orgId: fresh }, data: { planId: plans.PRO } })
      await tx.subscription.update({ where: { orgId: fresh }, data: { planId: plans.STARTER } })
    })
    const history = await snapshots(fresh)
    expect(history.map((s) => s.reason)).toEqual(['SUBSCRIPTION_CREATED', 'PLAN_CHANGED', 'PLAN_CHANGED'])
    expect(history.map((s) => s.planId)).toEqual([plans.FREE, plans.PRO, plans.STARTER])
    // `clock_timestamp()` grava microssegundos; `Date` trunca em milissegundos e duas trocas na mesma
    // transação podem cair no mesmo milissegundo. Compara o valor do banco, em microssegundos.
    const micros = await prisma.$queryRaw<Array<{ us: string }>>`
      SELECT (extract(epoch FROM "capturedAt") * 1000000)::bigint::text AS us
      FROM "SubscriptionCommercialSnapshot" WHERE "orgId" = ${fresh} ORDER BY "capturedAt" ASC`
    expect(micros).toHaveLength(3)
    expect(new Set(micros.map((row) => row.us)).size).toBe(3)
  })

  it('mudança sem troca de plano não grava snapshot; snapshots continuam imutáveis', async () => {
    const before = (await snapshots(fresh)).length
    await prisma.subscription.update({ where: { orgId: fresh }, data: { status: 'PAST_DUE' } })
    expect(await snapshots(fresh)).toHaveLength(before)
    const [first] = await snapshots(fresh)
    await expect(prisma.subscriptionCommercialSnapshot.update({ where: { id: first.id }, data: { entitlementPolicy: 'X' } })).rejects.toThrow(/imutáveis/)
    await expect(prisma.subscriptionCommercialSnapshot.delete({ where: { id: first.id } })).rejects.toThrow(/imutáveis/)
  })
})
