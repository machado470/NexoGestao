import { BadRequestException, NotFoundException } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { CustomersController } from '../customers/customers.controller'
import { CustomersService } from '../customers/customers.service'
import { CustomersOperationalSummaryService } from '../customers/customers-operational-summary.service'
import { ServiceOrdersController } from '../service-orders/service-orders.controller'
import { ServiceOrderReadService } from '../service-orders/service-order-read.service'
import { NotificationsService } from '../notifications/notifications.service'
import { RiskSnapshotService } from '../risk/risk-snapshot.service'
import { ExceptionsService } from '../exceptions/exceptions.service'
import { CorrectiveActionsService } from '../corrective-actions/corrective-actions.service'
import { FINANCIAL_RISK_CODES, notificationVisibilityWhere, redactChargeSignals, redactCommercialPrices, redactServiceOrderChargeState } from './access-matrix-proposals'

/**
 * §38 — P1, P2 e P6 medidos nos controladores e serviços reais (PostgreSQL de testes, dados fictícios): o que cada papel
 * recebe HOJE e o que receberia com a regra recomendada (contratos de `access-matrix-proposals.ts`, não ativos). Também
 * confirma o isolamento entre empresas das rotas de pessoas que só exigem login (P4).
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'

;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Access matrix P1–P6 on real data (§38)', () => {
  jest.setTimeout(60000)
  let db: PrismaClient
  let customers: CustomersController, orders: ServiceOrdersController, notifications: NotificationsService
  const org = uuid(), foreign = uuid()
  const s: Record<string, any> = {}
  const user = (role: string) => ({ role, orgId: org, userId: uuid() })

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Matriz §38 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    const past = new Date(Date.now() - 20 * 86400_000)
    for (const [key, orgId] of [['own', org], ['foreign', foreign]] as const) {
      const customer = await db.customer.create({ data: { orgId, name: `Cliente fictício §38 ${key}`, phone: '1192' + Math.floor(Math.random() * 1e7) } })
      const order = await db.serviceOrder.create({ data: { orgId, customerId: customer.id, title: 'Serviço fictício', status: 'DONE', amountCents: 250_000 } })
      await db.charge.create({ data: { orgId, customerId: customer.id, serviceOrderId: order.id, amountCents: 150_000, dueDate: past, status: 'OVERDUE' } })
      await db.charge.create({ data: { orgId, customerId: customer.id, amountCents: 30_000, dueDate: past, status: 'OVERDUE' } })
      const person = await db.person.create({ data: { orgId, name: `Pessoa fictícia ${key}`, role: 'TECH' } })
      await db.riskSnapshot.create({ data: { personId: person.id, score: 40, reason: 'fictício' } as any })
      await db.correctiveAction.create({ data: { personId: person.id, reason: 'fictício', status: 'OPEN' } as any })
      await db.personException.create({ data: { personId: person.id, type: 'VACATION', reason: 'fictício', startsAt: past, endsAt: new Date() } })
      s[key] = { customer, order, person }
    }
    s.manager = await db.user.create({ data: { orgId: org, email: `matriz38-${uuid()}@exemplo.invalid`, role: 'ADMIN', active: true } })
    const noop = { log: jest.fn(async () => undefined) } as any
    customers = new CustomersController(new CustomersService(db as any, noop, noop, noop, noop, noop, noop), {} as any, new CustomersOperationalSummaryService(db as any), {} as any)
    orders = new ServiceOrdersController(new ServiceOrderReadService(db as any) as any, {} as any, {} as any)
    notifications = new NotificationsService(db as any, { addJob: jest.fn() } as any, { publish: jest.fn(async () => ({ published: true })) } as any)
  })
  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    const people = { person: { orgId: { in: [org, foreign] } } }
    await db.notification.deleteMany({ where })
    await db.user.deleteMany({ where })
    for (const model of ['riskSnapshot', 'correctiveAction', 'personException']) await (db as any)[model].deleteMany({ where: people })
    for (const model of ['person', 'charge', 'serviceOrder', 'customer']) await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('P1 today: STAFF/VIEWER receive overdue charge counts and the charge state; the proposal removes them and keeps the aggregate', async () => {
    const admin: any = (await customers.operationalSummaryForPortfolio(org, user('ADMIN'))).customers.find((c: any) => c.customerId === s.own.customer.id)
    for (const role of ['STAFF', 'VIEWER']) {
      const today: any = (await customers.operationalSummaryForPortfolio(org, user(role))).customers.find((c: any) => c.customerId === s.own.customer.id)
      expect(today.factors.overdueCharges).toBe(2) // P1: the count is visible today…
      expect(today.contributors).toContain('OVERDUE_CHARGES')
      expect(today.recommendedActionTarget).toBe('FINANCES')
      const proposed: any = redactChargeSignals(today)
      expect(proposed.factors.overdueCharges).toBeNull() // …and not with the recommended rule
      expect(proposed.contributors.filter((c: string) => FINANCIAL_RISK_CODES.has(c))).toEqual([])
      expect(proposed.breakdown.filter((b: any) => FINANCIAL_RISK_CODES.has(b.code))).toEqual([])
      expect(proposed.recommendedActionTarget).toBeNull()
      expect(JSON.stringify(proposed)).not.toMatch(/Cobrança|cobrança/)
      expect(proposed).toMatchObject({ riskScore: admin.riskScore, riskState: admin.riskState, priority: admin.priority })

      const order: any = await orders.get(org, user(role), s.own.order.id)
      expect(order.financialSummary.chargeStatus).toBe('OVERDUE') // today
      const redacted: any = redactServiceOrderChargeState(order)
      expect(redacted.financialSummary).toMatchObject({ hasCharge: true, chargeStatus: null, chargeDueDate: null, chargeId: null })
      expect(redacted.operationalDecision.chargeOverdue).toBeNull()
    }
  })

  it('P2 today: VIEWER receives the service order price; the proposal hides it from VIEWER only', async () => {
    for (const role of ['STAFF', 'VIEWER']) expect(((await orders.get(org, user(role), s.own.order.id)) as any).amountCents).toBe(250_000)
    const viewer: any = redactCommercialPrices(await orders.get(org, user('VIEWER'), s.own.order.id), 'VIEWER')
    expect(viewer).toMatchObject({ amountCents: null, commercialDataRestricted: true })
    const staff: any = redactCommercialPrices(await orders.get(org, user('STAFF'), s.own.order.id), 'STAFF')
    expect(staff.amountCents).toBe(250_000)
  })

  it('P6 today: a financial notification stays readable after the role is downgraded; the proposal hides it without deleting', async () => {
    const report = await notifications.createNotificationNow({
      orgId: org, eventKey: `financial-report:${uuid()}`, type: 'FINANCIAL_REPORT', title: 'Relatório fictício', message: 'Recebido R$ 1.800,00',
      severity: 'INFO', source: 'FINANCE', audience: { kind: 'user', userId: s.manager.id }, occurredAt: new Date(),
    })
    await notifications.createNotificationNow({
      orgId: org, eventKey: `appointment:${uuid()}`, type: 'APPOINTMENT_CONFIRMED', title: 'Agendamento fictício', message: 'Confirmado',
      severity: 'INFO', source: 'APPOINTMENT', audience: { kind: 'user', userId: s.manager.id }, occurredAt: new Date(),
    })
    await db.user.update({ where: { id: s.manager.id }, data: { role: 'STAFF' } }) // downgrade

    const today = await notifications.getNotifications(org, s.manager.id)
    expect(today.items.map((n: any) => n.type).sort()).toEqual(['APPOINTMENT_CONFIRMED', 'FINANCIAL_REPORT']) // P6
    const visible = (role: string) => db.notificationRecipient.findMany({
      where: { userId: s.manager.id, notification: { orgId: org, ...notificationVisibilityWhere(role) } }, include: { notification: true },
    })
    expect((await visible('STAFF')).map((r) => r.notification.type)).toEqual(['APPOINTMENT_CONFIRMED'])
    expect(await db.notification.count({ where: { id: report.id } })).toBe(1) // history preserved
    await db.user.update({ where: { id: s.manager.id }, data: { role: 'MANAGER' } })
    expect((await visible('MANAGER')).map((r) => r.notification.type).sort()).toEqual(['APPOINTMENT_CONFIRMED', 'FINANCIAL_REPORT'])
  })

  it('P4: the login-only people routes never read another organization (isolation holds today)', async () => {
    const snapshots = new RiskSnapshotService(db as any)
    const exceptions = new ExceptionsService(db as any, { log: jest.fn() } as any)
    const correctives = new CorrectiveActionsService(db as any, {} as any, {} as any, {} as any, {} as any, {} as any)
    expect(await snapshots.listByPerson(s.own.person.id, org)).toHaveLength(1)
    expect(await snapshots.listByPerson(s.foreign.person.id, org)).toEqual([])
    expect(await correctives.listByPerson(org, s.own.person.id)).toHaveLength(1)
    expect(await correctives.listByPerson(org, s.foreign.person.id)).toEqual([])
    expect(await exceptions.listForPerson(org, s.own.person.id)).toHaveLength(1)
    await expect(exceptions.listForPerson(org, s.foreign.person.id)).rejects.toBeInstanceOf(BadRequestException)
    // Creating an exception for another organization's person is refused by the service as well.
    await expect(exceptions.create({ orgId: org, personId: s.foreign.person.id, type: 'PAUSE', reason: 'x', startsAt: new Date(), endsAt: new Date(Date.now() + 1000) }))
      .rejects.toBeInstanceOf(BadRequestException)
    await expect(orders.get(org, user('ADMIN'), s.foreign.order.id)).rejects.toBeInstanceOf(NotFoundException)
  })
})
