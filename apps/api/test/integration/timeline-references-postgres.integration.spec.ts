import { Prisma, PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { ExecutionEventsService } from '../../src/execution/execution.events'
import { FinanceService } from '../../src/finance/finance.service'
import { PeopleOperationalSummaryService } from '../../src/people/people-operational-summary.service'
import { recentTimelineIds, TIMELINE_REFERENCES, timelineReferenceExists } from '../../src/timeline/timeline-references'

const describeReal = process.env.RUN_REAL_INTEGRATION === 'true' ? describe : describe.skip

/** TL-06 — as consultas otimizadas devolvem o mesmo que as antigas, por empresa e usando o índice. */
describeReal('Timeline: vínculos no JSON e últimos registros (PostgreSQL real)', () => {
  const db = new PrismaClient()
  const org = `tl06-${randomUUID()}`, other = `tl06-${randomUUID()}`
  const c1 = randomUUID(), c2 = randomUUID(), so = randomUUID()
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000)
  const add = (orgId: string, action: string, minutes: number, extra: object = {}) =>
    db.timelineEvent.create({ data: { orgId, action, createdAt: at(minutes), ...extra } as any })

  beforeAll(async () => {
    for (const id of [org, other]) {
      await db.organization.create({ data: { id, name: id, slug: id } })
    }
    for (const id of [c1, c2]) await db.customer.create({ data: { id, orgId: org, name: id, phone: id.slice(0, 12) } })
    await db.serviceOrder.create({ data: { id: so, orgId: org, customerId: c1, title: 'x' } })
  })
  afterAll(async () => {
    for (const orgId of [org, other]) {
      for (const model of ['timelineEvent', 'whatsAppMessage', 'charge', 'serviceOrder', 'customer', 'person'] as const) await (db[model] as any).deleteMany({ where: { orgId } })
      await db.organization.delete({ where: { id: orgId } })
    }
    await db.$disconnect()
  })

  it('devolve o mesmo que a consulta antiga, sem repetir evento nem misturar empresas', async () => {
    await add(org, 'A', 1, { customerId: c1, metadata: { customerId: c1 } })
    await add(org, 'B', 2, { metadata: { customerId: c1 } })
    await add(org, 'C', 3, { metadata: { entityId: c1, customerId: null } })
    await add(org, 'D', 4, { customerId: c2, metadata: { customerId: c1 } })
    await add(org, 'E', 5, { metadata: { note: c1, messageId: c1 } })
    await add(org, 'F', 6, { metadata: { executionId: so } })
    await add(org, 'G', 7, { serviceOrderId: so })
    await add(other, 'H', 1, { metadata: { customerId: c1, serviceOrderId: so } })
    const legacy = (keys: string[], column: string, value: string) => db.timelineEvent.findMany({
      where: { orgId: org, OR: [{ [column]: value }, ...keys.map((key) => ({ metadata: { path: [key], equals: value } }))] },
      orderBy: { createdAt: 'desc' }, select: { id: true },
    }).then((rows) => rows.map((row) => row.id))

    const customer = await recentTimelineIds(db as any, { orgId: org, column: 'customerId', value: c1, keys: ['customerId', 'entityId'], limit: 100 })
    expect(customer).toHaveLength(4)
    expect(customer).toEqual(await legacy(['customerId', 'entityId'], 'customerId', c1))
    expect(await recentTimelineIds(db as any, { orgId: org, column: 'customerId', value: c1, keys: ['customerId', 'entityId'], limit: 2 })).toEqual(customer.slice(0, 2))
    const order = await recentTimelineIds(db as any, { orgId: org, column: 'serviceOrderId', value: so, keys: ['serviceOrderId', 'entityId', 'executionId'], limit: 100 })
    expect(order).toHaveLength(2)
    expect(order).toEqual(await legacy(['serviceOrderId', 'entityId', 'executionId'], 'serviceOrderId', so))
  })

  it('reconhece o aviso já registrado só na mesma empresa, ação e chave', async () => {
    await add(org, 'MESSAGE_SENT', 1, { metadata: { messageId: 'm-1' } })
    const ask = (over: object) => timelineReferenceExists(db as any, { orgId: org, action: 'MESSAGE_SENT', key: 'messageId', value: 'm-1', ...over })
    await expect(ask({})).resolves.toBe(true)
    await expect(ask({ orgId: other })).resolves.toBe(false)
    await expect(ask({ action: 'MESSAGE_READ' })).resolves.toBe(false)
    await expect(ask({ key: 'dedupeKey' })).resolves.toBe(false)
  })

  it('o texto da consulta usa o índice criado pela migração', async () => {
    const plan = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL enable_seqscan = off`
      return tx.$queryRaw(Prisma.sql`EXPLAIN SELECT 1 FROM "TimelineEvent" WHERE ${TIMELINE_REFERENCES} @> ARRAY['x']::text[]`)
    })
    expect(JSON.stringify(plan)).toContain('TimelineEvent_metadata_references_idx')
  })

  it('fila de cobrança: o contato de um cliente parado não some atrás de 500 eventos de outro', async () => {
    const charge = (customerId: string) => db.charge.create({ data: { orgId: org, customerId, amountCents: 1000, status: 'OVERDUE', dueDate: at(3 * 1440) } })
    const quiet = await charge(c2); await charge(c1)
    await add(org, 'CHARGE_REMINDER_SENT', 2000, { customerId: c2, chargeId: quiet.id })
    await add(org, 'RISK_UPDATED', 2100, { customerId: c2, metadata: { nextState: 'WARNING' } })
    await db.timelineEvent.createMany({ data: Array.from({ length: 600 }, () => ({ orgId: org, customerId: c1, action: 'CUSTOMER_UPDATED', createdAt: at(10) })) })
    const none: any = {}
    const queue: any = await new FinanceService(db as any, none, { log: async () => null } as any, none, none, none, none, none, none).getOperationalQueue(org)
    const summary = queue.items.find((item: any) => item.id === quiet.id).financialOperationalSummary
    expect(summary).toMatchObject({ riskLevel: 'WARNING', lastChargeReminderDate: expect.any(Date), lastContactDate: expect.any(Date) })
  })

  it('equipe: a atividade de quem trabalha pouco aparece ao lado de quem trabalha muito', async () => {
    const [busy, quiet] = await Promise.all(['Ana', 'Bia'].map((name) => db.person.create({ data: { orgId: org, name, role: 'STAFF' } })))
    await add(org, 'PERSON_CREATED', 5000, { personId: quiet.id })
    await db.timelineEvent.createMany({ data: Array.from({ length: 30 }, () => ({ orgId: org, personId: busy.id, action: 'X', createdAt: at(5) })) })
    const summary: any = await new PeopleOperationalSummaryService(db as any).getSummary(org)
    const events = (id: string) => summary.people.find((p: any) => (p.personId ?? p.id) === id).timeline.lastEvents
    expect(events(busy.id)).toHaveLength(5)
    expect(events(quiet.id)).toHaveLength(1)
  })

  it('automações: o resumo conta tudo e o filtro alcança execuções antigas', async () => {
    const event = (status: string, minutes: number, reasonCode = 'x') => ({ orgId: org, action: 'EXECUTION_EVENT', createdAt: at(minutes), metadata: { status, reasonCode, actionId: 'a', entityType: 'charge' } })
    await db.timelineEvent.createMany({ data: [event('executed', 600), ...Array.from({ length: 2100 }, () => event('blocked', 5)), event('blocked', 5, 'blocked_recent_execution'), event('requires_confirmation', 5), event('failed', 5), event('executed', 3000)] })
    const events = new ExecutionEventsService(db as any, {} as any)
    await expect(events.getStateSummary(org)).resolves.toMatchObject({ executed: 1, blocked: 2101, blockedRecent: 1, failed: 1, throttled: 0 })
    await expect(events.listRecentEvents(org, 10, { status: 'executed', entityType: 'charge' })).resolves.toHaveLength(2)
    await expect(events.listRecentEvents(org, 10)).resolves.toHaveLength(10)
  })
})
