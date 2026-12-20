import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { FinanceService } from './finance.service'
import { PaymentRefundsService } from './payment-refunds.service'
import { FinancialLedgerService } from './financial-ledger'
import { ExpensesService } from '../expenses/expenses.service'
import { DashboardService } from '../dashboard/dashboard.service'
import { CustomersService } from '../customers/customers.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { OutboxService } from '../outbox/outbox.service'
import { PosService } from '../commerce/pos'
import { PosRefundsService } from '../commerce/pos-refunds'
import { SalesOrdersService } from '../commerce/sales-orders'
import { PurchasesService } from '../commerce/purchases'
import { CommerceService } from '../commerce/commerce.service'

/**
 * §29 — end-to-end financial audit (PRs #1256–#1259): service order, sales order, anonymous POS sale with mixed
 * payments and discount, returns, refunds, cash reversals and settlement, through the REAL services, followed by
 * ledger, reconciliation (company, currency, method, period), timezone and consumer-metric checks.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.FINANCIAL_AUDIT_TEST_DATABASE_URL === url ? describe : describe.skip)('Financial end-to-end audit (§29)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const org = uuid(), foreign = uuid(), admin = uuid(), manager = uuid(), staff = uuid()
  const ctx = { requestId: 'audit-29', correlationId: 'audit-29' } as any
  const metrics = { increment: () => {} } as any
  const timeline = new TimelineService(db as any, ctx, { dispatchTimelineEvent: async () => {} } as any)
  const finance = new FinanceService(db as any, { enqueueMessage: async () => ({}) } as any, timeline, { track: async () => {} } as any, ctx,
    new IdempotencyService(db as any, ctx, metrics), metrics, new AuditService(db as any), new OutboxService(ctx))
  const stripeRefunds = new PaymentRefundsService(db as any, timeline)
  const sales = new SalesOrdersService(db as any, finance)
  const pos = new PosService(db as any, sales)
  const posRefunds = new PosRefundsService(db as any, sales)
  const ledger = new FinancialLedgerService(db as any)
  const expenses = new ExpensesService(db as any, timeline)
  const dashboard = new DashboardService(db as any, { get: () => undefined, set: () => {}, getOrSet: async (_k: string, fn: () => any) => fn(), delete: () => {} } as any, { getAutoScore: async () => null } as any)
  const customers = new CustomersService(db as any, timeline, {} as any, {} as any, {} as any, {} as any, {} as any)
  const s: Record<string, any> = {}
  const op = { userId: staff, role: 'STAFF' }
  const month = new Date().toISOString().slice(0, 7)

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Auditoria §29', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    const commerce = new CommerceService(db as any)
    const purchases = new PurchasesService(db as any)
    s.item = await commerce.createProduct(org, { sku: 'ITEM', name: 'Item 3,33', expectedCurrency: 'BRL', minQuantity: 0, costCents: 100, saleCents: 333 } as any, admin)
    const supplier = await db.supplier.create({ data: { orgId: org, name: 'Fornecedor fictício' } })
    const po = await purchases.create(org, admin, { entryKey: 'po-' + uuid(), expectedCurrency: 'BRL', supplierId: supplier.id, lines: [{ productId: s.item.id, quantity: 100, unitCostCents: 100 }] } as any)
    await purchases.receive(org, admin, po.id, { entryKey: 'rc-' + uuid(), lines: [{ lineId: po.lines[0].id, quantity: 100 }] } as any)
    s.customer = await db.customer.create({ data: { orgId: org, name: 'Cliente auditoria', phone: '11911112222' } })
    s.foreignCustomer = await db.customer.create({ data: { orgId: foreign, name: 'Outra empresa', phone: '11933334444' } })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    for (const model of [
      'operationalOutboxEvent', 'idempotencyRecord', 'timelineEvent', 'auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'financialLedgerSetting', 'paymentRefund', 'payment', 'charge',
      'posRefund', 'posPayment', 'stockMovement', 'salesReturnLine', 'salesReturn', 'shipmentLine', 'shipment', 'stockReservation', 'salesOrderLine', 'salesOrder',
    ]) await (db as any)[model].deleteMany({ where })
    await db.cashMovement.deleteMany({ where: { ...where, kind: 'REVERSAL' } })
    for (const model of ['cashMovement', 'cashRegisterSession', 'serviceOrder', 'productCostRevision', 'productPriceRevision', 'purchaseReceiptLine', 'purchaseReceipt', 'purchaseOrderLine', 'purchaseOrder', 'supplierProduct', 'supplier'])
      await (db as any)[model].deleteMany({ where })
    await db.inventoryProduct.deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('service order → charge → payment: one Payment and one ledger entry, even with duplicate and concurrent requests', async () => {
    const so = await db.serviceOrder.create({ data: { orgId: org, customerId: s.customer.id, title: 'Instalação fictícia', status: 'DONE', amountCents: 15000, finishedAt: new Date() } })
    const charge: any = await finance.createCharge({ orgId: org, customerId: s.customer.id, amountCents: 15000, dueDate: new Date(), serviceOrderId: so.id, idempotencyKey: 'so-charge-' + so.id })
    s.soCharge = charge.charge?.id ?? charge.id
    const pay = (key: string) => finance.payCharge({ orgId: org, chargeId: s.soCharge, amountCents: 15000, method: 'PIX', idempotencyKey: key })
    const results = await Promise.allSettled([pay('pay-a-' + so.id), pay('pay-b-' + so.id), pay('pay-a-' + so.id)])
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true)
    expect(await db.payment.count({ where: { orgId: org, chargeId: s.soCharge } })).toBe(1)
    const payment = await db.payment.findFirstOrThrow({ where: { orgId: org, chargeId: s.soCharge } })
    expect(await db.financialReceiptEntry.findMany({ where: { orgId: org, sourceId: payment.id } })).toMatchObject([{ sourceType: 'CHARGE_PAYMENT', amountCents: 15000, method: 'PIX', currency: 'BRL', recordedVia: 'LIVE' }])
    await expect(finance.payCharge({ orgId: foreign, chargeId: s.soCharge, amountCents: 15000, method: 'PIX' })).rejects.toThrow(/não encontrada/)
  })

  it('sales order → charge → card payment → partial provider refund and reversal, all in the ledger', async () => {
    const order = await sales.create(org, admin, { entryKey: 'so-' + uuid(), expectedCurrency: 'BRL', customerId: s.customer.id, lines: [{ productId: s.item.id, quantity: 3 }] } as any)
    await sales.fulfill(org, admin, order.id)
    await sales.createCharge(org, admin, order.id, { entryKey: 'ch-' + uuid(), dueDate: new Date().toISOString() } as any)
    const charge = await db.charge.findFirstOrThrow({ where: { orgId: org, salesOrderId: order.id } })
    const intent = 'pi_' + uuid()
    await finance.payCharge({ orgId: org, chargeId: charge.id, amountCents: 999, method: 'CARD', externalRef: `stripe:${intent}`, idempotencyKey: 'pay-' + intent })
    const refund = { orgId: org, chargeId: charge.id, paymentIntentId: intent, providerRefundId: 're_' + uuid(), providerEventId: 'evt_' + uuid(), amountCents: 333, currency: 'brl', refundedAt: new Date() }
    await stripeRefunds.record(refund)
    await stripeRefunds.record(refund) // duplicate provider event
    await stripeRefunds.reverse(refund)
    await stripeRefunds.reverse(refund) // duplicate reversal
    const r = await db.paymentRefund.findFirstOrThrow({ where: { orgId: org, providerRefundId: refund.providerRefundId } })
    expect((await db.financialReceiptEntry.findMany({ where: { orgId: org, sourceId: r.id } })).map((e) => e.sourceType).sort()).toEqual(['CHARGE_REFUND', 'CHARGE_REFUND_REVERSAL'])
    s.salesCharge = charge.id
  })

  it('anonymous POS sale with discount and mixed payments; returns in parts never refund more than paid (rounding)', async () => {
    s.session = (await pos.open(org, op, { entryKey: 'open-' + uuid(), expectedCurrency: 'BRL', openingCashCents: 5000 } as any)).session!.id
    const sup = { userId: manager, role: 'MANAGER' }
    // Manager sells (discount allowed): 3 × 3,33 = 9,99 − 0,01 = 9,98.
    s.managerSession = (await pos.open(org, sup, { entryKey: 'open-' + uuid(), expectedCurrency: 'BRL', openingCashCents: 0 } as any)).session!.id
    const key = 'sale-' + uuid()
    const sale = { entryKey: key, expectedCurrency: 'BRL', discountCents: 1, lines: [{ productId: s.item.id, quantity: 3 }], payments: [{ method: 'CASH', amountCents: 500, tenderedCents: 1000 }, { method: 'CARD', amountCents: 498 }] } as any
    s.pos = (await pos.sale(org, sup, sale)).order
    expect(s.pos).toMatchObject({ subtotalCents: 999, discountCents: 1, totalCents: 998, customerId: null })
    await Promise.all([pos.sale(org, sup, sale), pos.sale(org, sup, sale)]) // concurrent replays
    expect(await db.posPayment.count({ where: { salesOrderId: s.pos.id } })).toBe(2)
    const line = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: s.pos.id } })
    // Return one unit at a time: the credits of all returns must add up to the amount actually paid (9,98).
    for (let i = 0; i < 3; i++) {
      await posRefunds.registerReturn(org, manager, s.pos.id, { entryKey: `ret-${i}-` + uuid(), reason: 'Devolução fictícia', lines: [{ orderLineId: line.id, quantity: 1, condition: 'SELLABLE' }] } as any)
    }
    const returns = await db.salesReturn.findMany({ where: { orgId: org, salesOrderId: s.pos.id } })
    expect(returns.reduce((n, r) => n + r.creditCents, 0)).toBe(998)
    s.returns = returns.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  })

  it('refunds cash from an open session and card after manual confirmation; cash reversals compensate; settlement nets fees', async () => {
    const [r1, r2, r3] = s.returns
    await posRefunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.pos.id, salesReturnId: r1.id, method: 'CASH', amountCents: r1.creditCents, sessionId: s.session, reason: 'Dinheiro' } as any)
    await posRefunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.pos.id, salesReturnId: r2.id, method: 'CASH', amountCents: 500 - r1.creditCents, sessionId: s.session, reason: 'Dinheiro' } as any)
    await expect(posRefunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.pos.id, salesReturnId: r2.id, method: 'CASH', amountCents: 1, sessionId: s.session, reason: 'Excesso' } as any)).rejects.toThrow(/excede/)
    const remaining2 = r2.creditCents - (500 - r1.creditCents)
    const card = await posRefunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.pos.id, salesReturnId: r2.id, method: 'CARD', amountCents: remaining2, reason: 'Cartão' } as any)
    const card3 = await posRefunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.pos.id, salesReturnId: r3.id, method: 'CARD', amountCents: r3.creditCents, reason: 'Cartão' } as any)
    for (const r of [...card.refunds, ...card3.refunds].filter((x: any) => x.status === 'PENDING_CONFIRMATION')) await posRefunds.settle(org, manager, r.id, 'CONFIRMED', 'E2E')
    // Everything paid was refunded exactly once.
    const refunded = await db.posRefund.aggregate({ where: { orgId: org, salesOrderId: s.pos.id, status: 'CONFIRMED' }, _sum: { amountCents: true } })
    expect(refunded._sum.amountCents).toBe(998)
    // Cash reversal of a mistaken supply.
    await pos.movement(org, op, { entryKey: 'mv-' + uuid(), kind: 'SUPPLY', amountCents: 2000, reason: 'Troco' } as any)
    const supply = await db.cashMovement.findFirstOrThrow({ where: { sessionId: s.session, kind: 'SUPPLY' } })
    await posRefunds.reverse(org, manager, supply.id, { entryKey: 'rv-' + uuid(), reason: 'Duplicado' } as any)
    // Settlement of the card receipt (fee) and of the PIX charge payment (no fee).
    const cardEntry = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'POS_PAYMENT', method: 'CARD' } })
    await ledger.settle(org, manager, cardEntry.id, { entryKey: 'st-' + uuid(), feeCents: 15, settledAt: new Date().toISOString(), reference: 'EXT-1' } as any)
    const soEntry = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'CHARGE_PAYMENT', method: 'PIX' } })
    await ledger.settle(org, manager, soEntry.id, { entryKey: 'st-' + uuid(), feeCents: 0, settledAt: new Date().toISOString() } as any)
    // Cash closes at the opening float: 5000 + 2000 − 2000 (reversal) − 500 (cash refunds); the cash sale went to the manager's drawer.
    const closed = await pos.close(org, op, s.session, { countedCashCents: 4500 } as any)
    expect(closed.cash).toMatchObject({ expectedCents: 4500, differenceCents: 0, cashRefundsCents: 500, reversedSuppliesCents: 2000 })
  })

  it('reconciles by company, currency, payment method and period, and distinguishes gross, received, refunds, fees and net', async () => {
    const all = await ledger.reconcile(org)
    expect(all.status).toBe('MATCHED')
    const byMonth = await ledger.reconcile(org, month)
    expect(byMonth.status).toBe('MATCHED')
    expect(all.byMethod.every((m: any) => m.matches)).toBe(true)
    expect(all.byMethod.find((m: any) => m.origin === 'POS' && m.method === 'CARD')).toMatchObject({ legacy: { receivedCents: 498, refundedCents: 498 }, ledger: { receivedCents: 498, refundedCents: 498 } })
    expect(all.byCurrency).toEqual([{ currency: 'BRL', receivedCents: 15000 + 999 + 998, refundedCents: 333 - 333 + 998 }])
    const summary = await ledger.summary(org, month)
    const posRow = summary.rows.find((r: any) => r.origin === 'POS')!
    expect(posRow).toMatchObject({ grossSalesCents: 998, receivedCents: 998, refundedCents: 998, netReceiptsCents: 0, feesCents: 15, netAfterFeesCents: -15 })
    const charges = summary.rows.find((r: any) => r.origin === 'CHARGES')!
    expect(charges).toMatchObject({ receivedCents: 15999, refundedCents: 0, netReceiptsCents: 15999, feesCents: 0, pendingSettlementCount: 1, pendingSettlementCents: 999 })
    expect((await ledger.reconcile(foreign)).status).toBe('MATCHED')
    expect((await ledger.summary(foreign)).rows).toEqual([])
    // Cross-tenant: another company cannot settle, refund, reverse or read this company's documents.
    const entry = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'CHARGE_PAYMENT', method: 'CARD' } })
    await expect(ledger.settle(foreign, admin, entry.id, { entryKey: 'st-' + uuid(), feeCents: 0, settledAt: new Date().toISOString() } as any)).rejects.toThrow(/não encontrad/i)
    await expect(posRefunds.refund(foreign, admin, { entryKey: 'rf-' + uuid(), salesOrderId: s.pos.id, salesReturnId: s.returns[0].id, method: 'CARD', amountCents: 1, reason: 'Outra empresa' } as any)).rejects.toThrow(/não encontrad/i)
    const movement = await db.cashMovement.findFirstOrThrow({ where: { sessionId: s.session, kind: 'SUPPLY' } })
    await expect(posRefunds.reverse(foreign, admin, movement.id, { entryKey: 'rv-' + uuid(), reason: 'Outra empresa' } as any)).rejects.toThrow(/não encontrad/i)
    await expect(customers.workspace(foreign, s.customer.id)).rejects.toThrow(/não encontrad/i)
    expect((await ledger.entries(foreign, {})).items).toEqual([])
    expect(await db.receiptSettlement.count({ where: { entryId: entry.id } })).toBe(0)
  })

  it('keeps every KPI identical after switching to the ledger, including transactions made after the switch', async () => {
    const snapshot = async () => ({
      overview: await finance.overview(org).then((o: any) => [o.paidAmountCents, o.posReceipts.netCents, o.totalReceivedAmountCents]),
      monthly: await expenses.getMonthlyFinancialResult(org, month).then((m: any) => [m.totalRevenueMonth, m.refundedAmountMonth, m.netRevenueMonth]),
      series: (await finance.getRevenueByMonth(org)).map(({ kpiSource: _k, ...m }: any) => m),
    })
    const legacy = await snapshot()
    await ledger.switchKpis(org, admin, 'LEDGER')
    expect(await snapshot()).toEqual(legacy)
    // New activity after the switch: a manual cash payment of a new charge.
    const c: any = await finance.createCharge({ orgId: org, customerId: s.customer.id, amountCents: 700, dueDate: new Date(), idempotencyKey: 'late-' + uuid() })
    await finance.payCharge({ orgId: org, chargeId: c.charge?.id ?? c.id, amountCents: 700, method: 'CASH', idempotencyKey: 'late-pay-' + uuid() })
    const ledgerNow = await snapshot()
    await ledger.switchKpis(org, admin, 'LEGACY')
    expect(await snapshot()).toEqual(ledgerNow)
    await ledger.switchKpis(org, admin, 'LEDGER')
  })

  it('buckets revenue by month in the organization timezone everywhere (UTC vs America/Sao_Paulo)', async () => {
    // 30/11 23:30 in São Paulo = 01/12 02:30 UTC: belongs to NOVEMBER for the organization.
    const lateNovember = new Date('2026-12-01T02:30:00.000Z')
    const c: any = await finance.createCharge({ orgId: org, customerId: s.customer.id, amountCents: 1234, dueDate: lateNovember, idempotencyKey: 'tz-' + uuid() })
    await finance.payCharge({ orgId: org, chargeId: c.charge?.id ?? c.id, amountCents: 1234, method: 'TRANSFER', paidAt: lateNovember.toISOString(), idempotencyKey: 'tz-pay-' + uuid() })
    const monthly = await expenses.getMonthlyFinancialResult(org, '2026-11')
    expect(monthly.totalRevenueMonth).toBe(1234)
    const series = await finance.getRevenueByMonth(org)
    expect(series.find((m: any) => m.month === '2026-11')).toMatchObject({ amountCents: 1234 })
    expect((await ledger.summary(org, '2026-11')).rows.find((r: any) => r.origin === 'CHARGES')).toMatchObject({ receivedCents: 1234 })
    const chart = await (dashboard as any).fetchRevenueData(org)
    expect(chart.reduce((n: number, m: any) => n + Math.round(m.revenue * 100), 0)).toBeGreaterThanOrEqual(15000 + 999 + 700 + 1234)
  })

  it('includes POS receipts of an identified customer in customer spending and POS receipts in dashboard revenue', async () => {
    const sale = await pos.sale(org, { userId: manager, role: 'MANAGER' }, { entryKey: 'sale-' + uuid(), expectedCurrency: 'BRL', customerId: s.customer.id, lines: [{ productId: s.item.id, quantity: 1 }], payments: [{ method: 'PIX', amountCents: 333 }] } as any)
    expect(sale.order.customerId).toBe(s.customer.id)
    const detail: any = await customers.workspace(org, s.customer.id)
    // Charges: 15000 + 999 − (333 − 333) + 700 + 1234; POS for this customer: 333.
    expect(detail.totalSpentCents).toBe(15000 + 999 + 700 + 1234 + 333)
    const metrics = await (dashboard as any).fetchMetrics(org)
    expect(metrics.paidRevenueInCents).toBe(15000 + 999 + 700 + 1234 + 998 - 998 + 333)
  })

  it('Luma separa saldo parcial, vencimento, empresa e moeda', async () => {
    const before = await finance.openBalances(foreign)
    const charge = { orgId: foreign, customerId: s.foreignCustomer.id, amountCents: 10000, dueDate: new Date(0) }
    const partial = await db.charge.create({ data: charge })
    await db.payment.create({ data: { orgId: foreign, chargeId: partial.id, amountCents: 4000, method: 'PIX' } })
    await db.charge.createMany({ data: [
      { ...charge, currency: 'USD' },
      { ...charge, dueDate: new Date(Date.now() + 86400000) },
      { ...charge, orgId: org, customerId: s.customer.id },
    ] })
    expect(await finance.openBalances(foreign)).toEqual({
      currency: 'BRL', mixed: true, pending: before.pending + 16000,
      overdueCharges: { count: before.overdueCharges.count + 1, totalAmountCents: before.overdueCharges.totalAmountCents + 6000 },
    })
  })
})
