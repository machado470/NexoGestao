import { CanActivate, ExecutionContext, INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { GovernanceReadController } from './governance-read.controller'
import { GovernanceReadService } from './governance-read.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { PrismaService } from '../prisma/prisma.service'

class TestJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest()
    const role = req.headers['x-test-role']
    if (!role) throw new UnauthorizedException()
    req.user = { sub: req.headers['x-test-active'] === 'false' ? 'inactive-user' : 'active-user', role, orgId: 'org-a' }
    return true
  }
}

const roles = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER']

describe('GovernanceReadController operational-state authorization', () => {
  let app: INestApplication
  const read = {
    getOperationalState: jest.fn().mockResolvedValue({ state: 'ok' }),
    getSummary: jest.fn().mockResolvedValue({ ok: true }),
    listRuns: jest.fn().mockResolvedValue([]),
    getLatestRun: jest.fn().mockResolvedValue(null),
    getAutoScore: jest.fn().mockResolvedValue({ score: null }),
  }
  const prisma = { user: { findFirst: jest.fn(({ where }) => Promise.resolve(where.id === 'active-user' ? { id: where.id } : null)) } }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [GovernanceReadController],
      providers: [RolesGuard, ActiveUserGuard, { provide: GovernanceReadService, useValue: read }, { provide: PrismaService, useValue: prisma }],
    }).overrideGuard(JwtAuthGuard).useClass(TestJwtGuard).compile()
    app = module.createNestApplication()
    await app.init()
  })

  afterEach(() => jest.clearAllMocks())
  afterAll(() => app.close())

  it('rejeita visitante, role desconhecida e usuário inativo sem chamar o service', async () => {
    await request(app.getHttpServer()).get('/governance/operational-state').expect(401)
    await request(app.getHttpServer()).get('/governance/operational-state').set('x-test-role', 'UNKNOWN').expect(403)
    await request(app.getHttpServer()).get('/governance/operational-state').set('x-test-role', 'ADMIN').set('x-test-active', 'false').expect(403)
    expect(read.getOperationalState).not.toHaveBeenCalled()
  })

  it.each(roles)('permite %s e usa somente o orgId autenticado', async (role) => {
    await request(app.getHttpServer()).get('/governance/operational-state?orgId=org-b').set('x-test-role', role).expect(200)
    expect(read.getOperationalState).toHaveBeenCalledWith('org-a')
    expect(read.getOperationalState).not.toHaveBeenCalledWith('org-b')
  })

  // §34 — summary/runs/latest/auto-score had only the JWT guard (any session, CONTRACTOR and deactivated users included).
  const reads = ['/governance/summary', '/governance/runs', '/governance/runs/latest', '/governance/auto-score']
  it.each([['ADMIN', 200], ['MANAGER', 200], ['VIEWER', 200], ['STAFF', 403], ['CONTRACTOR', 403], ['OPERADOR', 403], ['FINANCEIRO', 403]])(
    'leituras de governança para %s → %s (como a permissão governance:read da web)', async (role, status) => {
      for (const path of reads) await request(app.getHttpServer()).get(path + '?orgId=org-b').set('x-test-role', role as string).expect(status as number)
      const calls = [read.getSummary, read.listRuns, read.getLatestRun, read.getAutoScore].flatMap((f) => f.mock.calls.map((c: any[]) => c[0]))
      expect(calls.every((org) => org === 'org-a')).toBe(true)
      if (status === 403) expect(calls).toEqual([])
    })

  it('recusa leituras de governança sem sessão ou com usuário inativo, e limita runs a 1–100', async () => {
    for (const path of reads) {
      await request(app.getHttpServer()).get(path).expect(401)
      await request(app.getHttpServer()).get(path).set('x-test-role', 'ADMIN').set('x-test-active', 'false').expect(403)
    }
    expect(read.getSummary).not.toHaveBeenCalled()
    for (const [q, n] of [['999', 100], ['0', 1], ['abc', 20], ['7', 7]] as const) {
      await request(app.getHttpServer()).get('/governance/runs?limit=' + q).set('x-test-role', 'ADMIN').expect(200)
      expect(read.listRuns).toHaveBeenLastCalledWith('org-a', n)
    }
  })

  it.each(['CONTRACTOR', 'OPERADOR', 'FINANCEIRO'])('recusa %s no estado operacional', async (role) => {
    await request(app.getHttpServer()).get('/governance/operational-state').set('x-test-role', role).expect(403)
    expect(read.getOperationalState).not.toHaveBeenCalled()
  })
})
