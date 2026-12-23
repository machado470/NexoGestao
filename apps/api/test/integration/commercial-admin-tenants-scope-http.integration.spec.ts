import { INestApplication, ValidationPipe } from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'
import { ConfigModule } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import { PlanName } from '@prisma/client'
import { randomUUID } from 'crypto'
import { ClsModule } from 'nestjs-cls'
import request from 'supertest'
import { AuthModule } from '../../src/auth/auth.module'
import { AuthService } from '../../src/auth/auth.service'
import { PLATFORM_ADMIN_USER_IDS_ENV } from '../../src/auth/guards/platform-admin.guard'
import { OrgContextInterceptor } from '../../src/auth/org-context.interceptor'
import { CommercialModule } from '../../src/commercial/commercial.module'
import { CommercialPolicyService } from '../../src/common/commercial/commercial-policy.service'
import { TENANT_ACCESS_INTERCEPTOR_PROVIDER } from '../../src/common/guards/tenant-access.guard'
import { TenantOperationsService } from '../../src/common/tenant-ops/tenant-ops.service'
import { CoreModule } from '../../src/core/core.module'
import { PrismaModule } from '../../src/prisma/prisma.module'
import { PrismaService } from '../../src/prisma/prisma.service'
import { describeRealIntegration } from './infra-guards'

/**
 * `GET /admin/commercial/tenants` por HTTP real (PostgreSQL, PrismaService, OrgContextInterceptor).
 *
 * Antes da correção, o escopo do tenant prendia cada consulta à organização do operador: toda
 * organização aparecia com o plano e o consumo do operador, e, se o operador não tivesse
 * assinatura, `ensureDefaultSubscription` criava uma.
 */
describeRealIntegration('Visão comercial da plataforma: isolamento multi-tenant e somente leitura (HTTP real)', () => {
  jest.setTimeout(120000)
  let app: INestApplication
  let prisma: PrismaService
  let auth: AuthService
  const savedAllowlist = process.env[PLATFORM_ADMIN_USER_IDS_ENV]
  const qa = randomUUID().slice(0, 8)
  const orgA = randomUUID() // operador, SEM assinatura (caso em que o código anterior gravava)
  const orgB = randomUUID() // PRO, override de capacidade e consumo no mês
  const orgC = randomUUID() // STARTER suspensa
  const orgs: string[] = [orgA, orgB, orgC]
  const operator = randomUUID()
  const adminB = randomUUID()
  const staffB = randomUUID()
  const tokens: Record<string, string> = {}

  const createUser = async (id: string, orgId: string, role: 'ADMIN' | 'STAFF') => {
    await prisma.user.create({
      data: {
        id, orgId, email: `${id}@test.invalid`, role, active: true,
        person: { create: { orgId, name: `QA ${role}`, role, active: true } },
      },
    })
    const user = await prisma.user.findUniqueOrThrow({ where: { id }, include: { person: true } })
    tokens[id] = (await auth.createSessionPayload(user)).token
  }
  const get = (path: string, userId?: string) => {
    const req = request(app.getHttpServer()).get(path)
    return userId ? req.auth(tokens[userId], { type: 'bearer' }) : req
  }
  const writes = () => Promise.all([
    prisma.subscription.count(),
    prisma.subscriptionCommercialSnapshot.count(),
    prisma.tenantFeatureOverride.count(),
    prisma.timelineEvent.count({ where: { orgId: { in: orgs } } }),
    prisma.auditEvent.count({ where: { orgId: { in: orgs } } }),
  ])

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ClsModule.forRoot({ global: true, middleware: { mount: true } }),
        PrismaModule, AuthModule, CoreModule, CommercialModule,
      ],
      providers: [
        { provide: APP_INTERCEPTOR, useClass: OrgContextInterceptor },
        TENANT_ACCESS_INTERCEPTOR_PROVIDER,
      ],
    }).compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
    await app.init()
    prisma = app.get(PrismaService)
    auth = app.get(AuthService)

    await prisma.plan.upsert({ where: { name: PlanName.FREE }, update: {}, create: { name: PlanName.FREE, displayName: 'Free', priceCents: 0 } })
    const starter = await prisma.plan.upsert({ where: { name: PlanName.STARTER }, update: {}, create: { name: PlanName.STARTER, displayName: 'Starter', priceCents: 9900 } })
    const pro = await prisma.plan.upsert({ where: { name: PlanName.PRO }, update: {}, create: { name: PlanName.PRO, displayName: 'Pro', priceCents: 19900 } })
    for (const [id, name] of [[orgA, 'A'], [orgB, 'B'], [orgC, 'C']]) {
      await prisma.organization.create({ data: { id, name: `Visão QA ${name}`, slug: `visao-${name.toLowerCase()}-${qa}` } })
    }
    const now = new Date()
    const periodEnd = new Date(now.getTime() + 30 * 86_400_000)
    await prisma.subscription.create({ data: { orgId: orgB, planId: pro.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: periodEnd } })
    await prisma.subscription.create({ data: { orgId: orgC, planId: starter.id, status: 'SUSPENDED', currentPeriodStart: now, currentPeriodEnd: periodEnd } })
    await prisma.tenantFeatureOverride.create({ data: { orgId: orgB, featureKey: 'advanced_automation', enabled: true, reason: 'QA visão B' } })
    // Consumo do mês só em B: 2 execuções iniciadas (+1 de outro tipo, que não conta).
    const started = { orgId: orgB, action: 'EXECUTION_EVENT', metadata: { eventType: 'EXECUTION_STARTED' } }
    await prisma.timelineEvent.createMany({ data: [started, started, { orgId: orgB, action: 'EXECUTION_EVENT', metadata: { eventType: 'EXECUTION_FINISHED' } }] })
    await createUser(operator, orgA, 'ADMIN')
    await createUser(adminB, orgB, 'ADMIN')
    await createUser(staffB, orgB, 'STAFF')
  })

  beforeEach(() => {
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = operator
  })

  afterAll(async () => {
    if (savedAllowlist === undefined) delete process.env[PLATFORM_ADMIN_USER_IDS_ENV]
    else process.env[PLATFORM_ADMIN_USER_IDS_ENV] = savedAllowlist
    try {
      const where = { orgId: { in: orgs } }
      await prisma?.timelineEvent.deleteMany({ where })
      await prisma?.tenantFeatureOverride.deleteMany({ where })
      await prisma?.subscription.deleteMany({ where })
      await prisma?.person.deleteMany({ where })
      await prisma?.user.deleteMany({ where })
      await prisma?.organization.deleteMany({ where: { id: { in: orgs } } })
    } finally {
      await app?.close()
    }
  })

  type OverviewTenant = {
    tenant: { id: string }
    subscription: { status: string; planCode: string }
    features: Record<string, boolean>
    usage: Record<string, number>
    commerciallyBlocked: boolean
  }

  it('cada organização com a própria assinatura, plano, capacidades e consumo — não os do operador', async () => {
    const res = await get('/admin/commercial/tenants', operator).expect(200)
    const byOrg: Record<string, OverviewTenant> = Object.fromEntries((res.body.data.tenants as OverviewTenant[]).map((t) => [t.tenant.id, t]))
    expect(byOrg[orgA].subscription).toMatchObject({ status: 'ACTIVE', planCode: 'FREE' })
    expect(byOrg[orgB].subscription).toMatchObject({ status: 'ACTIVE', planCode: 'PRO' })
    expect(byOrg[orgC].subscription).toMatchObject({ status: 'SUSPENDED', planCode: 'STARTER' })
    expect(byOrg[orgC].commerciallyBlocked).toBe(true)
    expect(byOrg[orgB].commerciallyBlocked).toBe(false)
    expect(byOrg[orgB].features.advanced_automation).toBe(true) // override de B
    expect(byOrg[orgB].usage.automation_executions).toBe(2)
    expect(byOrg[orgA].usage.automation_executions).toBe(0)
    expect(byOrg[orgC].usage.automation_executions).toBe(0)
    expect(res.body.data.tenantCount).toBe(await prisma.organization.count())
  })

  it('consumo em lote igual ao medidor individual (readUsage), organização por organização', async () => {
    const res = await get('/admin/commercial/tenants', operator).expect(200)
    // Fora de HTTP não há escopo: a mesma regra de consumo do medidor, por organização.
    const direct = new CommercialPolicyService(prisma, new TenantOperationsService()) as unknown as {
      readUsage(db: unknown, orgId: string, meter: string): Promise<number>
    }
    for (const tenant of (res.body.data.tenants as OverviewTenant[]).filter((t) => orgs.includes(t.tenant.id))) {
      for (const meter of ['automation_executions', 'message_sends', 'finance_critical_actions', 'configurable_automations']) {
        expect([tenant.tenant.id, meter, tenant.usage[meter]]).toEqual([tenant.tenant.id, meter, await direct.readUsage(prisma, tenant.tenant.id, meter)])
      }
    }
  })

  it('somente leitura: nenhuma assinatura criada (nem para o operador sem assinatura), nada gravado', async () => {
    const before = await writes()
    await get('/admin/commercial/tenants', operator).expect(200)
    await get('/admin/commercial/tenants', operator).expect(200)
    expect(await writes()).toEqual(before)
    expect(await prisma.subscription.count({ where: { orgId: orgA } })).toBe(0)
  })

  it('autorização: ADMIN de organização, STAFF, anônimo e allowlist vazia são recusados, sem gravar', async () => {
    const before = await writes()
    await get('/admin/commercial/tenants', adminB).expect(403)
    await get('/admin/commercial/tenants', staffB).expect(403)
    await get('/admin/commercial/tenants').expect(401)
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = ''
    await get('/admin/commercial/tenants', operator).expect(403)
    expect(await writes()).toEqual(before)
  })

  it('isolamento nas demais operações: o contexto do tenant segue preso à própria organização', async () => {
    await get('/admin/commercial/tenants', operator).expect(200)
    const own = await get('/commercial/context', adminB).expect(200)
    expect(JSON.stringify(own.body)).toContain('PRO')
    await get(`/commercial/context?orgId=${orgA}`, adminB).expect(403)
    // A marca da plataforma não vaza: na rota do tenant, o operador continua só em A.
    const operatorOwn = await get('/commercial/entitlements', operator).expect(200)
    expect(operatorOwn.body.data.plan.code).toBe('FREE')
    expect(await prisma.subscription.count({ where: { orgId: orgA } })).toBe(0)
  })
})
