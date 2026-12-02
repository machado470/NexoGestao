import { CanActivate, ExecutionContext, INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { GovernanceActionController } from './governance-action.controller'
import { GovernanceActionService } from './governance-action.service'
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

/** §34 — governance actions: active user required; charge actions follow `/finance/charges/:id/remind` (ADMIN/MANAGER). */
describe('GovernanceActionController authorization', () => {
  let app: INestApplication
  const engine = { execute: jest.fn().mockResolvedValue({ ok: true }) }
  const prisma = { user: { findFirst: jest.fn(({ where }) => Promise.resolve(where.id === 'active-user' ? { id: where.id } : null)) } }
  const charge = { id: 'charge.send_whatsapp', type: 'charge', label: 'Cobrar', description: 'x', context: { chargeId: 'c1' } }
  const assign = { id: 'assignment.assign_owner', type: 'assignment', label: 'Atribuir', description: 'x', context: { serviceOrderId: 's1' } }
  const post = (role: string | null, body: object, active = true) => {
    const r = request(app.getHttpServer()).post('/governance/actions/execute').send(body)
    if (role) r.set('x-test-role', role)
    if (!active) r.set('x-test-active', 'false')
    return r
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [GovernanceActionController],
      providers: [RolesGuard, ActiveUserGuard, { provide: GovernanceActionService, useValue: engine }, { provide: PrismaService, useValue: prisma }],
    }).overrideGuard(JwtAuthGuard).useClass(TestJwtGuard).compile()
    app = module.createNestApplication()
    await app.init()
  })
  afterEach(() => jest.clearAllMocks())
  afterAll(() => app.close())

  it.each([['ADMIN', 201], ['MANAGER', 201], ['STAFF', 403]])('ação de cobrança por %s → %s', async (role, status) => {
    await post(role as string, charge).expect(status as number)
    await post(role as string, { ...charge, type: 'message' }).expect(status as number) // the id alone also counts
    expect(engine.execute).toHaveBeenCalledTimes(status === 201 ? 2 : 0)
  })

  it('STAFF mantém as ações operacionais; a empresa vem da sessão', async () => {
    await post('STAFF', { ...assign, context: { ...assign.context, orgId: 'org-b' } }).expect(201)
    expect(engine.execute).toHaveBeenCalledWith(expect.objectContaining({ orgId: 'org-a' }), expect.anything())
  })

  it.each(['VIEWER', 'CONTRACTOR', 'OPERADOR', 'FINANCEIRO'])('recusa %s', async (role) => {
    await post(role, assign).expect(403)
    expect(engine.execute).not.toHaveBeenCalled()
  })

  it('recusa sem sessão e usuário inativo', async () => {
    await post(null, assign).expect(401)
    await post('ADMIN', assign, false).expect(403)
    expect(engine.execute).not.toHaveBeenCalled()
  })
})
