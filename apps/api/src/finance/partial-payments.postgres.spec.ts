import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { FinanceService } from './finance.service'
import { PaymentRefundsService } from './payment-refunds.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { OutboxService } from '../outbox/outbox.service'

/**
 * F2 · Lote 7.1 — pagamentos parciais com PostgreSQL isolado: vários pagamentos por cobrança, saldo e situação,
 * teto no saldo, idempotência, concorrência, estorno do provedor, isolamento entre empresas, rastreabilidade
 * (razão e linha do tempo) e as travas de cancelamento e de alteração de valor.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.PARTIAL_PAYMENTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Partial charge payments with isolated PostgreSQL (F2 · Lote 7.1)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const org = uuid(), foreign = uuid()
  const ctx = { requestId: 'l71', correlationId: 'l71' } as any
  const metrics = { increment: () => {} } as any
  const timeline = new TimelineService(db as any, ctx, { dispatchTimelineEvent: async () => {} } as any)
  const finance = new FinanceService(db as any, { enqueueMessage: async () => ({}) } as any, timeline, { track: async () => {} } as any, ctx,
    new IdempotencyService(db as any, ctx, metrics), metrics, new AuditService(db as any), new OutboxService(ctx))
  const refunds = new PaymentRefundsService(db as any, timeline)
  let customer: any, foreignCustomer: any
  const newCharge = async (amountCents: number, orgId = org, customerId?: string) => {
    const created: any = await finance.createCharge({ orgId, customerId: customerId ?? customer.id, amountCents, dueDate: new Date(Date.now() + 5 * 86400000), idempotencyKey: 'ch-' + uuid() })
    return (created.charge?.id ?? created.id) as string
  }
  const pay = (chargeId: string, amountCents: number, key = 'pay-' + uuid(), orgId = org) =>
    finance.payCharge({ orgId, chargeId, amountCents, method: 'PIX', idempotencyKey: key })
  const state = (id: string) => finance.getCharge(org, id) as Promise<any>

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Parciais', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    customer = await db.customer.create({ data: { orgId: org, name: 'Cliente parcial', phone: '11955550001' } })
    foreignCustomer = await db.customer.create({ data: { orgId: foreign, name: 'Outra empresa', phone: '11955550002' } })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of ['operationalOutboxEvent', 'idempotencyRecord', 'timelineEvent', 'auditEvent', 'financialReceiptEntry', 'paymentRefund', 'payment', 'charge'])
      await (db as any)[model].deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('accepts several payments, keeps the balance and settles only when it reaches zero', async () => {
    const id = await newCharge(1000)
    await pay(id, 400)
    expect(await state(id)).toMatchObject({ status: 'PENDING', paidAmountCents: 400, balanceCents: 600, paidAt: null })
    await pay(id, 350)
    expect(await state(id)).toMatchObject({ status: 'PENDING', paidAmountCents: 750, balanceCents: 250 })
    await pay(id, 250)
    const settled = await state(id)
    expect(settled).toMatchObject({ status: 'PAID', paidAmountCents: 1000, balanceCents: 0 })
    expect(settled.paidAt).not.toBeNull()
    // Rastreabilidade: cada pagamento entra no razão e na linha do tempo, com a marca de quitação no último.
    const payments = await db.payment.findMany({ where: { orgId: org, chargeId: id }, orderBy: { createdAt: 'asc' } })
    expect(payments.map((p) => p.amountCents)).toEqual([400, 350, 250])
    expect(await db.financialReceiptEntry.count({ where: { orgId: org, sourceId: { in: payments.map((p) => p.id) } } })).toBe(3)
    const events = await db.timelineEvent.findMany({ where: { orgId: org, chargeId: id, action: 'PAYMENT_RECEIVED' }, orderBy: { createdAt: 'asc' } })
    expect(events.map((e: any) => e.metadata?.settlesCharge)).toEqual([false, false, true])
  })

  it('never accepts a payment above the balance, nor a new payment on a settled charge', async () => {
    const id = await newCharge(1000)
    await pay(id, 400)
    await expect(pay(id, 601)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PAYMENT_AMOUNT_EXCEEDS_BALANCE' }) })
    await pay(id, 600)
    await expect(pay(id, 1)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CHARGE_ALREADY_PAID' }) })
    expect(await db.payment.count({ where: { orgId: org, chargeId: id } })).toBe(2)
  })

  it('is idempotent per key and still records two real installments of the same amount', async () => {
    const id = await newCharge(1000)
    const key = 'same-' + uuid()
    const first: any = await pay(id, 300, key)
    const replay: any = await pay(id, 300, key)
    expect(replay.operation?.status).toBe('duplicate')
    expect(replay.payment?.id).toBe(first.payment?.id)
    await pay(id, 300) // outra parcela, outra chave
    expect(await db.payment.count({ where: { orgId: org, chargeId: id } })).toBe(2)
    expect(await state(id)).toMatchObject({ balanceCents: 400, status: 'PENDING' })
  })

  it('serializes concurrent payments: the sum never passes the charge amount', async () => {
    const id = await newCharge(1000)
    const results = await Promise.allSettled([pay(id, 600), pay(id, 600), pay(id, 600)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const many = await newCharge(1000)
    await Promise.allSettled(Array.from({ length: 6 }, () => pay(many, 300)))
    const total = (await db.payment.aggregate({ where: { orgId: org, chargeId: many }, _sum: { amountCents: true } }))._sum.amountCents ?? 0
    expect(total).toBeLessThanOrEqual(1000)
    const after = await state(many)
    expect(after.paidAmountCents).toBe(total)
    expect(after.status).toBe(total === 1000 ? 'PAID' : 'PENDING')
  })

  it('keeps provider refunds per payment, without reopening the debt', async () => {
    const id = await newCharge(1000)
    await finance.payCharge({ orgId: org, chargeId: id, amountCents: 700, method: 'CARD', externalRef: 'stripe:pi_l71a', idempotencyKey: 'stripe-payment:pi_l71a' })
    await expect(refunds.record({ orgId: org, chargeId: id, paymentIntentId: 'pi_l71a', providerRefundId: 're_l71a', providerEventId: 'evt_l71a', amountCents: 701, currency: 'BRL', refundedAt: new Date() })).rejects.toThrow(/excedem/)
    await refunds.record({ orgId: org, chargeId: id, paymentIntentId: 'pi_l71a', providerRefundId: 're_l71b', providerEventId: 'evt_l71b', amountCents: 200, currency: 'BRL', refundedAt: new Date() })
    expect(await state(id)).toMatchObject({ paidAmountCents: 700, refundedAmountCents: 200, netReceivedAmountCents: 500, balanceCents: 300, status: 'PENDING' })
    const stats: any = await finance.getChargeStats(org)
    expect(stats.pending.amountCents).toBeGreaterThanOrEqual(300)
  })

  it('isolates companies and blocks cancel or amount changes that would orphan received money', async () => {
    const id = await newCharge(1000)
    await pay(id, 100)
    await expect(pay(id, 100, 'f-' + uuid(), foreign)).rejects.toThrow(/não encontrada/)
    await expect(finance.cancelCharge({ orgId: org, id, cancellationReason: 'Teste de cancelamento' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CHARGE_HAS_PAYMENTS' }) })
    const current = await db.charge.findFirstOrThrow({ where: { id, orgId: org } })
    await expect(finance.updateCharge({ orgId: org, id, amountCents: 100, expectedUpdatedAt: current.updatedAt.toISOString() })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CHARGE_AMOUNT_BELOW_PAID' }) })
    const foreignId = await newCharge(500, foreign, foreignCustomer.id)
    const foreignStats: any = await finance.getChargeStats(foreign)
    expect(foreignStats.pending).toMatchObject({ count: 1, amountCents: 500 })
    expect(foreignStats.paid.amountCents).toBe(0)
    expect(foreignId).toBeTruthy()
  })

  it('reports balances, not gross amounts, and received money including open charges', async () => {
    const stats: any = await finance.getChargeStats(org)
    const open = await db.charge.findMany({ where: { orgId: org, status: { in: ['PENDING', 'OVERDUE'] } }, include: { payments: true } })
    const balance = open.reduce((sum, c) => sum + Math.max(0, c.amountCents - c.payments.reduce((n, p) => n + p.amountCents, 0)), 0)
    expect(stats.pending.amountCents + stats.overdue.amountCents).toBe(balance)
    const payments = await db.payment.aggregate({ where: { orgId: org }, _sum: { amountCents: true } })
    const refunded = await db.paymentRefund.aggregate({ where: { orgId: org, reversedAt: null }, _sum: { amountCents: true } })
    expect(stats.paid.amountCents).toBe((payments._sum.amountCents ?? 0) - (refunded._sum.amountCents ?? 0))
  })
})
