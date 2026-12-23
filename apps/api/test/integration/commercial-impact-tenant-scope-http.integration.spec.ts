import { Controller, Get, INestApplication, Inject, Query, UseGuards, ValidationPipe } from '@nestjs/common'
import { APP_INTERCEPTOR, ModuleRef } from '@nestjs/core'
import { ConfigModule } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import { PlanName } from '@prisma/client'
import { randomUUID } from 'crypto'
import { ClsModule } from 'nestjs-cls'
import request from 'supertest'
import { AuthModule } from '../../src/auth/auth.module'
import { AuthService } from '../../src/auth/auth.service'
import { Roles } from '../../src/auth/decorators/roles.decorator'
import { PLATFORM_ADMIN_USER_IDS_ENV, PlatformAdminGuard } from '../../src/auth/guards/platform-admin.guard'
import { PlatformCrossTenantRead } from '../../src/auth/guards/platform-cross-tenant-read.interceptor'
import { RolesGuard } from '../../src/auth/guards/roles.guard'
import { JwtAuthGuard } from '../../src/auth/jwt-auth.guard'
import { OrgContextInterceptor } from '../../src/auth/org-context.interceptor'
import { CommercialModule } from '../../src/commercial/commercial.module'
import { CommercialEntitlementsService } from '../../src/common/commercial/commercial-entitlements.service'
import { CommercialPolicyService } from '../../src/common/commercial/commercial-policy.service'
import { TENANT_ACCESS_INTERCEPTOR_PROVIDER } from '../../src/common/guards/tenant-access.guard'
import { CoreModule } from '../../src/core/core.module'
import { PrismaModule } from '../../src/prisma/prisma.module'
import { PrismaService } from '../../src/prisma/prisma.service'
import { describeRealIntegration } from './infra-guards'

/**
 * Rotas de prova: mesmo guarda da plataforma, com e sem o contexto autorizado de leitura
 * entre organizações. Mostram o defeito apontado na #1316 e que a escrita segue presa ao tenant.
 */
@Controller('scope-probe')
@UseGuards(JwtAuthGuard, RolesGuard, PlatformAdminGuard)
class ScopeProbeController {
  constructor(
    @Inject(CommercialPolicyService) private readonly policy: CommercialPolicyService,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  private entitlements() {
    return this.moduleRef.get(CommercialEntitlementsService, { strict: false })
  }

  /** Lote SEM o contexto da plataforma: o Prisma prende as consultas à organização da sessão. */
  @Get('scoped-batch')
  @Roles('ADMIN')
  async scopedBatch(@Query('ids') ids: string) {
    const contexts = await this.policy.getContextsReadOnly(ids.split(','))
    return Object.fromEntries([...contexts].map(([orgId, context]) => [orgId, context.planName]))
  }

  @Get('scoped-impact')
  @Roles('ADMIN')
  async scopedImpact() {
    return this.entitlements().projectionImpactSummary()
  }

  @Get('cross-batch')
  @Roles('ADMIN')
  @PlatformCrossTenantRead()
  async crossBatch(@Query('ids') ids: string) {
    const contexts = await this.policy.getContextsReadOnly(ids.split(','))
    return Object.fromEntries([...contexts].map(([orgId, context]) => [orgId, context.planName]))
  }

  /** Com leitura liberada, uma escrita em outra organização continua presa à da sessão. */
  @Get('cross-write')
  @Roles('ADMIN')
  @PlatformCrossTenantRead()
  async crossWrite(@Query('target') orgId: string) {
    const result = await this.prisma.tenantFeatureOverride.updateMany({ where: { orgId }, data: { reason: 'escrita indevida' } })
    return { updated: result.count }
  }
}

/** Decorador sem o guarda da plataforma: o interceptor confere a allowlist e falha fechado. */
@Controller('scope-probe-unguarded')
@UseGuards(JwtAuthGuard)
class UnguardedProbeController {
  constructor(@Inject(ModuleRef) private readonly moduleRef: ModuleRef) {}

  @Get('impact')
  @PlatformCrossTenantRead()
  async impact() {
    return this.moduleRef.get(CommercialEntitlementsService, { strict: false }).projectionImpactSummary()
  }
}

describeRealIntegration('Relatório de impacto: isolamento multi-tenant por HTTP real (P2 da #1316)', () => {
  jest.setTimeout(120000)
  let app: INestApplication
  let prisma: PrismaService
  let auth: AuthService
  const savedAllowlist = process.env[PLATFORM_ADMIN_USER_IDS_ENV]
  const qa = randomUUID().slice(0, 8)
  const orgA = randomUUID() // organização do operador da plataforma (STARTER)
  const orgB = randomUUID() // outra organização (PRO, override e snapshot próprios)
  const orgC = randomUUID() // sem assinatura (FREE em memória)
  const operator = randomUUID()
  const adminA = randomUUID()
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
  const counts = () => Promise.all([
    prisma.subscription.count(),
    prisma.subscriptionCommercialSnapshot.count(),
    prisma.tenantFeatureOverride.count(),
  ])

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        ClsModule.forRoot({ global: true, middleware: { mount: true } }),
        PrismaModule, AuthModule, CoreModule, CommercialModule,
      ],
      controllers: [ScopeProbeController, UnguardedProbeController],
      providers: [
        RolesGuard,
        // Mesma ordem do AppModule: OrgContextInterceptor (CLS) e isolamento por parâmetro.
        { provide: APP_INTERCEPTOR, useClass: OrgContextInterceptor },
        TENANT_ACCESS_INTERCEPTOR_PROVIDER,
      ],
    }).compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }))
    await app.init()
    prisma = app.get(PrismaService)
    auth = app.get(AuthService)

    // Fora de requisição HTTP não há escopo: o preparo enxerga todas as organizações.
    await prisma.plan.upsert({ where: { name: PlanName.FREE }, update: {}, create: { name: PlanName.FREE, displayName: 'Free', priceCents: 0 } })
    const starter = await prisma.plan.upsert({ where: { name: PlanName.STARTER }, update: {}, create: { name: PlanName.STARTER, displayName: 'Starter', priceCents: 9900 } })
    const pro = await prisma.plan.upsert({ where: { name: PlanName.PRO }, update: {}, create: { name: PlanName.PRO, displayName: 'Pro', priceCents: 19900 } })
    for (const [id, name] of [[orgA, 'A'], [orgB, 'B'], [orgC, 'C']]) {
      await prisma.organization.create({ data: { id, name: `Escopo QA ${name}`, slug: `escopo-${name.toLowerCase()}-${qa}` } })
    }
    const now = new Date()
    const periodEnd = new Date(now.getTime() + 30 * 86_400_000)
    await prisma.subscription.create({ data: { orgId: orgA, planId: starter.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: periodEnd } })
    await prisma.subscription.create({ data: { orgId: orgB, planId: pro.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: periodEnd } })
    await prisma.tenantFeatureOverride.create({ data: { orgId: orgA, featureKey: 'module:whatsapp', enabled: false, reason: 'QA escopo A' } })
    await prisma.tenantFeatureOverride.create({ data: { orgId: orgB, featureKey: 'module:governanca_avancada', enabled: true, reason: 'QA escopo B' } })
    await createUser(operator, orgA, 'ADMIN')
    await createUser(adminA, orgA, 'ADMIN')
    await createUser(staffB, orgB, 'STAFF')
  })

  beforeEach(() => {
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = operator
  })

  afterAll(async () => {
    if (savedAllowlist === undefined) delete process.env[PLATFORM_ADMIN_USER_IDS_ENV]
    else process.env[PLATFORM_ADMIN_USER_IDS_ENV] = savedAllowlist
    const orgs = [orgA, orgB, orgC]
    try {
      await prisma?.tenantFeatureOverride.deleteMany({ where: { orgId: { in: orgs } } })
      await prisma?.subscription.deleteMany({ where: { orgId: { in: orgs } } })
      await prisma?.person.deleteMany({ where: { orgId: { in: orgs } } })
      await prisma?.user.deleteMany({ where: { orgId: { in: orgs } } })
      await prisma?.organization.deleteMany({ where: { id: { in: orgs } } })
    } finally {
      await app?.close()
    }
  })

  it('o defeito: sem o contexto da plataforma, o lote preso ao tenant trata B como FREE', async () => {
    const scoped = await get(`/scope-probe/scoped-batch?ids=${orgA},${orgB}`, operator).expect(200)
    expect(scoped.body).toEqual({ [orgA]: 'STARTER', [orgB]: 'FREE' })
    const cross = await get(`/scope-probe/cross-batch?ids=${orgA},${orgB}`, operator).expect(200)
    expect(cross.body).toEqual({ [orgA]: 'STARTER', [orgB]: 'PRO' })
  })

  it('falha fechada: o relatório numa requisição sem o contexto da plataforma é recusado', async () => {
    await get('/scope-probe/scoped-impact', operator).expect(403)
  })

  it('relatório paginado: plano, override e política do snapshot de cada organização', async () => {
    const before = await counts()
    const tenants: Array<{ orgId: string; plan: string; policy: string; projectedLosses: string[] }> = []
    let cursor: string | undefined
    do {
      const res = await get(`/admin/commercial/entitlements/impact?limit=2${cursor ? `&cursor=${cursor}` : ''}`, operator).expect(200)
      tenants.push(...res.body.data.tenants)
      cursor = res.body.data.page.nextCursor ?? undefined
    } while (cursor)
    const byOrg = Object.fromEntries(tenants.map((tenant) => [tenant.orgId, tenant]))
    expect(byOrg[orgA]).toMatchObject({ plan: 'STARTER', policy: 'LEGACY_FULL_ACCESS' })
    expect(byOrg[orgB]).toMatchObject({ plan: 'PRO', policy: 'LEGACY_FULL_ACCESS' })
    expect(byOrg[orgC]).toMatchObject({ plan: 'FREE', policy: 'LEGACY_FULL_ACCESS' })
    // Override de B (governança concedida) entra na projeção de B; não vaza para C.
    expect(byOrg[orgB].projectedLosses).not.toContain('governanca_avancada')
    expect(byOrg[orgC].projectedLosses).toContain('governanca_avancada')
    expect(new Set(tenants.map((tenant) => tenant.orgId)).size).toBe(tenants.length)
    expect(tenants.length).toBe(await prisma.organization.count())
    // Somente leitura: nada criado, nem assinatura para C.
    expect(await counts()).toEqual(before)
    expect(await prisma.subscription.count({ where: { orgId: orgC } })).toBe(0)
  })

  it('resumo bate com o banco: planos de todas as organizações, não os do operador', async () => {
    const res = await get('/admin/commercial/entitlements/impact/summary', operator).expect(200)
    const summary = res.body.data
    const [organizations, subscriptions] = await Promise.all([
      prisma.organization.count(),
      prisma.subscription.findMany({ select: { plan: { select: { name: true } } } }),
    ])
    const expected: Record<string, number> = { FREE: organizations - subscriptions.length }
    for (const subscription of subscriptions) expected[subscription.plan.name] = (expected[subscription.plan.name] ?? 0) + 1
    const actual = Object.fromEntries(Object.entries(summary.byPlan as Record<string, { tenants: number }>).map(([plan, value]) => [plan, value.tenants]))
    expect(actual).toEqual(Object.fromEntries(Object.entries(expected).filter(([, count]) => count > 0)))
    expect(summary.tenantCount).toBe(organizations)
  })

  it('detalhe de outra organização: assinatura, plano, override e snapshot de B', async () => {
    const res = await get(`/admin/commercial/tenants/${orgB}/entitlements`, operator).expect(200)
    const data = res.body.data
    const snapshot = await prisma.subscriptionCommercialSnapshot.findFirst({ where: { orgId: orgB }, orderBy: { capturedAt: 'desc' } })
    expect(snapshot).not.toBeNull()
    expect(data.plan.code).toBe('PRO')
    expect(data.policy).toMatchObject({ key: snapshot!.entitlementPolicy, migrationKey: snapshot!.migrationKey, source: 'snapshot' })
    const modules = Object.fromEntries((data.modules as Array<{ id: string; override: boolean | null }>).map((module) => [module.id, module]))
    expect(modules.governanca_avancada.override).toBe(true)
    expect(modules.whatsapp.override).toBeNull() // override de A não aparece em B
  })

  it('a leitura liberada não libera escrita: a escrita segue presa à organização da sessão', async () => {
    const res = await get(`/scope-probe/cross-write?target=${orgB}`, operator).expect(200)
    // O middleware troca o `orgId` pedido (B) pelo da sessão (A): só a linha de A é atingida.
    expect(res.body).toEqual({ updated: 1 })
    expect((await prisma.tenantFeatureOverride.findFirstOrThrow({ where: { orgId: orgB } })).reason).toBe('QA escopo B')
    expect((await prisma.tenantFeatureOverride.findFirstOrThrow({ where: { orgId: orgA } })).reason).toBe('escrita indevida')
  })

  it('isolamento nas demais operações: o tenant vê só a própria organização', async () => {
    const own = await get('/commercial/entitlements', staffB).expect(200)
    expect(own.body.data.plan.code).toBe('PRO')
    await get(`/commercial/entitlements?orgId=${orgA}`, staffB).expect(403)
    // O operador, fora das rotas da plataforma, continua um tenant comum de A.
    const operatorOwn = await get('/commercial/entitlements', operator).expect(200)
    expect(operatorOwn.body.data.plan.code).toBe('STARTER')
    // A marca da requisição anterior não vaza: o lote sem decorador segue preso ao tenant.
    await get('/admin/commercial/entitlements/impact/summary', operator).expect(200)
    const scoped = await get(`/scope-probe/scoped-batch?ids=${orgB}`, operator).expect(200)
    expect(scoped.body).toEqual({ [orgB]: 'FREE' })
  })

  it('só a plataforma: ADMIN de organização, STAFF, anônimo e allowlist vazia são recusados', async () => {
    for (const path of ['/admin/commercial/entitlements/impact', '/admin/commercial/entitlements/impact/summary', `/admin/commercial/tenants/${orgB}/entitlements`]) {
      await get(path, adminA).expect(403)
      await get(path, staffB).expect(403)
      await get(path).expect(401)
    }
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = ''
    await get('/admin/commercial/entitlements/impact/summary', operator).expect(403)
  })

  it('o decorador sem o guarda confere a allowlist e falha fechado', async () => {
    await get('/scope-probe-unguarded/impact', adminA).expect(403)
    await get('/scope-probe-unguarded/impact', operator).expect(200)
  })
})
