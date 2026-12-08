import { INestApplication, ValidationPipe } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { PassportModule } from '@nestjs/passport'
import { Test } from '@nestjs/testing'
import { ClsModule } from 'nestjs-cls'
import request from 'supertest'
import { JwtStrategy } from '../auth/jwt.strategy'
import { PLATFORM_ADMIN_USER_IDS_ENV } from '../auth/guards/platform-admin.guard'
import { CommercialEntitlementsService } from '../common/commercial/commercial-entitlements.service'
import { CommercialPolicyService } from '../common/commercial/commercial-policy.service'
import { TenantAccessInterceptor } from '../common/guards/tenant-access.guard'
import { PrismaService } from '../prisma/prisma.service'
import { AdminCommercialController, CommercialController } from './commercial.controller'

// MOD-03a: autorização e isolamento das rotas de direitos comerciais.
const SECRET = 'mod-03a-entitlements-secret'
const jwt = new JwtService({ secret: SECRET })

type U = { id: string; orgId: string; role: string; active: boolean; sessionVersion: number; person: { id: string; active: boolean } }
const persisted = (id: string, orgId: string, role = 'ADMIN'): U =>
  ({ id, orgId, role, active: true, sessionVersion: 0, person: { id: `person-${id}`, active: true } })
const users: Record<string, U> = {
  platform: persisted('platform', 'org-a'),
  adminA: persisted('adminA', 'org-a'),
  staffB: persisted('staffB', 'org-b', 'STAFF'),
  contractorB: persisted('contractorB', 'org-b', 'CONTRACTOR'),
}
const token = (u: U) => jwt.sign({ sub: u.id, orgId: u.orgId, role: u.role, personId: u.person.id, sessionVersion: 0 })

const entitlements = {
  forTenant: jest.fn(async (orgId: string, role: string) => ({ orgId, role, modules: [] })),
  resolveForPlatform: jest.fn(async (orgId: string) => ({ orgId, projectedLosses: [] })),
  projectionImpact: jest.fn(async () => ({ tenantCount: 2, tenants: [] })),
  projectionImpactSummary: jest.fn(async () => ({ tenantCount: 2, byPlan: {} })),
}

describe('MOD-03a: /commercial/entitlements e /admin/commercial/.../entitlements', () => {
  let app: INestApplication
  const saved = { allow: process.env[PLATFORM_ADMIN_USER_IDS_ENV], secret: process.env.JWT_SECRET }

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET
    const module = await Test.createTestingModule({
      imports: [PassportModule, ClsModule.forRoot({ global: true, middleware: { mount: true } })],
      controllers: [CommercialController, AdminCommercialController],
      providers: [
        JwtStrategy,
        { provide: CommercialEntitlementsService, useValue: entitlements },
        { provide: CommercialPolicyService, useValue: {} },
        { provide: ConfigService, useValue: { get: (key: string) => ({ JWT_SECRET: SECRET, NODE_ENV: 'test' } as Record<string, string>)[key] } },
        { provide: PrismaService, useValue: { user: {
          findUnique: async ({ where }: any) => users[where.id] ?? null,
          findFirst: async ({ where }: any) => {
            const u = users[where.id]
            return u && u.orgId === where.orgId && u.active === where.active ? { id: u.id } : null
          },
        } } },
      ],
    }).compile()
    app = module.createNestApplication()
    // Mesmo interceptor global de isolamento registrado no AppModule.
    app.useGlobalInterceptors(new TenantAccessInterceptor(new Reflector()))
    // Mesmas opções do ValidationPipe global de main.ts.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }))
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    if (saved.allow === undefined) delete process.env[PLATFORM_ADMIN_USER_IDS_ENV]
    else process.env[PLATFORM_ADMIN_USER_IDS_ENV] = saved.allow
    if (saved.secret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = saved.secret
  })

  beforeEach(() => {
    jest.clearAllMocks()
    process.env[PLATFORM_ADMIN_USER_IDS_ENV] = 'platform'
  })

  const get = (path: string, u?: U) => {
    const req = request(app.getHttpServer()).get(path)
    return u ? req.set('Authorization', `Bearer ${token(u)}`) : req
  }

  describe('visão da própria organização', () => {
    it('papel autenticado lê só a própria organização, com o próprio papel', async () => {
      await get('/commercial/entitlements', users.staffB).expect(200)
      expect(entitlements.forTenant).toHaveBeenLastCalledWith('org-b', 'STAFF')
      await get('/commercial/entitlements', users.adminA).expect(200)
      expect(entitlements.forTenant).toHaveBeenLastCalledWith('org-a', 'ADMIN')
    })

    it('CONTRACTOR segue a regra existente (mesma de /commercial/context): sem acesso', async () => {
      await get('/commercial/entitlements', users.contractorB).expect(403)
      await get('/commercial/context', users.contractorB).expect(403)
      expect(entitlements.forTenant).not.toHaveBeenCalled()
    })

    it('isolamento: outra organização por query ou cabeçalho é recusada', async () => {
      await get('/commercial/entitlements?orgId=org-a', users.staffB).expect(403)
      await get('/commercial/entitlements', users.staffB).set('x-org-id', 'org-a').expect(403)
      expect(entitlements.forTenant).not.toHaveBeenCalled()
    })

    it('anônimo e token forjado não acessam', async () => {
      await get('/commercial/entitlements').expect(401)
      await request(app.getHttpServer()).get('/commercial/entitlements')
        .set('Authorization', `Bearer ${new JwtService({ secret: 'attacker' }).sign({ sub: 'staffB', orgId: 'org-a', role: 'ADMIN', sessionVersion: 0 })}`)
        .expect(401)
      expect(entitlements.forTenant).not.toHaveBeenCalled()
    })

    it('a organização vem da sessão persistida, não da reivindicação do token', async () => {
      const forged = jwt.sign({ sub: 'staffB', orgId: 'org-a', role: 'ADMIN', personId: 'person-staffB', sessionVersion: 0 })
      const res = await request(app.getHttpServer()).get('/commercial/entitlements').set('Authorization', `Bearer ${forged}`)
      if (res.status === 200) expect(entitlements.forTenant).toHaveBeenLastCalledWith('org-b', 'STAFF')
      else expect([401, 403]).toContain(res.status)
    })
  })

  describe('visão da plataforma (projeção e impacto)', () => {
    it('operador da plataforma lê qualquer organização e o impacto', async () => {
      await get('/admin/commercial/tenants/org-b/entitlements', users.platform).expect(200)
      expect(entitlements.resolveForPlatform).toHaveBeenCalledWith('org-b')
      await get('/admin/commercial/entitlements/impact', users.platform).expect(200)
      expect(entitlements.projectionImpact).toHaveBeenCalledWith({ limit: undefined, cursor: undefined })
      await get('/admin/commercial/entitlements/impact/summary', users.platform).expect(200)
      expect(entitlements.projectionImpactSummary).toHaveBeenCalled()
    })

    it('impacto paginado: limite e cursor validados', async () => {
      await get('/admin/commercial/entitlements/impact?limit=50&cursor=org-b', users.platform).expect(200)
      expect(entitlements.projectionImpact).toHaveBeenLastCalledWith({ limit: 50, cursor: 'org-b' })
      for (const query of ['limit=0', 'limit=501', 'limit=abc', `cursor=${'x'.repeat(65)}`, 'outro=1']) {
        await get(`/admin/commercial/entitlements/impact?${query}`, users.platform).expect(400)
      }
      expect(entitlements.projectionImpact).toHaveBeenCalledTimes(1)
    })

    it('ADMIN de organização e outros papéis não veem projeção de ninguém, nem da própria organização', async () => {
      await get('/admin/commercial/tenants/org-a/entitlements', users.adminA).expect(403)
      await get('/admin/commercial/tenants/org-a/entitlements', users.staffB).expect(403)
      await get('/admin/commercial/entitlements/impact', users.adminA).expect(403)
      await get('/admin/commercial/entitlements/impact').expect(401)
      await get('/admin/commercial/entitlements/impact/summary', users.adminA).expect(403)
      await get('/admin/commercial/entitlements/impact/summary', users.staffB).expect(403)
      await get('/admin/commercial/entitlements/impact/summary').expect(401)
      expect(entitlements.resolveForPlatform).not.toHaveBeenCalled()
      expect(entitlements.projectionImpact).not.toHaveBeenCalled()
      expect(entitlements.projectionImpactSummary).not.toHaveBeenCalled()
    })

    it('lista vazia de operadores bloqueia a plataforma inteira', async () => {
      process.env[PLATFORM_ADMIN_USER_IDS_ENV] = ''
      await get('/admin/commercial/entitlements/impact', users.platform).expect(403)
      await get('/admin/commercial/entitlements/impact/summary', users.platform).expect(403)
    })
  })
})
