import 'reflect-metadata'
import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { PassportModule } from '@nestjs/passport'
import { Test } from '@nestjs/testing'
import { ThrottlerModule } from '@nestjs/throttler'
import { CommercialController } from '../../commercial/commercial.controller'
import { NotificationsController } from '../../notifications/notifications.controller'
import { OrganizationSettingsController } from '../../organization-settings/organization-settings.controller'
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard'
import { JwtStrategy } from '../../auth/strategies/jwt.strategy'
import { NexoThrottlerGuard, SESSION_READ_LIMIT, SESSION_READ_THROTTLE, SessionReadThrottle, THROTTLERS } from './throttling'

const request = require('supertest')
const SECRET = 'session-read-throttle-secret'

@Controller('probe')
class ProbeController {
  @Get('page') @SessionReadThrottle() page() { return { ok: true } }
  @Get('page-auth') @UseGuards(JwtAuthGuard) @SessionReadThrottle() pageAuth() { return { ok: true } }
  @Get('plain') plain() { return { ok: true } }
}

/** Leituras que toda página faz: 120/min só para sessão válida; sem sessão, o teto de antes (10). */
describe('limite das leituras comuns a toda página', () => {
  let app: INestApplication
  const jwt = new JwtService({ secret: SECRET })
  const previous = process.env.JWT_SECRET
  const token = (sub: string, orgId = 'org-a', options: Record<string, unknown> = {}) => jwt.sign({ sub, orgId, role: 'STAFF' }, { expiresIn: '5m', ...options } as any)
  const hit = (path: string, bearer?: string, headers: Record<string, string> = {}) => {
    const call = request(app.getHttpServer()).get(path).set(headers)
    return bearer ? call.set('Authorization', `Bearer ${bearer}`) : call
  }
  const statuses = async (times: number, call: () => any) => { const out: number[] = []; for (let i = 0; i < times; i++) out.push((await call()).status); return out }

  beforeEach(async () => {
    process.env.JWT_SECRET = SECRET
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, ThrottlerModule.forRoot(THROTTLERS)],
      controllers: [ProbeController],
      providers: [{ provide: APP_GUARD, useClass: NexoThrottlerGuard }, { provide: JwtStrategy, useFactory: () => new JwtStrategy({ get: () => SECRET } as any, { user: { findUnique: async () => null } } as any) }],
    }).compile()
    app = moduleRef.createNestApplication(); await app.init()
  })
  afterEach(async () => { await app.close(); process.env.JWT_SECRET = previous })

  it('onze páginas em um minuto não são recusadas', async () => {
    const bearer = token('ana')
    expect(await statuses(11, () => hit('/probe/page', bearer))).toEqual(Array(11).fill(200))
  })
  it('recusa exatamente a chamada 121, com Retry-After, e não afeta outro usuário nem outra empresa', async () => {
    const bearer = token('ana')
    expect(new Set(await statuses(SESSION_READ_LIMIT, () => hit('/probe/page', bearer)))).toEqual(new Set([200]))
    const refused = await hit('/probe/page', bearer).expect(429)
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0)
    await hit('/probe/page', token('bia')).expect(200)
    await hit('/probe/page', token('ana', 'org-b')).expect(200)
  })
  it.each([
    ['sem sessão', () => undefined],
    ['sessão expirada', () => token('ana', 'org-a', { expiresIn: -10 })],
    ['assinatura de outro segredo', () => new JwtService({ secret: 'outro' }).sign({ sub: 'ana', orgId: 'org-a' })],
    ['texto qualquer', () => 'nao-e-um-token'],
  ])('%s continua no teto de 10', async (_label, bearer) => {
    const out = await statuses(11, () => hit('/probe/page', bearer()))
    expect(out.slice(0, 10)).toEqual(Array(10).fill(200)); expect(out[10]).toBe(429)
  })
  it('cabeçalhos do cliente não escolhem o contador', async () => {
    await statuses(10, () => hit('/probe/page'))
    await hit('/probe/page', undefined, { 'X-Forwarded-For': '203.0.113.9', 'X-Real-IP': '203.0.113.9', 'x-user-id': 'ana' }).expect(429)
  })
  it('tentativas sem sessão não gastam nem herdam o limite de quem tem sessão', async () => {
    await statuses(11, () => hit('/probe/page'))
    await hit('/probe/page', token('ana')).expect(200)
  })
  it('sessão recusada pela autenticação segue recusada: o limite maior não abre a rota', async () => {
    await hit('/probe/page-auth').expect(401)
    await hit('/probe/page-auth', token('ana', 'org-a', { expiresIn: -10 })).expect(401)
  })
  it('sessão revogada (assinatura ainda válida) volta ao teto de 10 e não gasta o da sessão nova do mesmo usuário', async () => {
    const revoked = token('ana', 'org-a', { jwtid: 'antiga' })
    const out = await statuses(140, () => hit('/probe/page-auth', revoked))
    expect(out.filter(s => s === 401).length).toBe(11); expect(out.filter(s => s === 429).length).toBe(129)
    expect(new Set(await statuses(SESSION_READ_LIMIT - 1, () => hit('/probe/page', token('ana', 'org-a', { jwtid: 'nova' }))))).toEqual(new Set([200]))
  })
  it('rota sem a marca mantém o padrão de 10 para quem tem sessão', async () => {
    const bearer = token('ana'); const out = await statuses(11, () => hit('/probe/plain', bearer))
    expect(out[9]).toBe(200); expect(out[10]).toBe(429)
  })

  it('só as quatro leituras de página têm a marca', () => {
    const marked: string[] = []
    for (const controller of [OrganizationSettingsController, CommercialController, NotificationsController]) {
      expect(Reflect.getMetadata(SESSION_READ_THROTTLE, controller)).toBeUndefined()
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as any)[name]
        if (typeof handler === 'function' && Reflect.getMetadata(SESSION_READ_THROTTLE, handler)) marked.push(`${controller.name}.${name}`)
      }
    }
    expect(marked.sort()).toEqual(['CommercialController.getEntitlements', 'NotificationsController.getMyNotifications', 'NotificationsController.stream', 'OrganizationSettingsController.getDisplayPreferences'])
  })
})
