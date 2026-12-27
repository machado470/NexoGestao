import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import { RetentionReportService } from '../../src/organization-settings/retention-report.service'
import { describeRealIntegration } from './infra-guards'

/** TL-02 — o relatório conta certo, uma vez só cada registro, só da própria empresa, e o banco o impede de gravar. */
describeRealIntegration('Relatório de retenção (PostgreSQL)', () => {
  jest.setTimeout(60_000)
  const db = new PrismaClient()
  const [orgId, other] = [randomUUID(), randomUUID()]
  const now = new Date('2026-12-27T12:00:00Z')
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000)
  const event = (org: string, action: string, days: number, extra: Record<string, unknown> = {}) => ({ orgId: org, action, createdAt: ago(days), ...extra })
  const run = (eventType: string | null, days: number) => event(orgId, 'EXECUTION_EVENT', days, { metadata: eventType ? { eventType } : { x: 1 } })

  beforeAll(async () => {
    for (const id of [orgId, other]) await db.organization.create({ data: { id, name: 'Retenção', slug: `ret-${id}` } })
    const customer = await db.customer.create({ data: { orgId, name: 'C', phone: '+5511999990000' } })
    const charge = await db.charge.create({ data: { orgId, customerId: customer.id, amountCents: 1000, dueDate: ago(900) } })
    await db.timelineEvent.createMany({ data: [
      event(orgId, 'CUSTOMER_UPDATED', 800), event(orgId, 'CUSTOMER_UPDATED', 100), event(orgId, 'CUSTOMER_CREATED', 1),
      event(orgId, 'CUSTOMER_UPDATED', 800, { chargeId: charge.id }), event(orgId, 'PAYMENT_RECEIVED', 800),
      event(orgId, 'OPERATIONAL_STATE_CHANGED', 800), event(orgId, 'EVENTO_NOVO', 800),
      run('EXECUTION_BLOCKED', 100), run('EXECUTION_BLOCKED', 1), run('EXECUTION_STARTED', 800), run(null, 800),
      event(orgId, 'EXECUTION_BLOCKED', 800),
      event(other, 'CUSTOMER_UPDATED', 800),
    ] })
    const user = await db.user.create({ data: { orgId, email: `${randomUUID()}@teste.invalid`, role: 'ADMIN' } })
    const user2 = await db.user.create({ data: { orgId, email: `${randomUUID()}@teste.invalid`, role: 'STAFF' } })
    await db.notification.create({ data: { orgId, eventKey: 'k', payloadHash: 'h', type: 'T', title: 't', message: 'm', severity: 'INFO', source: 's', occurredAt: ago(400), recipients: { create: [
      // Antiga, mas lida ontem: ainda não vence.
      { userId: user.id, createdAt: ago(400), readAt: ago(1) },
      { userId: user2.id, createdAt: ago(400), readAt: ago(200) },
    ] } } })
    const endpoint = await db.webhookEndpoint.create({ data: { orgId, url: 'https://exemplo.invalid', secret: 's', events: [] } })
    await db.webhookDelivery.createMany({ data: (['PENDING', 'SUCCESS'] as const).map((status) => ({ endpointId: endpoint.id, eventType: 'e', payload: {}, status, createdAt: ago(200) })) })
    await db.idempotencyRecord.createMany({ data: [['DEMO_BOOTSTRAP', 'COMPLETED'], ['customers.create', 'PROCESSING'], ['customers.create', 'COMPLETED'], ['finance.pay_charge', 'COMPLETED']].map(([scope, status], i) => ({ orgId, scope, key: `k${i}`, payloadHash: 'h', status, createdAt: ago(60), updatedAt: ago(60) })) })
  })
  afterAll(async () => {
    const where = { orgId: { in: [orgId, other] } }
    await db.timelineEvent.deleteMany({ where })
    await db.charge.deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.idempotencyRecord.deleteMany({ where })
    await db.webhookDelivery.deleteMany({ where: { endpoint: where } })
    await db.webhookEndpoint.deleteMany({ where })
    await db.notification.deleteMany({ where })
    await db.user.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: where.orgId } })
    await db.$disconnect()
  })

  it('classifica cada evento uma única vez e nunca torna elegível o que é protegido', async () => {
    const report = await new RetentionReportService(db as any).report(orgId, now)
    const of = (key: string) => { const { total, eligible } = report.categories.find((c) => c.key === key)!; return { total, eligible } }
    expect(of('timeline')).toEqual({ total: 3, eligible: 1 })
    expect(of('timeline-evidence')).toEqual({ total: 2, eligible: null })
    expect(of('timeline-state')).toEqual({ total: 2, eligible: null })
    expect(of('timeline-unclassified')).toEqual({ total: 2, eligible: null })
    expect(report.categories.find((c) => c.key === 'timeline-unclassified')!.note).toContain('EVENTO_NOVO')
    expect(of('execution-blocked')).toEqual({ total: 3, eligible: 2 })
    const timelineSum = report.categories.filter((c) => c.key.startsWith('timeline') || c.key === 'execution-blocked').reduce((sum, c) => sum + c.total, 0)
    expect(timelineSum).toBe(await db.timelineEvent.count({ where: { orgId } }))
    expect(of('notifications')).toEqual({ total: 2, eligible: 1 })
    expect(of('webhook-deliveries')).toEqual({ total: 2, eligible: 1 })
    expect(of('idempotency')).toEqual({ total: 4, eligible: 1 })
    expect(report.planWindows.map((w) => w.outside)).toEqual([2, 2, 2, 1])
    for (const c of report.categories) expect(c.eligible ?? 0).toBeLessThanOrEqual(c.total)
  })

  it('conta só a própria empresa', async () => {
    const report = await new RetentionReportService(db as any).report(other, now)
    expect(report.totals).toEqual({ records: 1, eligible: 1 })
  })

  it('o banco recusa gravação na transação do relatório e cliques repetidos fazem uma leitura só', async () => {
    let writeError: unknown
    const spy = { $transaction: jest.fn((fn: any, options: any) => db.$transaction(async (tx) => {
      const result = await fn(tx)
      await tx.timelineEvent.deleteMany({ where: { orgId } }).catch((error) => { writeError = error; throw error })
      return result
    }, options)) }
    const service = new RetentionReportService(spy as any)
    const outcomes = await Promise.allSettled([service.report(orgId, now), service.report(orgId, now)])
    expect(spy.$transaction).toHaveBeenCalledTimes(1)
    expect(outcomes.map((o) => o.status)).toEqual(['rejected', 'rejected'])
    expect(String(writeError)).toContain('read-only transaction')
    expect(await db.timelineEvent.count({ where: { orgId } })).toBe(12)
  })
})
