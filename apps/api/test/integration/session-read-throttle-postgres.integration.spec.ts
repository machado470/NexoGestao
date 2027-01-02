import { INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'
import { ThrottlerModule } from '@nestjs/throttler'
import { UserRole } from '@prisma/client'
import * as bcrypt from 'bcrypt'
import { randomUUID } from 'crypto'
import IORedis from 'ioredis'
import { ClsModule } from 'nestjs-cls'
import request from 'supertest'
import { AuthModule } from '../../src/auth/auth.module'
import { ActiveUserGuard } from '../../src/auth/guards/active-user.guard'
import { RolesGuard } from '../../src/auth/guards/roles.guard'
import { OrgContextInterceptor } from '../../src/auth/org-context.interceptor'
import { RequestContextService } from '../../src/common/context/request-context.service'
import { NexoThrottlerStorage, THROTTLE_REDIS_CLIENT_OPTIONS } from '../../src/common/throttling/redis-throttler.storage'
import { NexoThrottlerGuard, THROTTLERS } from '../../src/common/throttling/throttling'
import { NotificationStreamHub } from '../../src/notifications/notification-stream-hub.service'
import { NotificationsController } from '../../src/notifications/notifications.controller'
import { NotificationsService } from '../../src/notifications/notifications.service'
import { OrganizationSettingsController } from '../../src/organization-settings/organization-settings.controller'
import { OrganizationSettingsService } from '../../src/organization-settings/organization-settings.service'
import { PrismaModule } from '../../src/prisma/prisma.module'
import { PrismaService } from '../../src/prisma/prisma.service'
import { describeRealIntegration } from './infra-guards'

/** Login real da API, sessão gravada no PostgreSQL, contadores no Redis e duas réplicas. */
describeRealIntegration('Leituras de página: sessão persistida e duas réplicas', () => {
  jest.setTimeout(90_000)
  const PASSWORD = 'Senha-do-teste-1', HASH = bcrypt.hashSync(PASSWORD, 4)
  const PREFERENCES = '/organization-settings/display-preferences', LIST = '/notifications?page=1&limit=6'
  const orgIds: string[] = [], apps: INestApplication[] = [], storages: NexoThrottlerStorage[] = []
  let db: PrismaService
  let queries = 0
  let prefix = ''

  const replica = async () => {
    const storage = new NexoThrottlerStorage({ mode: 'redis', keyPrefix: prefix,
      client: new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { ...THROTTLE_REDIS_CLIENT_OPTIONS, commandTimeout: 3_000 }) as any })
    await storage.onModuleInit(); storages.push(storage)
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), ClsModule.forRoot({ global: true, middleware: { mount: true } }), PrismaModule, AuthModule,
        ThrottlerModule.forRoot({ throttlers: THROTTLERS, storage })],
      controllers: [OrganizationSettingsController, NotificationsController],
      providers: [RolesGuard, ActiveUserGuard, { provide: RequestContextService, useValue: {} },
        { provide: OrganizationSettingsService, useValue: { getDisplayPreferences: async (orgId: string) => ({ orgId }) } },
        { provide: NotificationsService, useValue: { getNotifications: async () => ({ items: [] }) } },
        { provide: NotificationStreamHub, useValue: {} },
        { provide: APP_GUARD, useClass: NexoThrottlerGuard }, { provide: APP_INTERCEPTOR, useClass: OrgContextInterceptor }],
    }).compile()
    const app = module.createNestApplication(); await app.init(); apps.push(app)
    const prisma = app.get(PrismaService), raw = prisma.$queryRaw.bind(prisma)
    ;(prisma as any).$queryRaw = (...args: any[]) => { queries++; return (raw as any)(...args) }
    db = prisma
    return app
  }
  const person = async (role: UserRole = 'ADMIN', orgId?: string) => {
    const org = orgId ?? randomUUID()
    if (!orgId) { await db.organization.create({ data: { id: org, name: 'Leituras', slug: `leituras-${org}` } }); orgIds.push(org) }
    return db.user.create({ data: { orgId: org, role, email: `${randomUUID()}@leituras.test`, active: true, password: HASH, emailVerifiedAt: new Date(),
      person: { create: { orgId: org, name: role, role: 'Equipe' } } } as any })
  }
  const login = async (email: string) => {
    const answer = await request(apps[0].getHttpServer()).post('/auth/login').send({ email, password: PASSWORD }).expect(201)
    return (answer.body.token ?? answer.body.data?.token) as string
  }
  const read = (index: number, token?: string, path = PREFERENCES) => {
    const call = request(apps[index % apps.length].getHttpServer()).get(path)
    return (token ? call.set('Authorization', `Bearer ${token}`) : call).then(answer => answer.status)
  }
  const burst = async (times: number, token?: string, path = PREFERENCES) => {
    const count: Record<number, number> = {}
    for (const status of await Promise.all(Array.from({ length: times }, (_v, i) => read(i, token, path)))) count[status] = (count[status] ?? 0) + 1
    return count
  }

  // Cada réplica tem o próprio conjunto de conexões, e o PostgreSQL do CI é compartilhado com as outras suítes.
  const databaseUrl = process.env.DATABASE_URL
  beforeAll(() => { const url = new URL(databaseUrl!); url.searchParams.set('connection_limit', '4'); process.env.DATABASE_URL = url.toString() })
  afterAll(() => { process.env.DATABASE_URL = databaseUrl })
  beforeEach(async () => { prefix = `nexogestao:test:leituras:${randomUUID()}:`; await replica(); await replica() })
  afterEach(async () => {
    while (storages.length) await storages.pop()!.onModuleDestroy()
    const where = { orgId: { in: orgIds } }
    await db.auditEvent.deleteMany({ where }); await db.userSession.deleteMany({ where }); await db.timelineEvent.deleteMany({ where }); await db.usageMetric.deleteMany({ where }); await db.subscription.deleteMany({ where })
    await db.person.deleteMany({ where }); await db.user.deleteMany({ where }); await db.organization.deleteMany({ where: { id: { in: orgIds } } })
    while (apps.length) { const app = apps.pop()!; await app.get(PrismaService).$disconnect(); await app.close() }
  })

  it('sessão válida: 120 nas preferências e 60 na lista, somando as réplicas; outra empresa não é afetada', async () => {
    const ana = await person(), bia = await person(), token = await login(ana.email)
    expect(await burst(121, token)).toEqual({ 200: 120, 429: 1 })
    expect(await burst(61, token, LIST)).toEqual({ 200: 60, 429: 1 })
    expect(await read(0, await login(bia.email))).toBe(200)
  })
  it('duas sessões da mesma pessoa dividem a mesma franquia', async () => {
    const ana = await person(), first = await login(ana.email), second = await login(ana.email)
    await burst(70, first); expect(await burst(70, second)).toEqual({ 200: 50, 429: 20 })
  })
  it('rajada simultânea de sessão revogada: só 10 respostas 401 e nenhuma vaga tirada da sessão nova', async () => {
    const ana = await person(), old = await login(ana.email)
    await request(apps[0].getHttpServer()).post('/auth/logout').set('Authorization', `Bearer ${old}`).expect(201)
    expect(await burst(119, old)).toEqual({ 401: 10, 429: 109 })
    expect(await burst(121, await login(ana.email))).toEqual({ 200: 120, 429: 1 })
  })
  it.each([
    ['conta desativada', (id: string) => db.user.update({ where: { id }, data: { active: false } })],
    ['papel trocado', (id: string) => db.user.update({ where: { id }, data: { role: 'VIEWER' } })],
    ['senha trocada', (id: string) => db.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } } })],
    ['sessão vencida no banco', (id: string) => db.userSession.updateMany({ where: { userId: id }, data: { expiresAt: new Date(0) } })],
  ])('%s: recusada no teto de 10, sem consumir o da outra réplica', async (_label, change) => {
    const ana = await person(), token = await login(ana.email)
    expect(await read(0, token)).toBe(200); await change(ana.id)
    expect(await burst(40, token)).toEqual({ 401: 10, 429: 30 })
  })
  it('token vencido, assinado por outro segredo ou com empresa trocada não recebe a franquia', async () => {
    const ana = await person(), bia = await person(), token = await login(ana.email), jwt = new JwtService({})
    const { exp: _exp, iat: _iat, ...claims } = jwt.decode(token) as any, secret = process.env.JWT_SECRET
    const expired = jwt.sign(claims, { secret, expiresIn: -10 }), forged = jwt.sign(claims, { secret: 'outro', expiresIn: '5m' })
    const moved = jwt.sign({ ...claims, orgId: bia.orgId }, { secret, expiresIn: '5m' })
    expect(await burst(8, expired)).toEqual({ 401: 8 }); expect(await burst(8, forged)).toEqual({ 401: 2, 429: 6 })
    expect(await burst(20, moved)).toEqual({ 401: 10, 429: 10 })
    expect(await burst(121, await login(bia.email))).toEqual({ 200: 120, 429: 1 })
  })
  it('todos os papéis: preferências liberadas; terceirizado segue com 403 na lista, na própria franquia', async () => {
    for (const role of ['MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR'] as const) {
      const token = await login((await person(role)).email)
      expect(await read(0, token)).toBe(200); expect(await read(1, token, LIST)).toBe(role === 'CONTRACTOR' ? 403 : 200)
    }
  })
  it('a validação da sessão é feita uma vez por requisição', async () => {
    const token = await login((await person()).email); queries = 0
    await read(0, token); expect(queries).toBe(1)
  })
  it('token só na URL não autentica nem recebe a franquia', async () => {
    const token = await login((await person()).email)
    expect(await burst(12, undefined, `${PREFERENCES}?token=${token}`)).toEqual({ 401: 10, 429: 2 })
  })
})
