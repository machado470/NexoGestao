import { PlanName, PrismaClient } from '@prisma/client'
import { execFileSync } from 'child_process'
import { randomUUID } from 'crypto'
import { existsSync } from 'fs'
import { join } from 'path'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote I — o relatório O1 de ponta a ponta, em PostgreSQL real: o mesmo script que o proprietário roda
 * na homologação (`scripts/commercial/entitlements-impact.mjs --usage --features --demo --validate`),
 * como processo separado, sobre organizações de todos os planos e das duas políticas.
 *
 * Prova: (1) a saída se valida (`validation.valid`); (2) a transação é de fato somente leitura (uma
 * escrita na mesma configuração é recusada pelo PostgreSQL com 25006); (3) nenhuma linha muda no
 * banco; (4) a cobertura por plano e as perdas da organização modular aparecem; (5) sem nomes.
 */
const ROOT = join(__dirname, '..', '..', '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'commercial', 'entitlements-impact.mjs')
const VALIDATOR = join(ROOT, 'scripts', 'commercial', 'validate-impact-report.mjs')
const DIST = join(ROOT, 'apps', 'api', 'dist', 'common', 'commercial', 'commercial-impact-report-validation.js')

describeRealIntegration('Relatório O1 em transação READ ONLY (Lote I) / PostgreSQL real', () => {
  jest.setTimeout(120000)
  const prisma = new PrismaClient()
  const qa = randomUUID().slice(0, 8)
  const orgs: Record<string, string> = {}
  const plans: Record<string, string> = {}
  const run = (script: string, args: string[], input?: string) =>
    execFileSync(process.execPath, [script, ...args], { cwd: ROOT, env: { ...process.env }, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

  const counts = async () => ({
    organizations: await prisma.organization.count(),
    subscriptions: await prisma.subscription.count(),
    snapshots: await prisma.subscriptionCommercialSnapshot.count(),
    overrides: await prisma.tenantFeatureOverride.count(),
  })

  beforeAll(async () => {
    // O CI roda as integrações antes do `pnpm build`: compila a API (sem apagar nada) quando o dist falta.
    if (!existsSync(DIST)) {
      execFileSync('pnpm', ['exec', 'nest', 'build'], { cwd: join(ROOT, 'apps', 'api'), stdio: 'inherit' })
    }
    if (!existsSync(DIST)) throw new Error('API não compilada: rode `pnpm --filter ./apps/api build` antes deste teste.')
    const prices: Record<string, number> = { FREE: 0, STARTER: 4990, PRO: 13990, BUSINESS: 29990 }
    for (const name of [PlanName.FREE, PlanName.STARTER, PlanName.PRO, PlanName.BUSINESS]) {
      plans[name] = (await prisma.plan.upsert({ where: { name }, update: {}, create: { name, displayName: name, priceCents: prices[name] } })).id
    }
    const now = new Date()
    const period = { currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 30 * 86_400_000) }
    for (const plan of ['FREE', 'STARTER', 'PRO', 'BUSINESS'] as const) {
      const id = randomUUID()
      orgs[plan] = id
      await prisma.organization.create({ data: { id, name: `Lote I ${qa} ${plan}`, slug: `lote-i-${id.slice(0, 8)}` } })
      await prisma.subscription.create({ data: { orgId: id, planId: plans[plan], status: 'ACTIVE', ...period } })
    }
    // Lote O: duas organizações PRO a mais para a medição da Governança avançada. Uma com ações de
    // usuário executadas; a outra só com execuções automáticas (GovernanceRun) e uma ação pedida e não
    // executada, que não podem contar como uso.
    for (const key of ['PRO_USER', 'PRO_AUTO'] as const) {
      const id = randomUUID()
      orgs[key] = id
      await prisma.organization.create({ data: { id, name: `Lote I ${qa} ${key}`, slug: `lote-o-${id.slice(0, 8)}` } })
      await prisma.subscription.create({ data: { orgId: id, planId: plans.PRO, status: 'ACTIVE', ...period } })
    }
    const action = (orgId: string, actionType: string, status: 'EXECUTED' | 'REQUESTED', i: number) => ({
      orgId, actionType, entityType: 'organization', entityId: orgId, logicalKey: `lote-o-${qa}-${actionType}-${i}`,
      status, requestedAt: now, requestedByUserId: `user-${qa}`, origin: 'dashboard',
      ...(status === 'EXECUTED' ? { executedAt: now, executedByUserId: `user-${qa}` } : {}),
    })
    await prisma.operationalActionExecution.createMany({ data: [
      action(orgs.PRO_USER, 'RUN_GOVERNANCE_CHECK', 'EXECUTED', 1),
      action(orgs.PRO_USER, 'RECALCULATE_RISK', 'EXECUTED', 2),
      action(orgs.PRO_USER, 'SEND_PAYMENT_REMINDER', 'EXECUTED', 3),
      action(orgs.PRO_AUTO, 'RUN_GOVERNANCE_CHECK', 'REQUESTED', 4),
    ] })
    await prisma.governanceRun.create({ data: { orgId: orgs.PRO_AUTO, startedAt: now, finishedAt: now, bucket: `lote-o-${qa}` } })
    // Piloto modular no FREE pela função oficial (Lote G).
    await prisma.$queryRaw`SELECT "commercial_append_policy_snapshot"(${orgs.FREE}, 'MODULAR_ENFORCED', 'LOTE-I/o1-qa', 'POLICY_CHANGED')`
  }, 300000)

  afterAll(async () => {
    try {
      const ids = Object.values(orgs)
      await prisma.operationalActionExecution.deleteMany({ where: { orgId: { in: ids } } })
      await prisma.governanceRun.deleteMany({ where: { orgId: { in: ids } } })
      await prisma.subscription.deleteMany({ where: { orgId: { in: ids } } })
      await prisma.organization.deleteMany({ where: { id: { in: ids } } })
    } finally {
      await prisma.$disconnect()
    }
  })

  it('a configuração da transação do script recusa escritas (25006)', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
        await tx.organization.create({ data: { id: randomUUID(), name: 'nunca', slug: `nunca-${qa}` } })
      }),
    ).rejects.toThrow(/read-only transaction|25006/)
  })

  it('roda com todas as flags, valida a própria saída e não muda o banco', async () => {
    const before = await counts()
    const output = run(SCRIPT, ['--usage', '--features', '--demo', '--tenants', '--validate'])
    const report = JSON.parse(output)
    expect(await counts()).toEqual(before)

    expect(report).toMatchObject({ readOnly: true, enforcement: { active: false } })
    expect(report.validation.errors).toEqual([])
    expect(report.validation.valid).toBe(true)
    expect(report.validation.coverage.sections).toEqual({ usage: true, features: true, demo: true, tenants: true })
    for (const plan of ['FREE', 'STARTER', 'PRO', 'BUSINESS']) expect(report.byPlan[plan].tenants).toBeGreaterThanOrEqual(1)

    const mine = new Map((report.tenants as Array<{ orgId: string; policy: string; projectedLosses: string[] }>).map((t) => [t.orgId, t]))
    expect(mine.get(orgs.FREE)).toMatchObject({ policy: 'MODULAR_ENFORCED' })
    expect(mine.get(orgs.FREE)!.projectedLosses).toEqual(expect.arrayContaining(['financeiro', 'whatsapp']))
    expect(mine.get(orgs.BUSINESS)).toMatchObject({ policy: 'LEGACY_FULL_ACCESS' })
    expect(output).not.toContain(`Lote I ${qa}`)
  })

  it('Lote O: governança conta só ações de usuário executadas; execução automática nunca é uso', () => {
    const report = JSON.parse(run(SCRIPT, ['--usage', '--tenants', '--validate']))
    expect(report.validation.valid).toBe(true)
    const mine = new Map((report.tenants as Array<Record<string, any>>).map((t) => [t.orgId, t]))
    const user = mine.get(orgs.PRO_USER)!
    const auto = mine.get(orgs.PRO_AUTO)!
    expect(user.projectedLosses).toEqual(['governanca_avancada'])
    expect(user.usage.governanca_avancada).toBe(2)
    expect(user.lossesInUse).toEqual(['governanca_avancada'])
    expect(user.lossesUnmeasured).toEqual([])
    // GovernanceRun e ação apenas pedida: zero, e a perda fica sem medida (nunca "sem uso").
    expect(auto.usage.governanca_avancada).toBe(0)
    expect(auto.lastUsedAt.governanca_avancada).toBeNull()
    expect(auto.lossesInUse).toEqual([])
    expect(auto.lossesInDormantUse).toEqual([])
    expect(auto.lossesUnmeasured).toEqual(['governanca_avancada'])
    expect(report.usage.tenantsLosingUnmeasuredModules).toBeGreaterThanOrEqual(1)
    expect(report.validation.warnings.join(' ')).toMatch(/sem medida de uso/)
  })

  it('o validador avulso confere um relatório salvo e recusa um adulterado', () => {
    const report = JSON.parse(run(SCRIPT, ['--usage', '--features']))
    expect(JSON.parse(run(VALIDATOR, [], JSON.stringify(report))).valid).toBe(true)
    let code = 0
    try {
      run(VALIDATOR, [], JSON.stringify({ ...report, readOnly: false }))
    } catch (error) {
      code = (error as { status?: number }).status ?? -1
    }
    expect(code).toBe(3)
  })
})
