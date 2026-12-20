import { PlanName, PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import { CommercialCatalogService } from '../../src/common/commercial/commercial-catalog.service'
import { CommercialEntitlementsService } from '../../src/common/commercial/commercial-entitlements.service'
import { CommercialPolicyService } from '../../src/common/commercial/commercial-policy.service'
import { commercialEnforcementMode } from '../../src/common/commercial/commercial-entitlements'
import { TenantOperationsService } from '../../src/common/tenant-ops/tenant-ops.service'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote G — troca oficial de política (`commercial_append_policy_snapshot`) e rollback.
 *
 * Nada aqui é usado em execução: prova, em PostgreSQL real, o roteiro de ativação gradual do
 * MOD-03b. Ativar uma organização, trocar de plano, voltar ao legado (rollback) e manter o legado
 * nas trocas seguintes; isolamento entre organizações; validações; e a corrida entre troca de
 * plano e troca de política.
 */
describeRealIntegration('Troca de política e rollback (Lote G) / PostgreSQL real', () => {
  jest.setTimeout(60000)
  const prisma = new PrismaClient()
  const other = new PrismaClient()
  const service = new CommercialEntitlementsService(
    prisma as any,
    new CommercialPolicyService(prisma as any, new TenantOperationsService()),
    new CommercialCatalogService(prisma as any),
  )
  const qa = randomUUID().slice(0, 8)
  const pilot = randomUUID()
  const neighbour = randomUUID()
  const racer = randomUUID()
  const withoutSubscription = randomUUID()
  const orgs = [pilot, neighbour, racer, withoutSubscription]
  const plans: Record<string, string> = {}
  const period = () => {
    const now = new Date()
    return { currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000) }
  }
  const latest = (orgId: string) =>
    prisma.subscriptionCommercialSnapshot.findFirstOrThrow({ where: { orgId }, orderBy: { capturedAt: 'desc' } })
  const setPolicy = (orgId: string, policy: string, key: string, reason: string) =>
    prisma.$queryRaw<Array<{ id: string }>>`SELECT "commercial_append_policy_snapshot"(${orgId}, ${policy}, ${key}, ${reason}) AS id`
  const changePlan = (orgId: string, plan: PlanName) =>
    prisma.subscription.update({ where: { orgId }, data: { planId: plans[plan] } })

  beforeAll(async () => {
    const prices: Record<string, number> = { FREE: 0, STARTER: 4990, PRO: 13990, BUSINESS: 29990 }
    for (const name of [PlanName.FREE, PlanName.STARTER, PlanName.PRO, PlanName.BUSINESS]) {
      const plan = await prisma.plan.upsert({ where: { name }, update: {}, create: { name, displayName: name, priceCents: prices[name] } })
      plans[name] = plan.id
    }
    for (const id of orgs) await prisma.organization.create({ data: { id, name: `Lote G ${qa}`, slug: `lote-g-${id.slice(0, 8)}` } })
    for (const id of [pilot, neighbour, racer]) {
      await prisma.subscription.create({ data: { orgId: id, planId: plans.PRO, status: 'ACTIVE', ...period() } })
    }
  })

  afterAll(async () => {
    try {
      const where = { orgId: { in: orgs } }
      await prisma.subscription.deleteMany({ where }) // snapshots saem em cascata
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } })
    } finally {
      await prisma.$disconnect()
      await other.$disconnect()
    }
  })

  it('ativação piloto: a organização passa a MODULAR_ENFORCED, com o plano atual, sem tocar a vizinha', async () => {
    const [{ id }] = await setPolicy(pilot, 'MODULAR_ENFORCED', 'MOD-03b/piloto-qa', 'POLICY_CHANGED')
    expect(id).toEqual(expect.any(String))
    expect(await latest(pilot)).toMatchObject({ id, planId: plans.PRO, planName: 'PRO', entitlementPolicy: 'MODULAR_ENFORCED', migrationKey: 'MOD-03b/piloto-qa', reason: 'POLICY_CHANGED' })
    const resolved = await service.resolve(pilot)
    expect(resolved.policy).toMatchObject({ key: 'MODULAR_ENFORCED', supported: true })
    // Estágio global desligado: nada é restringido, nem para a organização piloto.
    expect(resolved.enforcement.active).toBe(false)
    expect(commercialEnforcementMode(resolved.policy.key)).toEqual({ mode: 'off', reason: 'stage_off' })
    expect(await latest(neighbour)).toMatchObject({ entitlementPolicy: 'LEGACY_FULL_ACCESS' })
  })

  it('trocas de plano da organização piloto mantêm a política (sem reabrir o acesso integral)', async () => {
    for (const plan of [PlanName.FREE, PlanName.BUSINESS] as const) {
      await changePlan(pilot, plan)
      expect(await latest(pilot)).toMatchObject({ reason: 'PLAN_CHANGED', planName: plan, entitlementPolicy: 'MODULAR_ENFORCED', migrationKey: 'MOD-03b/piloto-qa' })
    }
  })

  it('rollback: volta ao legado, e o legado se mantém nas trocas seguintes', async () => {
    await setPolicy(pilot, 'LEGACY_FULL_ACCESS', 'ROLLBACK/qa', 'POLICY_ROLLBACK')
    expect(await latest(pilot)).toMatchObject({ planName: 'BUSINESS', entitlementPolicy: 'LEGACY_FULL_ACCESS', reason: 'POLICY_ROLLBACK' })
    expect(commercialEnforcementMode('LEGACY_FULL_ACCESS', 'enforce')).toEqual({ mode: 'off', reason: 'legacy_protected' })
    await changePlan(pilot, PlanName.STARTER)
    expect(await latest(pilot)).toMatchObject({ reason: 'PLAN_CHANGED', planName: 'STARTER', entitlementPolicy: 'LEGACY_FULL_ACCESS', migrationKey: 'ROLLBACK/qa' })
    expect((await service.resolve(pilot)).policy.key).toBe('LEGACY_FULL_ACCESS')
  })

  it('histórico completo e imutável: toda troca fica registrada, em ordem', async () => {
    const history = await prisma.subscriptionCommercialSnapshot.findMany({ where: { orgId: pilot }, orderBy: { capturedAt: 'asc' } })
    expect(history.map((row) => `${row.reason}:${row.planName}:${row.entitlementPolicy}`)).toEqual([
      'SUBSCRIPTION_CREATED:PRO:LEGACY_FULL_ACCESS',
      'POLICY_CHANGED:PRO:MODULAR_ENFORCED',
      'PLAN_CHANGED:FREE:MODULAR_ENFORCED',
      'PLAN_CHANGED:BUSINESS:MODULAR_ENFORCED',
      'POLICY_ROLLBACK:BUSINESS:LEGACY_FULL_ACCESS',
      'PLAN_CHANGED:STARTER:LEGACY_FULL_ACCESS',
    ])
    await expect(prisma.subscriptionCommercialSnapshot.update({ where: { id: history[1].id }, data: { entitlementPolicy: 'LEGACY_FULL_ACCESS' } })).rejects.toThrow()
    await expect(prisma.subscriptionCommercialSnapshot.delete({ where: { id: history[1].id } })).rejects.toThrow()
  })

  it('validações: política desconhecida, motivo inválido, chave vazia e organização sem assinatura', async () => {
    await expect(setPolicy(neighbour, 'QA_DESCONHECIDA', 'MOD-03b/qa', 'POLICY_CHANGED')).rejects.toThrow(/desconhecida/)
    await expect(setPolicy(neighbour, 'MODULAR_ENFORCED', 'MOD-03b/qa', 'PLAN_CHANGED')).rejects.toThrow(/Motivo/)
    await expect(setPolicy(neighbour, 'MODULAR_ENFORCED', '  ', 'POLICY_CHANGED')).rejects.toThrow(/Chave/)
    await expect(setPolicy(withoutSubscription, 'MODULAR_ENFORCED', 'MOD-03b/qa', 'POLICY_CHANGED')).rejects.toThrow(/sem assinatura/)
    expect(await prisma.subscriptionCommercialSnapshot.count({ where: { orgId: { in: [neighbour, withoutSubscription] }, reason: { startsWith: 'POLICY_' } } })).toBe(0)
  })

  it('corrida: troca de plano iniciada durante a troca de política herda a política nova', async () => {
    let releasePolicy!: () => void
    const policyHeld = new Promise<void>((resolve) => { releasePolicy = resolve })
    let policyLocked!: () => void
    const locked = new Promise<void>((resolve) => { policyLocked = resolve })
    const policyTx = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "commercial_append_policy_snapshot"(${racer}, 'MODULAR_ENFORCED', 'MOD-03b/corrida', 'POLICY_CHANGED')`
      policyLocked()
      await policyHeld // mantém a trava da assinatura até a troca de plano começar a esperar
    }, { timeout: 20000 })
    await locked
    // Prisma só executa ao consumir a promessa: `.then` dispara a troca de plano agora, em outra conexão.
    const planChange = other.subscription.update({ where: { orgId: racer }, data: { planId: plans.FREE } }).then((row) => row)
    await new Promise((resolve) => setTimeout(resolve, 300))
    releasePolicy()
    await policyTx
    await planChange
    expect(await latest(racer)).toMatchObject({ reason: 'PLAN_CHANGED', planName: 'FREE', entitlementPolicy: 'MODULAR_ENFORCED', migrationKey: 'MOD-03b/corrida' })
  })

  it('corrida inversa: troca de política iniciada durante a troca de plano grava o plano novo', async () => {
    let releasePlan!: () => void
    const planHeld = new Promise<void>((resolve) => { releasePlan = resolve })
    let planLocked!: () => void
    const locked = new Promise<void>((resolve) => { planLocked = resolve })
    const planTx = prisma.$transaction(async (tx) => {
      await tx.subscription.update({ where: { orgId: racer }, data: { planId: plans.BUSINESS } })
      planLocked()
      await planHeld
    }, { timeout: 20000 })
    await locked
    const policyChange = other.$queryRaw`SELECT "commercial_append_policy_snapshot"(${racer}, 'LEGACY_FULL_ACCESS', 'ROLLBACK/corrida', 'POLICY_ROLLBACK')`.then((rows) => rows)
    await new Promise((resolve) => setTimeout(resolve, 300))
    releasePlan()
    await planTx
    await policyChange
    expect(await latest(racer)).toMatchObject({ reason: 'POLICY_ROLLBACK', planName: 'BUSINESS', entitlementPolicy: 'LEGACY_FULL_ACCESS' })
  })
})
