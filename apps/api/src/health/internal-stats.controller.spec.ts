import { CanActivate, ExecutionContext, INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { InternalStatsController } from './internal-stats.controller'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { PrismaService } from '../prisma/prisma.service'

class TestJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest()
    const role = req.headers['x-test-role']
    if (!role) throw new UnauthorizedException()
    req.user = { sub: req.headers['x-test-active'] === 'false' ? 'inactive-user' : 'user-a', role, orgId: req.headers['x-test-org'] ?? 'org-a' }
    return true
  }
}

describe('InternalStatsController authorization', () => {
  let app: INestApplication
  const queueService = { getQueueStatus: jest.fn() }
  const waMetrics = { snapshot: jest.fn() }
  const queueObservability = { snapshot: jest.fn() }
  const nextBestAction = {
    signalId: 'signal-org-a',
    entityId: 'charge-org-a',
  }
  const operationalSignals = {
    listForOrg: jest.fn().mockResolvedValue({ signals: [], totalSignals: 0 }),
    getNextBestAction: jest.fn().mockResolvedValue(nextBestAction),
  }

  const prisma = { user: { findFirst: jest.fn(({ where }) => Promise.resolve(where.id === 'inactive-user' ? null : { id: where.id })) } }

  beforeAll(async () => {
    const mocks = [queueService, waMetrics, { runForOrg: jest.fn() }, operationalSignals, queueObservability, { exportJson: jest.fn() }]
    let index = 0
    const module = await Test.createTestingModule({
      controllers: [InternalStatsController],
      providers: [RolesGuard, ActiveUserGuard, { provide: PrismaService, useValue: prisma }],
    })
      .useMocker(() => mocks[index++] ?? {})
      .overrideGuard(JwtAuthGuard).useClass(TestJwtGuard)
      .compile()
    app = module.createNestApplication()
    await app.init()
  })

  afterEach(() => jest.clearAllMocks())
  afterAll(() => app.close())

  it('retorna 401 ao visitante e 403 ao usuário comum sem chamar services', async () => {
    await request(app.getHttpServer()).get('/internal/stats').expect(401)
    await request(app.getHttpServer()).get('/internal/stats').set('x-test-role', 'OPERADOR').expect(403)
    expect(queueService.getQueueStatus).not.toHaveBeenCalled()
    expect(waMetrics.snapshot).not.toHaveBeenCalled()
    expect(queueObservability.snapshot).not.toHaveBeenCalled()
  })

  it('retorna somente escopo do tenant do ADMIN e não expõe métricas globais', async () => {
    const { body } = await request(app.getHttpServer()).get('/internal/stats').set('x-test-role', 'ADMIN').set('x-test-org', 'org-a').expect(200)
    expect(body).toEqual({
      orgId: 'org-a',
      scope: 'organization',
      infrastructureMetrics: {
        available: false,
        reason: 'Métricas globais não são disponibilizadas a administradores de organização.',
      },
    })
    expect(JSON.stringify(body)).not.toContain('org-b')
    expect(queueService.getQueueStatus).not.toHaveBeenCalled()
  })

  it.each(['/internal/operational-signals', '/internal/operational-signals/next-best-action'])(
    '%s rejeita visitante, role desconhecida e usuário inativo sem chamar o service',
    async (path) => {
      await request(app.getHttpServer()).get(path).expect(401)
      await request(app.getHttpServer()).get(path).set('x-test-role', 'UNKNOWN').expect(403)
      await request(app.getHttpServer()).get(path).set('x-test-role', 'ADMIN').set('x-test-active', 'false').expect(403)
      expect(operationalSignals.listForOrg).not.toHaveBeenCalled()
      expect(operationalSignals.getNextBestAction).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['ADMIN', true],
    ['MANAGER', true],
    ['STAFF', false],
    ['VIEWER', false],
  ])(
    'permite %s nas leituras operacionais usando somente o orgId autenticado (sinais financeiros: %s)',
    async (role, finance) => {
      await request(app.getHttpServer())
        .get('/internal/operational-signals?limit=8&orgId=org-b')
        .set('x-test-role', role as string)
        .set('x-test-org', 'org-a')
        .expect(200)
      const response = await request(app.getHttpServer())
        .get('/internal/operational-signals/next-best-action?orgId=org-b')
        .set('x-test-role', role as string)
        .set('x-test-org', 'org-a')
        .expect(200)
      expect(response.body).toEqual(nextBestAction)
      expect(operationalSignals.listForOrg).toHaveBeenCalledWith('org-a', 8, { finance })
      expect(operationalSignals.getNextBestAction).toHaveBeenCalledWith('org-a', { finance })
      expect(operationalSignals.listForOrg.mock.calls.every((c: any[]) => c[0] === 'org-a')).toBe(true)
      expect(operationalSignals.getNextBestAction.mock.calls.every((c: any[]) => c[0] === 'org-a')).toBe(true)
    },
  )

  // §33 — OPERADOR/FINANCEIRO are not UserRole values (never issued in a session) and CONTRACTOR has no access.
  it.each(['CONTRACTOR', 'OPERADOR', 'FINANCEIRO'])('recusa %s sem chamar o service', async (role) => {
    await request(app.getHttpServer()).get('/internal/operational-signals').set('x-test-role', role).expect(403)
    await request(app.getHttpServer()).get('/internal/operational-signals/next-best-action').set('x-test-role', role).expect(403)
    expect(operationalSignals.listForOrg).not.toHaveBeenCalled()
    expect(operationalSignals.getNextBestAction).not.toHaveBeenCalled()
  })
})
