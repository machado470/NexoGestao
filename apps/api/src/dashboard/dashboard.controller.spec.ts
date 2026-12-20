import { CanActivate, ExecutionContext, INestApplication, UnauthorizedException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { DashboardController } from './dashboard.controller'
import { DashboardService } from './dashboard.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { PrismaService } from '../prisma/prisma.service'

class TestJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest()
    const role = req.headers['x-test-role']
    if (!role) throw new UnauthorizedException()
    req.user = {
      sub: req.headers['x-test-active'] === 'false' ? 'inactive-user' : 'active-user',
      role,
      orgId: 'org-a',
    }
    return true
  }
}

const roles = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER']

describe('DashboardController read authorization', () => {
  let app: INestApplication
  const dashboard = {
    getMetrics: jest.fn().mockResolvedValue({ ok: true }),
    getAlerts: jest.fn().mockResolvedValue({ ok: true }),
    getHistory: jest.fn().mockResolvedValue([]),
    getExecutivePipeline: jest.fn().mockResolvedValue({ generatedAt: new Date().toISOString(), stages: [] }),
  }
  const prisma = {
    user: {
      findFirst: jest.fn(({ where }) => Promise.resolve(where.id === 'active-user' ? { id: where.id } : null)),
    },
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [
        RolesGuard,
        ActiveUserGuard,
        { provide: DashboardService, useValue: dashboard },
        { provide: PrismaService, useValue: prisma },
      ],
    })
      .overrideGuard(JwtAuthGuard).useClass(TestJwtGuard)
      .compile()
    app = module.createNestApplication()
    await app.init()
  })

  afterEach(() => jest.clearAllMocks())
  afterAll(() => app.close())

  it.each(roles)('limita histórico financeiro conforme o papel %s e usa a empresa da sessão', async (role) => {
    await request(app.getHttpServer()).get('/dashboard/history?days=60&orgId=org-b').set('x-test-role', role).expect(200)
    expect(dashboard.getHistory).toHaveBeenCalledWith('org-a', 60, ['ADMIN', 'MANAGER'].includes(role))
  })

  it('rejeita histórico sem sessão, com usuário inativo ou período fora das opções', async () => {
    await request(app.getHttpServer()).get('/dashboard/history').expect(401)
    await request(app.getHttpServer()).get('/dashboard/history').set('x-test-role', 'ADMIN').set('x-test-active', 'false').expect(403)
    await request(app.getHttpServer()).get('/dashboard/history?days=365').set('x-test-role', 'ADMIN').expect(400)
    expect(dashboard.getHistory).not.toHaveBeenCalled()
  })

  it.each(['/dashboard/metrics', '/dashboard/alerts', '/dashboard/executive-pipeline'])('%s rejeita visitante sem chamar o service', async (path) => {
    await request(app.getHttpServer()).get(path).expect(401)
    expect(dashboard.getMetrics).not.toHaveBeenCalled()
    expect(dashboard.getAlerts).not.toHaveBeenCalled()
    expect(dashboard.getExecutivePipeline).not.toHaveBeenCalled()
  })

  it.each(['/dashboard/metrics', '/dashboard/alerts', '/dashboard/executive-pipeline'])('%s rejeita role desconhecida e usuário inativo', async (path) => {
    await request(app.getHttpServer()).get(path).set('x-test-role', 'UNKNOWN').expect(403)
    await request(app.getHttpServer()).get(path).set('x-test-role', 'ADMIN').set('x-test-active', 'false').expect(403)
    expect(dashboard.getMetrics).not.toHaveBeenCalled()
    expect(dashboard.getAlerts).not.toHaveBeenCalled()
    expect(dashboard.getExecutivePipeline).not.toHaveBeenCalled()
  })

  it.each(roles)('permite %s nas duas leituras e ignora orgId do navegador', async (role) => {
    await request(app.getHttpServer()).get('/dashboard/metrics?orgId=org-b').set('x-test-role', role).expect(200)
    await request(app.getHttpServer()).get('/dashboard/alerts?orgId=org-b').set('x-test-role', role).expect(200)
    await request(app.getHttpServer()).get('/dashboard/executive-pipeline?orgId=org-b&state=done').set('x-test-role', role).expect(200)
    expect(dashboard.getMetrics).toHaveBeenCalledWith('org-a')
    expect(dashboard.getAlerts).toHaveBeenCalledWith('org-a')
    expect(dashboard.getExecutivePipeline).toHaveBeenCalledWith('org-a')
    expect(dashboard.getMetrics).not.toHaveBeenCalledWith('org-b')
    expect(dashboard.getAlerts).not.toHaveBeenCalledWith('org-b')
    expect(dashboard.getExecutivePipeline).not.toHaveBeenCalledWith('org-b')
  })

  // §34 — CONTRACTOR and the former aliases have no access; STAFF/VIEWER get no amounts.
  it.each(['CONTRACTOR', 'OPERADOR', 'FINANCEIRO'])('recusa %s em todas as leituras do painel', async (role) => {
    for (const path of ['/dashboard/metrics', '/dashboard/alerts', '/dashboard/executive-pipeline', '/dashboard/history', '/dashboard/revenue'])
      await request(app.getHttpServer()).get(path).set('x-test-role', role).expect(403)
    expect(dashboard.getMetrics).not.toHaveBeenCalled()
  })

  it.each([['ADMIN', true], ['MANAGER', true], ['STAFF', false], ['VIEWER', false]])('valores financeiros para %s: %s', async (role, finance) => {
    dashboard.getMetrics.mockResolvedValueOnce({
      totalCustomers: 3, weeklyRevenueInCents: 5000, netWeeklyRevenueInCents: 4000, paidRevenueInCents: 9000, chargesGenerated: 2, paymentsReceivedCount: 1,
      comparison: { revenueReceivedPct: 10, completedServiceOrdersPct: 5, overdueChargesPct: 1, failedMessagesPct: 0 },
      whatsappSignals: { failedMessages: 1, customersNoResponse: 0, ignoredCharges: 2 },
      financialAuthority: { source: 'LEDGER', currency: 'BRL', reconciled: true, otherCurrencies: [] },
    })
    dashboard.getAlerts.mockResolvedValueOnce({
      operationalQueue: [{ id: 'c1', type: 'OVERDUE_CHARGE', chargeId: 'c1', amountCents: 700 }, { id: 'so1', type: 'OVERDUE_SERVICE_ORDER', serviceOrderId: 'so1' }],
      operationalQueueTotals: { OVERDUE_SERVICE_ORDER: 1, OVERDUE_CHARGE: 1, FAILED_MESSAGE: 0, CUSTOMER_AWAITING_RESPONSE: 0, UNCONFIRMED_APPOINTMENT: 0 },
      overdueOrders: { count: 1, items: [] }, overdueCharges: { count: 1, totalAmountCents: 700, items: [] },
      todayServices: { count: 0, items: [] }, customersWithPending: { count: 1, items: [] }, doneOrdersWithoutCharge: { count: 1, totalAmountCents: 300, items: [] },
    })
    const metrics = (await request(app.getHttpServer()).get('/dashboard/metrics').set('x-test-role', role as string).expect(200)).body
    const alerts = (await request(app.getHttpServer()).get('/dashboard/alerts?totals=1').set('x-test-role', role as string).expect(200)).body
    // A Web anterior não pede e recusa campo desconhecido.
    expect((await request(app.getHttpServer()).get('/dashboard/alerts').set('x-test-role', role as string).expect(200)).body).not.toHaveProperty('operationalQueueTotals')
    if (finance) {
      expect(metrics).toMatchObject({ weeklyRevenueInCents: 5000, financialAuthority: { source: 'LEDGER' } })
      expect(alerts.overdueCharges.totalAmountCents).toBe(700)
      expect(metrics.financialDataRestricted).toBeUndefined()
    } else {
      expect(metrics).toMatchObject({ totalCustomers: 3, weeklyRevenueInCents: null, netWeeklyRevenueInCents: null, paidRevenueInCents: null, chargesGenerated: null, financialDataRestricted: true })
      expect(metrics.comparison).toEqual({ revenueReceivedPct: null, completedServiceOrdersPct: 5, overdueChargesPct: null, failedMessagesPct: 0 })
      expect(metrics.whatsappSignals).toEqual({ failedMessages: 1, customersNoResponse: 0, ignoredCharges: null })
      expect(metrics.financialAuthority).toBeUndefined()
      expect(alerts).toMatchObject({ overdueCharges: null, customersWithPending: null, doneOrdersWithoutCharge: null, overdueOrders: { count: 1 }, financialDataRestricted: true })
      expect(alerts.operationalQueue.map((i: any) => i.type)).toEqual(['OVERDUE_SERVICE_ORDER'])
      expect(alerts.operationalQueueTotals).toEqual({ OVERDUE_SERVICE_ORDER: 1, FAILED_MESSAGE: 0, CUSTOMER_AWAITING_RESPONSE: 0, UNCONFIRMED_APPOINTMENT: 0 })
      expect(JSON.stringify({ metrics, alerts })).not.toMatch(/5000|4000|9000|700|300/)
    }
  })
})
