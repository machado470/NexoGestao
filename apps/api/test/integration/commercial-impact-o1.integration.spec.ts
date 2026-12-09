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
    // Piloto modular no FREE pela função oficial (Lote G).
    await prisma.$queryRaw`SELECT "commercial_append_policy_snapshot"(${orgs.FREE}, 'MODULAR_ENFORCED', 'LOTE-I/o1-qa', 'POLICY_CHANGED')`
  }, 300000)

  afterAll(async () => {
    try {
      const ids = Object.values(orgs)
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
