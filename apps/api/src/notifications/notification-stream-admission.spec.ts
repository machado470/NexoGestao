import { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import * as http from 'node:http'
import { AddressInfo } from 'node:net'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { ApiExceptionFilter } from '../common/http/api-exception.filter'
import { PrismaService } from '../prisma/prisma.service'
import { NotificationStreamHub } from './notification-stream-hub.service'
import { NotificationsController } from './notifications.controller'
import { NotificationsService } from './notifications.service'

/** HTTP de verdade: a vaga é decidida antes de qualquer cabeçalho do canal. */
describe('admissão no canal de notificações', () => {
  let app: INestApplication, hub: NotificationStreamHub, port: number, persisted: any
  const open: http.ClientRequest[] = []
  const session: CanActivate = { canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest(), sub = String(req.headers['x-test-user'] ?? 'ana')
    req.user = { sub, userId: sub, orgId: 'org', role: 'ADMIN', personId: 'person', sessionVersion: 0, exp: Date.now() / 1000 + 600 }
    return true
  } }
  const db: any = { user: { findUnique: jest.fn(async () => persisted) }, notificationRecipient: { findFirst: jest.fn(), findMany: jest.fn() } }
  beforeEach(async () => {
    persisted = { id: 'ana', orgId: 'org', role: 'ADMIN', active: true, sessionVersion: 0, person: { id: 'person', active: true } }
    db.user.findUnique.mockImplementation(async ({ where }: any) => persisted && { ...persisted, id: where.id })
    db.notificationRecipient.findFirst.mockReset()
    const moduleRef = await Test.createTestingModule({
      controllers: [NotificationsController],
      providers: [NotificationStreamHub, { provide: NotificationsService, useValue: {} }, { provide: PrismaService, useValue: db }],
    }).overrideGuard(JwtAuthGuard).useValue(session).overrideGuard(ActiveUserGuard).useValue({ canActivate: () => true }).compile()
    app = moduleRef.createNestApplication(); app.useGlobalFilters(new ApiExceptionFilter()); await app.listen(0, '127.0.0.1')
    hub = app.get(NotificationStreamHub); port = (app.getHttpServer().address() as AddressInfo).port
  })
  afterEach(async () => { open.splice(0).forEach(item => item.destroy()); await app.close() })

  const connect = (headers: Record<string, string> = {}) => new Promise<{ status: number; headers: http.IncomingHttpHeaders; first: string; leave: () => void }>((resolve, reject) => {
    const req = http.get({ port, host: '127.0.0.1', path: '/notifications/stream', headers, agent: false }, res => {
      res.once('data', chunk => resolve({ status: res.statusCode!, headers: res.headers, first: String(chunk), leave: () => req.destroy() }))
      res.once('end', () => resolve({ status: res.statusCode!, headers: res.headers, first: '', leave: () => undefined })); res.on('error', () => undefined)
    })
    req.on('error', error => { if (!req.destroyed) reject(error) }); open.push(req)
  })
  const until = async (check: () => boolean) => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 10)); expect(check()).toBe(true) }

  it('a sexta conexão recebe 429 de verdade, em JSON e com espera, sem abrir o canal', async () => {
    const five = await Promise.all(Array.from({ length: 5 }, () => connect()))
    expect(five.map(item => item.status)).toEqual([200, 200, 200, 200, 200]); expect(five[0].first).toContain('event: ready')
    const sixth = await connect()
    expect(sixth.status).toBe(429); expect(sixth.headers['content-type']).toContain('application/json')
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThanOrEqual(1); expect(JSON.parse(sixth.first).code).toBe('STREAM_CAPACITY')
    expect(hub.count()).toBe(5)
  })
  it('a vaga vale por usuário e volta uma única vez quando a aba fecha', async () => {
    const five = await Promise.all(Array.from({ length: 5 }, () => connect()))
    expect((await connect({ 'x-test-user': 'bia' })).status).toBe(200)
    five[0].leave(); await until(() => hub.count() === 5)
    expect((await connect()).status).toBe(200); expect((await connect()).status).toBe(429); expect(hub.count()).toBe(6)
  })
  it('pedidos simultâneos nunca passam de cinco', async () => {
    const all = await Promise.all(Array.from({ length: 12 }, () => connect()))
    expect(all.filter(item => item.status === 200)).toHaveLength(5); expect(all.filter(item => item.status === 429)).toHaveLength(7)
  })
  it('falha ao recuperar avisos perdidos devolve a vaga', async () => {
    db.notificationRecipient.findFirst.mockRejectedValue(new Error('database unavailable'))
    for (let i = 0; i < 7; i++) expect((await connect({ 'last-event-id': 'cursor' })).status).toBe(200)
    await until(() => hub.count() === 0)
  })
  it('sessão encerrada não segura vaga', async () => {
    persisted = { ...persisted, sessionVersion: 9 }
    for (let i = 0; i < 7; i++) expect((await connect()).status).toBe(200)
    await until(() => hub.count() === 0)
  })
})
