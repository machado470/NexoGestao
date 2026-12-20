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
import { LumaInternalCallGuard } from './luma-internal-call.guard'
import { LumaUsageController } from './luma-usage.controller'
import { LumaUsageStore, readLumaUsageConfig } from './luma-usage.store'

/**
 * Luma L1-B/L1-C (§15.4, §15.5) sobre a pilha HTTP real do Nest: o livro de uso só aceita chamadas assinadas
 * pelo BFF (C7.2d). Chamada direta com JWT válido, assinatura forjada, repetida ou de outra
 * requisição → 403. Assinatura válida sem JWT → 401: a assinatura não substitui o usuário.
 */
const SECRET = 'luma-l1b-http-secret'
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
const store = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test' }))
const USERS: Record<string, any> = {
  'user-a': { id: 'user-a', orgId: 'org-a', role: 'STAFF', active: true, sessionVersion: 0, person: { id: 'p', active: true } },
  'user-ctx': { id: 'user-ctx', orgId: 'org-a', role: 'STAFF', active: true, sessionVersion: 0, person: { id: 'p2', active: true } },
}
const prisma = {
  user: {
    findUnique: async ({ where }: any) => USERS[where.id] ?? null,
    findFirst: async ({ where }: any) => (USERS[where.id]?.orgId === where.orgId ? { id: where.id } : null),
  },
}

@Module({
  imports: [PassportModule],
  controllers: [LumaUsageController],
  providers: [
    JwtStrategy,
    ActiveUserGuard,
    LumaInternalCallGuard,
    { provide: InternalAuthService, useValue: internalAuth },
    InternalAuthMiddleware,
    { provide: LumaUsageStore, useValue: store },
    { provide: ConfigService, useValue: { get: (key: string) => ({ JWT_SECRET: SECRET, NODE_ENV: 'test' } as Record<string, string>)[key] } },
    { provide: PrismaService, useValue: prisma },
  ],
})
class LumaHttpModule implements NestModule {
  configure(consumer: MiddlewareConsumer) { consumer.apply(InternalAuthMiddleware).forRoutes('*') }
}

function sign(method: string, target: string, body = '') {
  const ts = Math.floor(Date.now() / 1000)
  const nonce = randomBytes(16).toString('base64url')
  const canonical = canonicalString({ kid: 'k1', ts, nonce, method, target, bodySha256: bodyDigest(body) })!
  return `v1.k1.${ts}.${nonce}.${computeSignature(KEY, canonical)}`
}

describe('Luma L1-B: livro de uso só aceita chamadas assinadas pelo BFF (C7.2d)', () => {
  let app: INestApplication
  const previousSecret = process.env.JWT_SECRET
  const http = () => request(app.getHttpServer())
  const bearer = () => jwt.sign({ sub: 'user-a', orgId: 'org-a', role: 'STAFF', personId: 'p', sessionVersion: 0 })
  const post = (path: string, body: string, header?: string, token = bearer()) => {
    const req = http().post(path).auth(token, { type: 'bearer' }).set('content-type', 'application/json')
    return (header ? req.set(INTERNAL_AUTH_HEADER, header) : req).send(body)
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET
    const module = await Test.createTestingModule({ imports: [LumaHttpModule] }).compile()
    app = module.createNestApplication({ rawBody: true }) // mesma opção do main.ts
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }))
    await app.init()
  })
  afterAll(async () => {
    await app?.close()
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  })

  it('chamada direta com JWT válido e sem assinatura: 403 em todas as rotas, sem mexer no livro', async () => {
    await post('/luma/usage/question', '{}').expect(403)
    await post('/luma/usage/native/begin', '{}').expect(403)
    await post('/luma/usage/native/reads', JSON.stringify({ questionId: '2026-12-14.00000000-0000-4000-8000-000000000000', count: 1 })).expect(403)
    await post('/luma/usage/native/finish', JSON.stringify({ questionId: '2026-12-14.00000000-0000-4000-8000-000000000000' })).expect(403)
    await post('/luma/usage/native/context/clear', JSON.stringify({ conversationId: '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f' })).expect(403)
    await post('/luma/usage/native/context/clear-session', '{}').expect(403)
    await post('/luma/usage/tokens/reserve', JSON.stringify({ questionId: '2026-12-14.00000000-0000-4000-8000-000000000000', estimate: 10 })).expect(403)
    await post('/luma/usage/tokens/settle', JSON.stringify({ questionId: '2026-12-14.00000000-0000-4000-8000-000000000000', reservationId: '2026-12.00000000-0000-4000-8000-000000000000', actualTokens: 1_000_000 })).expect(403)
    expect(await store.tokensThisMonth('org-a')).toBe(0)
  })

  it('L1-C: rotas de tokens desativadas — mesmo assinadas pelo BFF, 410, sem mexer no livro', async () => {
    const question = await post('/luma/usage/question', '{}', sign('POST', '/luma/usage/question', '{}')).expect(200)
    expect(question.body).toMatchObject({ granted: true, questionId: expect.any(String) })
    const reserveBody = JSON.stringify({ questionId: question.body.questionId, estimate: 100 })
    await post('/luma/usage/tokens/reserve', reserveBody, sign('POST', '/luma/usage/tokens/reserve', reserveBody)).expect(410)
    const settleBody = JSON.stringify({ questionId: question.body.questionId, reservationId: '2026-12.00000000-0000-4000-8000-000000000000', actualTokens: 150 })
    await post('/luma/usage/tokens/settle', settleBody, sign('POST', '/luma/usage/tokens/settle', settleBody)).expect(410)
    expect(await store.tokensThisMonth('org-a')).toBe(0)
  })

  it('L1-C: fluxo assinado pelo BFF no motor nativo: begin → reads → finish, com o JWT do usuário', async () => {
    const begin = await post('/luma/usage/native/begin', '{}', sign('POST', '/luma/usage/native/begin', '{}')).expect(200)
    expect(begin.body).toMatchObject({ granted: true, questionId: expect.any(String) })
    const readsBody = JSON.stringify({ questionId: begin.body.questionId, count: 4 })
    await post('/luma/usage/native/reads', readsBody, sign('POST', '/luma/usage/native/reads', readsBody)).expect(200, { granted: true })
    const busy = await post('/luma/usage/native/begin', '{}', sign('POST', '/luma/usage/native/begin', '{}')).expect(200)
    expect(busy.body).toEqual({ granted: false, reason: 'busy_user' })
    const finishBody = JSON.stringify({ questionId: begin.body.questionId })
    await post('/luma/usage/native/finish', finishBody, sign('POST', '/luma/usage/native/finish', finishBody)).expect(200, { finished: true })
    const again = await post('/luma/usage/native/begin', '{}', sign('POST', '/luma/usage/native/begin', '{}')).expect(200)
    expect(again.body).toMatchObject({ granted: true })
  })

  it('L1-D1: contexto da conversa pelo fluxo assinado — guarda, devolve, limpa; corpo fora do formato é 400', async () => {
    // Mesma sessão (mesmo token) em todas as chamadas: a sessão é o hash do token. Outro usuário,
    // para não esbarrar na concessão deixada pelo teste anterior.
    const token = jwt.sign({ sub: 'user-ctx', orgId: 'org-a', role: 'STAFF', personId: 'p2', sessionVersion: 0 })
    const conversationId = '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f'
    const context = '{"v":1,"turns":[{"k":"answer","c":["agenda"],"i":[],"p":["hoje"],"t":1}]}'
    const beginBody = JSON.stringify({ conversationId })
    const first = await post('/luma/usage/native/begin', beginBody, sign('POST', '/luma/usage/native/begin', beginBody), token).expect(200)
    expect(first.body).toMatchObject({ granted: true, context: null })
    const finishBody = JSON.stringify({ questionId: first.body.questionId, conversationId, context })
    await post('/luma/usage/native/finish', finishBody, sign('POST', '/luma/usage/native/finish', finishBody), token).expect(200, { finished: true, saved: true })
    const second = await post('/luma/usage/native/begin', beginBody, sign('POST', '/luma/usage/native/begin', beginBody), token).expect(200)
    expect(second.body).toMatchObject({ granted: true, context })
    const end = JSON.stringify({ questionId: second.body.questionId })
    await post('/luma/usage/native/finish', end, sign('POST', '/luma/usage/native/finish', end), token).expect(200)
    const clearBody = JSON.stringify({ conversationId })
    await post('/luma/usage/native/context/clear', clearBody, sign('POST', '/luma/usage/native/context/clear', clearBody), token).expect(200, { cleared: true })
    const third = await post('/luma/usage/native/begin', beginBody, sign('POST', '/luma/usage/native/begin', beginBody), token).expect(200)
    expect(third.body).toMatchObject({ granted: true, context: null })
    const bad = JSON.stringify({ questionId: third.body.questionId, conversationId, context: 'R$ 100 — José' })
    await post('/luma/usage/native/finish', bad, sign('POST', '/luma/usage/native/finish', bad), token).expect(400)
    const extra = JSON.stringify({ conversationId, organizationId: 'org-b' })
    await post('/luma/usage/native/begin', extra, sign('POST', '/luma/usage/native/begin', extra), token).expect(400)
    const done = JSON.stringify({ questionId: third.body.questionId })
    await post('/luma/usage/native/finish', done, sign('POST', '/luma/usage/native/finish', done), token).expect(200)
  })

  it('assinatura repetida, forjada, de outro corpo ou de outra rota: 403', async () => {
    const header = sign('POST', '/luma/usage/question', '{}')
    await post('/luma/usage/question', '{}', header).expect(200)
    await post('/luma/usage/question', '{}', header).expect(403) // nonce já usado
    await post('/luma/usage/question', '{}', 'v1.k1.forjada').expect(403)
    await post('/luma/usage/question', '{"x":1}', sign('POST', '/luma/usage/question', '{}')).expect(403)
    await post('/luma/usage/question', '{}', sign('POST', '/luma/usage/tokens/reserve', '{}')).expect(403)
  })

  it('assinatura válida não substitui o usuário: sem JWT, 401', async () => {
    await http().post('/luma/usage/question').set(INTERNAL_AUTH_HEADER, sign('POST', '/luma/usage/question', '{}')).set('content-type', 'application/json').send('{}').expect(401)
  })
})
