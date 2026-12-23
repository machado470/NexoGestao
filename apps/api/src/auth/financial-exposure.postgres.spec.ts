import { NotFoundException } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { CustomersController } from '../customers/customers.controller'
import { CustomersService } from '../customers/customers.service'
import { CustomersOperationalSummaryService } from '../customers/customers-operational-summary.service'
import { RiskController } from '../risk/risk.controller'
import { RiskService } from '../risk/risk.service'
import { ServiceOrdersController } from '../service-orders/service-orders.controller'
import { ServiceOrderReadService } from '../service-orders/service-order-read.service'
import { TimelineController } from '../timeline/timeline.controller'
import { TimelineService } from '../timeline/timeline.service'

/**
 * §37 — exposição de valores financeiros entre papéis e empresas (G7 / AUD-36), PostgreSQL real e dados fictícios.
 * Regra já decidida (§34, `finance-roles.ts`): STAFF, VIEWER e CONTRACTOR nunca recebem valores; listas de cobranças são
 * dado financeiro. Os controladores reais são chamados com cada papel; para quem não lê o Financeiro nenhum número fica
 * em chaves `*Cents` (exceto o preço da própria O.S., dado comercial que a equipe edita), e nenhuma resposta traz dados
 * de outra empresa.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
const READERS = ['ADMIN', 'MANAGER']
const OTHERS = ['STAFF', 'VIEWER', 'CONTRACTOR', '', 'OPERADOR', 'FINANCEIRO']

/** Paths of every numeric value under a `*Cents` key (or an amount risk factor), skipping the allowed paths. */
function amountPaths(value: unknown, allowed: RegExp[] = [], path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => amountPaths(v, allowed, `${path}[${i}]`))
  if (!value || typeof value !== 'object' || value instanceof Date) return []
  const rec = value as Record<string, unknown>
  const out: string[] = []
  for (const [k, v] of Object.entries(rec)) {
    const p = `${path}.${k}`
    const amountFactor = rec.code === 'HIGH_OVERDUE_AMOUNT' && (k === 'value' || k === 'threshold')
    if ((/cents$/i.test(k) || amountFactor) && typeof v === 'number' && !allowed.some((a) => a.test(p))) out.push(p)
    else out.push(...amountPaths(v, allowed, p))
  }
  return out
}

;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Financial exposure by role and organization (§37)', () => {
  jest.setTimeout(60000)
  let db: PrismaClient
  let customers: CustomersController, risk: RiskController, orders: ServiceOrdersController, timeline: TimelineController
  const org = uuid(), foreign = uuid()
  const s: Record<string, any> = {}
  const user = (role: string) => ({ role, orgId: org, userId: uuid() })

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Exposição §37 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    const past = new Date(Date.now() - 20 * 86400_000)
    for (const [key, orgId] of [['own', org], ['foreign', foreign]] as const) {
      const customer = await db.customer.create({ data: { orgId, name: `Cliente fictício §37 ${key}`, phone: '1191' + Math.floor(Math.random() * 1e7) } })
      const order = await db.serviceOrder.create({ data: { orgId, customerId: customer.id, title: 'Serviço fictício', status: 'DONE', amountCents: 250_000 } })
      // Overdue above the risk threshold (R$ 1.000,00), a paid one, and a timeline event that carries an amount.
      await db.charge.create({ data: { orgId, customerId: customer.id, serviceOrderId: order.id, amountCents: 150_000, dueDate: past, status: 'OVERDUE' } })
      const paid = await db.charge.create({ data: { orgId, customerId: customer.id, amountCents: 40_000, dueDate: past, status: 'PAID', paidAt: past } })
      await db.payment.create({ data: { orgId, chargeId: paid.id, amountCents: 40_000, method: 'PIX', paidAt: past } })
      await db.timelineEvent.create({ data: { orgId, customerId: customer.id, action: 'PAYMENT_RECEIVED', description: 'Pagamento fictício', metadata: { amountCents: 40_000, totals: { netCents: 40_000 }, customerId: customer.id } } })
      s[key] = { customer, order }
    }
    const noop = { log: jest.fn(async () => undefined) } as any
    const customersService = new CustomersService(db as any, noop, noop, noop, noop, noop, noop)
    customers = new CustomersController(customersService, {} as any, new CustomersOperationalSummaryService(db as any), {} as any)
    risk = new RiskController(new RiskService(db as any, {} as any, noop))
    orders = new ServiceOrdersController(new ServiceOrderReadService(db as any) as any, {} as any, {} as any)
    timeline = new TimelineController(new TimelineService(db as any, {} as any, {} as any))
  })
  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['timelineEvent', 'financialReceiptEntry', 'payment', 'charge', 'serviceOrder', 'customer']) await (db as any)[model].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('G7: the customer workspace carries charges, total spent and timeline amounts only for ADMIN/MANAGER', async () => {
    for (const role of READERS) {
      const ws: any = await customers.workspace(org, user(role), s.own.customer.id)
      expect(ws.charges).toHaveLength(2)
      expect(ws.totalSpentCents).toBe(40_000)
      expect(ws.spending).toBeDefined()
      expect(ws.financialDataRestricted).toBeUndefined()
      expect(ws.timeline[0].metadata.amountCents).toBe(40_000)
    }
    for (const role of OTHERS) {
      const ws: any = await customers.workspace(org, user(role), s.own.customer.id)
      expect(ws).toMatchObject({ charges: [], totalSpentCents: null, financialDataRestricted: true })
      expect(ws.spending).toBeUndefined()
      expect(ws.timeline).toHaveLength(1) // the event is still visible…
      expect(ws.timeline[0].metadata).toMatchObject({ amountCents: null, totals: { netCents: null } }) // …without amounts
      // Only the service order price (commercial data the team edits) keeps a number.
      expect(amountPaths(ws, [/^\$\.serviceOrders\[\d+\]\.amountCents$/])).toEqual([])
      expect(ws.serviceOrders[0].amountCents).toBe(250_000)
    }
  })

  it('G7: another organization customer is never readable (404), whatever the role', async () => {
    for (const role of [...READERS, ...OTHERS]) {
      await expect(customers.workspace(org, user(role), s.foreign.customer.id)).rejects.toBeInstanceOf(NotFoundException)
    }
  })

  it('operational summary and customer risk drop the overdue amount outside ADMIN/MANAGER, keeping the risk itself', async () => {
    const full: any = await customers.operationalSummaryForPortfolio(org, user('ADMIN'))
    const item = full.customers.find((c: any) => c.customerId === s.own.customer.id)
    expect(item.factors.overdueAmountCents).toBe(150_000)
    expect(item.breakdown.find((b: any) => b.code === 'HIGH_OVERDUE_AMOUNT')).toMatchObject({ value: 150_000, threshold: 100_000 })
    expect(full.customers.some((c: any) => c.customerId === s.foreign.customer.id)).toBe(false)
    for (const role of OTHERS) {
      const summary: any = await customers.operationalSummaryForPortfolio(org, user(role))
      const redacted = summary.customers.find((c: any) => c.customerId === s.own.customer.id)
      expect(summary.financialDataRestricted).toBe(true)
      expect(redacted).toMatchObject({ riskScore: item.riskScore, riskState: item.riskState, priority: item.priority, contributors: item.contributors })
      expect(redacted.factors.overdueAmountCents).toBeNull()
      expect(amountPaths(summary)).toEqual([])
      const page: any = await customers.operationalSummaryPage(org, user(role), { customerIds: [s.own.customer.id] } as any)
      expect(amountPaths(page)).toEqual([])
      const r: any = await risk.getCustomerRisk({ user: user(role) }, s.own.customer.id)
      expect(r.score).toBe(item.riskScore)
      expect(amountPaths(r)).toEqual([])
    }
    const adminRisk: any = await risk.getCustomerRisk({ user: user('MANAGER') }, s.own.customer.id)
    expect(adminRisk.factors.overdueAmountCents).toBe(150_000)
    // Another organization's customer, asked from this one, reads nothing of theirs.
    await expect(risk.getCustomerRisk({ user: user('ADMIN') }, s.foreign.customer.id)).rejects.toBeInstanceOf(NotFoundException)
  })

  it('service orders keep the charge status (workflow) and drop the charge amount outside ADMIN/MANAGER', async () => {
    for (const role of READERS) {
      const one: any = await orders.get(org, user(role), s.own.order.id)
      expect(one.financialSummary).toMatchObject({ hasCharge: true, chargeStatus: 'OVERDUE', chargeAmountCents: 150_000 })
    }
    for (const role of OTHERS) {
      const one: any = await orders.get(org, user(role), s.own.order.id)
      expect(one.financialSummary).toMatchObject({ hasCharge: true, chargeStatus: 'OVERDUE', chargeAmountCents: null })
      const page: any = await orders.list(org, user(role), { customerId: s.own.customer.id })
      expect(page.data).toHaveLength(1)
      expect(amountPaths(page, [/\.amountCents$/])).toEqual([])
      expect(page.data[0].financialSummary.chargeAmountCents).toBeNull()
    }
    await expect(orders.get(org, user('ADMIN'), s.foreign.order.id)).rejects.toBeInstanceOf(NotFoundException)
  })

  it('timeline (§36, G6) stays consistent with the workspace: same event, no amount outside ADMIN/MANAGER', async () => {
    for (const role of OTHERS) {
      const { data: events }: any = await (timeline as any).listByCustomer(org, user(role), s.own.customer.id)
      expect(events).toHaveLength(1)
      expect(amountPaths(events)).toEqual([])
    }
  })
})
