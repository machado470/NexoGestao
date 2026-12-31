import { INestApplication, MiddlewareConsumer, Module, NestModule, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { PassportModule } from '@nestjs/passport'
import { Test } from '@nestjs/testing'
import { randomBytes } from 'crypto'
import request from 'supertest'
import { JwtStrategy } from '../auth/jwt.strategy'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { PrismaService } from '../prisma/prisma.service'
import { INTERNAL_AUTH_HEADER, bodyDigest, canonicalString, computeSignature } from '../common/internal-auth/internal-auth.protocol'
import { InternalAuthMiddleware } from '../common/internal-auth/internal-auth.middleware'
import { InternalAuthService } from '../common/internal-auth/internal-auth.service'
import { ApiResponseInterceptor } from '../common/http/api-response.interceptor'
import { ApiExceptionFilter } from '../common/http/api-exception.filter'
import { TENANT_ACCESS_INTERCEPTOR_PROVIDER } from '../common/guards/tenant-access.guard'
import { DashboardController } from '../dashboard/dashboard.controller'
import { DashboardService } from '../dashboard/dashboard.service'
import { FinanceController } from '../finance/finance.controller'
import { FinanceService } from '../finance/finance.service'
import { PaymentRefundsService } from '../finance/payment-refunds.service'
import { ManualPaymentsService } from '../finance/manual-payments.service'
import { TenantOperationsService } from '../common/tenant-ops/tenant-ops.service'
import { CommercialPolicyService } from '../common/commercial/commercial-policy.service'
import { OperationalStateService } from '../people/operational-state.service'
import { TimelineService } from '../timeline/timeline.service'
import { AppointmentsController } from '../appointments/appointments.controller'
import { AppointmentsService } from '../appointments/appointments.service'
import { QuotasService } from '../quotas/quotas.service'
import { RestockController, RestockService } from '../commerce/restock'
import { OrganizationSettingsController } from '../organization-settings/organization-settings.controller'
import { OrganizationSettingsService } from '../organization-settings/organization-settings.service'
import { LumaInternalCallGuard } from './luma-internal-call.guard'
import { LumaUsageController } from './luma-usage.controller'
import { LumaUsageStore, readLumaUsageConfig } from './luma-usage.store'

/**
 * P2.6-R1 — equivalência por capacidade: cada leitura do lote devolve o MESMO status e o MESMO corpo
 * que a rota HTTP original, para cada papel, com sessão revogada, outra organização e rota fora da
 * lista. Pilha real do Nest (guards, interceptadores, filtro e pipes globais iguais aos do main.ts);
 * só os serviços de dados são falsos.
 */
const SECRET = 'luma-p26-batch-secret'
const jwt = new JwtService({ secret: SECRET })
const KEY = randomBytes(32)

class FakeRedis {
  status = 'ready'
  private keys = new Set<string>()
  on() { return this }
  async connect() {}
  async quit() { return 'OK' }
  disconnect() {}
  async set(k: string) { if (this.keys.has(k)) return null; this.keys.add(k); return 'OK' }
}

const internalAuth = new InternalAuthService({ mode: 'observe', keys: new Map([['k1', KEY]]), keyPrefix: 'test:' }, new FakeRedis() as any, Date.now, () => undefined)
const person = (id: string) => ({ id, active: true })
const USERS: Record<string, any> = {
  admin: { id: 'admin', orgId: 'org-a', role: 'ADMIN', active: true, sessionVersion: 0, person: person('p-admin') },
  manager: { id: 'manager', orgId: 'org-a', role: 'MANAGER', active: true, sessionVersion: 0, person: person('p-manager') },
  staff: { id: 'staff', orgId: 'org-a', role: 'STAFF', active: true, sessionVersion: 0, person: person('p-staff') },
  viewer: { id: 'viewer', orgId: 'org-a', role: 'VIEWER', active: true, sessionVersion: 0, person: person('p-viewer') },
  revoked: { id: 'revoked', orgId: 'org-a', role: 'ADMIN', active: true, sessionVersion: 1, person: person('p-revoked') },
}
const prisma = {
  user: {
    findUnique: async ({ where }: any) => USERS[where.id] ?? null,
    findFirst: async ({ where }: any) => (USERS[where.id]?.orgId === where.orgId && USERS[where.id]?.active ? { id: where.id } : null),
  },
}

@Module({
  imports: [PassportModule],
  controllers: [LumaUsageController, DashboardController, FinanceController, AppointmentsController, RestockController, OrganizationSettingsController],
  providers: [
    JwtStrategy,
    ActiveUserGuard,
    LumaInternalCallGuard,
    TENANT_ACCESS_INTERCEPTOR_PROVIDER,
    { provide: InternalAuthService, useValue: internalAuth },
    InternalAuthMiddleware,
    { provide: LumaUsageStore, useValue: new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test' })) },
    { provide: ConfigService, useValue: { get: (key: string) => ({ JWT_SECRET: SECRET, NODE_ENV: 'test' } as Record<string, string>)[key] } },
    { provide: PrismaService, useValue: prisma },
    { provide: DashboardService, useValue: {
      getMetrics: async (org: string) => ({ org, totalCustomers: 3, openServiceOrders: 2, revenueThisMonth: 1000, receivablesOpen: 500 }),
      operationalCounts: async (org: string) => ({ org, totalCustomers: 3, openServiceOrders: 2 }),
    } },
    { provide: FinanceService, useValue: { openBalances: async (org: string) => ({ org, currency: 'BRL', pending: 5 }) } },
    { provide: ManualPaymentsService, useValue: {} },
    { provide: PaymentRefundsService, useValue: {} },
    { provide: TenantOperationsService, useValue: {} },
    { provide: CommercialPolicyService, useValue: {} },
    { provide: OperationalStateService, useValue: { getStatus: async () => ({ state: 'ACTIVE' }) } },
    { provide: TimelineService, useValue: {} },
    { provide: AppointmentsService, useValue: {
      countsByStatus: async (org: string, from: string, to: string) => ({ org, from, to, total: 2, confirmed: 1, scheduled: 1 }),
      list: async (org: string, query: any) => ({ data: [], meta: { page: Number(query.page ?? 1), limit: Number(query.limit ?? 10), total: 0, pages: 0 }, org }),
    } },
    { provide: QuotasService, useValue: {} },
    { provide: RestockService, useValue: { suggestions: async (org: string, windowDays: number, reviewDays: number) => ({ org, windowDays, reviewDays, items: [] }) } },
    { provide: OrganizationSettingsService, useValue: { getDisplayPreferences: async (org: string) => ({ timezone: 'America/Sao_Paulo', currency: 'BRL', org }) } },
  ],
})
class BatchHttpModule implements NestModule {
  configure(consumer: MiddlewareConsumer) { consumer.apply(InternalAuthMiddleware).forRoutes('*') }
}

function sign(method: string, target: string, body = '') {
  const ts = Math.floor(Date.now() / 1000)
  const nonce = randomBytes(16).toString('base64url')
  const canonical = canonicalString({ kid: 'k1', ts, nonce, method, target, bodySha256: bodyDigest(body) })!
  return `v1.k1.${ts}.${nonce}.${computeSignature(KEY, canonical)}`
}

/** Campos que dependem da requisição (id de rastreio), não da decisão. */
const stable = (body: any) => (body && typeof body === 'object' ? { ...body, requestId: undefined } : body)

describe('P2.6-R1 — lote de leituras da Luma equivalente às rotas HTTP', () => {
  let app: INestApplication
  const previousSecret = process.env.JWT_SECRET
  const http = () => request(app.getHttpServer())
  const token = (id: string, patch: Record<string, unknown> = {}) => {
    const u = USERS[id]
    return jwt.sign({ sub: u.id, orgId: u.orgId, role: u.role, personId: u.person.id, sessionVersion: 0, ...patch })
  }
  const batch = (bearer: string, paths: string[]) => {
    const body = JSON.stringify({ paths })
    return http().post('/v1/luma/usage/native/batch').auth(bearer, { type: 'bearer' }).set('content-type', 'application/json')
      .set(INTERNAL_AUTH_HEADER, sign('POST', '/v1/luma/usage/native/batch', body)).send(body)
  }
  const itemsOf = (res: request.Response) => (res.body?.data?.results ?? res.body?.results) as Array<{ status: number; body: unknown }>

  async function expectEquivalent(bearer: string, path: string) {
    const direct = await http().get(`/v1${path}`).auth(bearer, { type: 'bearer' })
    const res = await batch(bearer, [path])
    expect(res.status).toBe(200)
    const [item] = itemsOf(res)
    expect(item.status).toBe(direct.status)
    expect(stable(item.body)).toEqual(stable(direct.body))
    return direct.status
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET
    const module = await Test.createTestingModule({ imports: [BatchHttpModule] }).compile()
    app = module.createNestApplication({ rawBody: true })
    app.useGlobalInterceptors(new ApiResponseInterceptor())
    app.useGlobalFilters(new ApiExceptionFilter())
    app.setGlobalPrefix('v1')
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }))
    await app.init()
  })
  afterAll(async () => {
    await app?.close()
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })

  const PATHS = [
    '/dashboard/metrics',
    '/dashboard/metrics?view=operations',
    '/finance/open-balances',
    '/appointments?from=2026-12-01&to=2026-12-31&summary=counts',
    '/appointments?from=2026-12-01&to=2026-12-31&page=1&limit=1',
    '/commerce/restock?windowDays=30&reviewDays=7',
    '/organization-settings/display-preferences',
  ]

  it.each(['admin', 'manager', 'staff', 'viewer'])('%s: cada capacidade devolve o mesmo status e corpo da rota', async (role) => {
    for (const path of PATHS) await expectEquivalent(token(role), path)
  })

  it('o RBAC das rotas é aplicado no lote (as guardas não são descartadas)', async () => {
    expect(await expectEquivalent(token('viewer'), '/finance/open-balances')).toBe(403)
    expect(await expectEquivalent(token('staff'), '/commerce/restock?windowDays=30&reviewDays=7')).toBe(403)
    expect(await expectEquivalent(token('admin'), '/finance/open-balances')).toBe(200)
    // Dados financeiros do painel ocultados para quem não lê o financeiro, como na rota.
    const viewer = itemsOf(await batch(token('viewer'), ['/dashboard/metrics']))[0].body as any
    const admin = itemsOf(await batch(token('admin'), ['/dashboard/metrics']))[0].body as any
    expect(viewer).not.toEqual(admin)
  })

  it('isolamento por organização: organização de outro tenant na query é recusada, como na rota', async () => {
    const status = await expectEquivalent(token('admin'), '/appointments?orgId=org-b&summary=counts')
    expect(status).toBe(403)
  })

  it('revogação: sessão revogada não usa o lote', async () => {
    await batch(token('revoked'), ['/dashboard/metrics']).expect(401)
    await http().get('/v1/dashboard/metrics').auth(token('revoked'), { type: 'bearer' }).expect(401)
  })

  it('só rotas da lista fechada; tamanho do lote limitado; sem assinatura do BFF, 403', async () => {
    const res = await batch(token('admin'), ['/luma/usage/native/finish', '//evil.example/x', '/dashboard/metrics'])
    expect(itemsOf(res).map(i => i.status)).toEqual([400, 400, 200])
    await batch(token('admin'), Array.from({ length: 9 }, () => '/dashboard/metrics')).expect(400)
    await batch(token('admin'), []).expect(400)
    const body = JSON.stringify({ paths: ['/dashboard/metrics'] })
    await http().post('/v1/luma/usage/native/batch').auth(token('admin'), { type: 'bearer' }).set('content-type', 'application/json').send(body).expect(403)
  })
})
