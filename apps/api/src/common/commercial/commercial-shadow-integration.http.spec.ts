/**
 * Lote I — ensaio da integração gradual do MOD-03b por HTTP, **só neste teste**: a guarda é registrada
 * como `APP_INTERCEPTOR` num app de teste, junto com o RBAC e o filtro global reais. Na aplicação ela
 * está registrada desde o Lote J (I-1) com o estágio `off`; a aplicação completa é ensaiada em
 * `test/integration/commercial-guard-i1.integration.spec.ts`.
 *
 * Prova, estágio por estágio, o que acontecerá em cada etapa do roteiro de ativação:
 * off (nenhuma leitura de direitos), shadow (passa e registra), enforce (403 com contrato),
 * RBAC antes do comercial, legado protegido e rollback imediato.
 */
import { Controller, Get, INestApplication, UnauthorizedException, UseGuards } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { Roles } from '../../auth/decorators/roles.decorator'
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard'
import { RolesGuard } from '../../auth/guards/roles.guard'
import { ApiExceptionFilter } from '../http/api-exception.filter'
import { getCommercialCatalog, type TraditionalPlanCode } from './commercial-catalog'
import { COMMERCIAL_MODULE_DENIAL_CODE } from './commercial-access-decision'
import { LEGACY_FULL_ACCESS, MODULAR_ENFORCED, resolveEntitlements, type CommercialEnforcementStage } from './commercial-entitlements'
import { CommercialEntitlementsService } from './commercial-entitlements.service'
import { COMMERCIAL_ENFORCEMENT_STAGE_TOKEN, COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER, CommercialModuleInterceptor } from './commercial-module.interceptor'
import { CommercialShadowRecorder } from './commercial-shadow-recorder'

@Controller('finance/charges/stats')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'MANAGER')
class FinanceStatsController {
  static calls = 0
  @Get() stats() {
    FinanceStatsController.calls += 1
    return { ok: true }
  }
}

@Controller('customers')
@UseGuards(JwtAuthGuard, RolesGuard)
class CustomersController {
  @Get() list() {
    return { ok: true }
  }
}

const USERS: Record<string, { userId: string; orgId: string; role: string }> = {
  admin: { userId: 'u-admin', orgId: 'org-a', role: 'ADMIN' },
  viewer: { userId: 'u-viewer', orgId: 'org-a', role: 'VIEWER' },
}

const tenant = { plan: 'FREE' as TraditionalPlanCode, policy: MODULAR_ENFORCED as string }
const resolve = jest.fn(async () =>
  resolveEntitlements({
    catalog: getCommercialCatalog(), planCode: tenant.plan, planDisplayName: tenant.plan, subscription: null, capabilities: {}, limits: {}, overrides: [],
    policy: { key: tenant.policy, migrationKey: 'LOTE-I/http', source: 'snapshot' },
  }),
)

async function appFor(stage: CommercialEnforcementStage) {
  const module = await Test.createTestingModule({
    controllers: [FinanceStatsController, CustomersController],
    providers: [
      RolesGuard,
      CommercialShadowRecorder,
      { provide: CommercialEntitlementsService, useValue: { resolve } },
      { provide: COMMERCIAL_ENFORCEMENT_STAGE_TOKEN, useValue: stage },
      CommercialModuleInterceptor,
      COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER,
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({
      canActivate: (context: any) => {
        const req = context.switchToHttp().getRequest()
        const user = USERS[req.headers['x-test-user']]
        if (!user) throw new UnauthorizedException()
        req.user = { sub: user.userId, ...user }
        return true
      },
    })
    .compile()
  const app = module.createNestApplication({ logger: false })
  app.useGlobalFilters(new ApiExceptionFilter())
  await app.init()
  const recorder = app.get(CommercialShadowRecorder)
  jest.spyOn((recorder as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined)
  return { app, recorder }
}

describe('Lote I: ensaio HTTP da integração gradual do MOD-03b (só no teste)', () => {
  let app: INestApplication
  const get = (path: string, user?: string) => {
    const req = request(app.getHttpServer()).get(path)
    return user ? req.set('x-test-user', user) : req
  }

  beforeEach(() => {
    resolve.mockClear()
    FinanceStatsController.calls = 0
    tenant.plan = 'FREE'
    tenant.policy = MODULAR_ENFORCED
  })
  afterEach(async () => app?.close())

  it('etapa 0/1 com estágio off: tudo passa e nenhum direito é lido', async () => {
    ;({ app } = await appFor('off'))
    await get('/finance/charges/stats', 'admin').expect(200)
    await get('/customers', 'admin').expect(200)
    expect(resolve).not.toHaveBeenCalled()
  })

  it('sombra: a rota executa, a recusa projetada é registrada e a resposta não muda', async () => {
    let recorder: CommercialShadowRecorder
    ;({ app, recorder } = await appFor('shadow'))
    const res = await get('/finance/charges/stats', 'admin').expect(200)
    expect(res.body).toEqual({ ok: true })
    expect(FinanceStatsController.calls).toBe(1)
    expect(recorder.snapshot()).toMatchObject({ evaluated: 1, wouldDeny: 1, denied: 0 })
  })

  it('aplicação: 403 com o contrato comercial, handler não executa', async () => {
    ;({ app } = await appFor('enforce'))
    const res = await get('/finance/charges/stats', 'admin').expect(403)
    expect(res.body).toMatchObject({ success: false, code: COMMERCIAL_MODULE_DENIAL_CODE, details: { module: 'financeiro', missing: ['financeiro'], upgradePath: '/billing' } })
    expect(FinanceStatsController.calls).toBe(0)
  })

  it('RBAC decide antes: papel sem permissão recebe a recusa de papel, sem leitura de direitos', async () => {
    ;({ app } = await appFor('enforce'))
    const res = await get('/finance/charges/stats', 'viewer').expect(403)
    expect(res.body.code).not.toBe(COMMERCIAL_MODULE_DENIAL_CODE)
    expect(res.body.details).toBeUndefined()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('sem sessão: 401, sem leitura de direitos; Core nunca consulta direitos', async () => {
    ;({ app } = await appFor('enforce'))
    await get('/finance/charges/stats').expect(401)
    await get('/customers', 'admin').expect(200)
    expect(resolve).not.toHaveBeenCalled()
  })

  it('legado protegido e plano com o módulo passam em enforce', async () => {
    ;({ app } = await appFor('enforce'))
    tenant.policy = LEGACY_FULL_ACCESS
    await get('/finance/charges/stats', 'admin').expect(200)
    tenant.policy = MODULAR_ENFORCED
    tenant.plan = 'STARTER'
    await get('/finance/charges/stats', 'admin').expect(200)
  })

  it('rollback de uma organização vale na requisição seguinte (direitos lidos a cada requisição)', async () => {
    ;({ app } = await appFor('enforce'))
    await get('/finance/charges/stats', 'admin').expect(403)
    tenant.policy = LEGACY_FULL_ACCESS // POLICY_ROLLBACK
    await get('/finance/charges/stats', 'admin').expect(200)
  })

  it('falha ao ler direitos nunca bloqueia, mesmo em enforce', async () => {
    let recorder: CommercialShadowRecorder
    ;({ app, recorder } = await appFor('enforce'))
    jest.spyOn((recorder as unknown as { logger: { error: () => void } }).logger, 'error').mockImplementation(() => undefined)
    resolve.mockRejectedValueOnce(new Error('db down'))
    await get('/finance/charges/stats', 'admin').expect(200)
    expect(recorder.snapshot().resolutionFailures).toBe(1)
  })
})
