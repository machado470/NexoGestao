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
  const org = uuid(), foreign = uuid(), turn = uuid(), admin = uuid(), manager = uuid(), staff = uuid()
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
  // Civil month in the companies' timezone, read from the calendar and not from the period code under test. The UTC month
  // is already the next one during the last hours of the company's month.
  const companyMonth = (at: Date) => at.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
  // Months the recorded documents really fall in: one, or two when the run itself crosses the company's midnight.
  const activityMonths = async () => {
    const entries = await db.financialReceiptEntry.findMany({ where: { orgId: org }, select: { occurredAt: true } })
    const settlements = await db.receiptSettlement.findMany({ where: { orgId: org }, select: { settledAt: true } })
    const orders = await db.salesOrder.findMany({ where: { orgId: org }, select: { createdAt: true } })
    return [...new Set([...entries.map((e) => e.occurredAt), ...settlements.map((x) => x.settledAt), ...orders.map((o) => o.createdAt)].map(companyMonth))].sort()
  }

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign, turn].map((id) => ({ id, name: 'Auditoria §29', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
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
    const where = { orgId: { in: [org, foreign, turn] } }
    for (const model of [
      'operationalOutboxEvent', 'idempotencyRecord', 'timelineEvent', 'auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'financialLedgerSetting', 'paymentRefund', 'payment', 'charge',
      'posRefund', 'posPayment', 'stockMovement', 'salesReturnLine', 'salesReturn', 'shipmentLine', 'shipment', 'stockReservation', 'salesOrderLine', 'salesOrder',
    ]) await (db as any)[model].deleteMany({ where })
    await db.cashMovement.deleteMany({ where: { ...where, kind: 'REVERSAL' } })
    for (const model of ['cashMovement', 'cashRegisterSession', 'serviceOrder', 'productCostRevision', 'productPriceRevision', 'purchaseReceiptLine', 'purchaseReceipt', 'purchaseOrderLine', 'purchaseOrder', 'supplierProduct', 'supplier'])
      await (db as any)[model].deleteMany({ where })
    await db.inventoryProduct.deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign, turn] } } })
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
    // Return one unit at a time, each with its refund: the credits must add up to the amount actually paid (9,98), cash first.
    for (const expectedCents of [332, 333, 333]) {
      await posRefunds.returnAndRefund(org, manager, s.pos.id, { entryKey: 'ret-' + uuid(), reason: 'Devolução fictícia', expectedCents, sessionId: s.session, lines: [{ orderLineId: line.id, quantity: 1, condition: 'SELLABLE' }] } as any)
    }
    const returns = await db.salesReturn.findMany({ where: { orgId: org, salesOrderId: s.pos.id } })
    expect(returns.reduce((n, r) => n + r.creditCents, 0)).toBe(998)
  })

  it('refunds cash from an open session and card after manual confirmation; cash reversals compensate; settlement nets fees', async () => {
    const refunds = await db.posRefund.findMany({ where: { orgId: org, salesOrderId: s.pos.id } })
    const sum = (method: string) => refunds.filter((r) => r.method === method).reduce((n, r) => n + r.amountCents, 0)
    expect([sum('CASH'), sum('CARD')]).toEqual([500, 498])
    for (const r of refunds.filter((x) => x.status === 'PENDING_CONFIRMATION')) await posRefunds.settle(org, manager, r.id, 'CONFIRMED', 'E2E')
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
    const months = await activityMonths()
    for (const month of months) expect((await ledger.reconcile(org, month)).status).toBe('MATCHED')
    expect(all.byMethod.every((m: any) => m.matches)).toBe(true)
    expect(all.byMethod.find((m: any) => m.origin === 'POS' && m.method === 'CARD')).toMatchObject({ legacy: { receivedCents: 498, refundedCents: 498 }, ledger: { receivedCents: 498, refundedCents: 498 } })
    expect(all.byCurrency).toEqual([{ currency: 'BRL', receivedCents: 15000 + 999 + 998, refundedCents: 333 - 333 + 998 }])
    const rows = (await Promise.all(months.map((month) => ledger.summary(org, month)))).flatMap((summary) => summary.rows)
    const total = (origin: string) => rows.filter((r) => r.origin === origin).reduce<Record<string, number>>((sum, r) => {
      for (const [key, value] of Object.entries(r)) if (typeof value === 'number') sum[key] = (sum[key] ?? 0) + value
      return sum
    }, {})
    const posRow = total('POS')
    expect(posRow).toMatchObject({ grossSalesCents: 998, receivedCents: 998, refundedCents: 998, netReceiptsCents: 0, feesCents: 15, netAfterFeesCents: -15 })
    const charges = total('CHARGES')
    expect(charges).toMatchObject({ receivedCents: 15999, refundedCents: 0, netReceiptsCents: 15999, feesCents: 0, pendingSettlementCount: 1, pendingSettlementCents: 999 })
    expect((await ledger.reconcile(foreign)).status).toBe('MATCHED')
    expect((await ledger.summary(foreign)).rows).toEqual([])
    // Cross-tenant: another company cannot settle, refund, reverse or read this company's documents.
    const entry = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'CHARGE_PAYMENT', method: 'CARD' } })
    await expect(ledger.settle(foreign, admin, entry.id, { entryKey: 'st-' + uuid(), feeCents: 0, settledAt: new Date().toISOString() } as any)).rejects.toThrow(/não encontrad/i)
    await expect(posRefunds.returnAndRefund(foreign, admin, s.pos.id, { entryKey: 'ret-' + uuid(), reason: 'Outra empresa', expectedCents: 1, lines: [] } as any)).rejects.toThrow(/não encontrad/i)
    await expect(posRefunds.refundReturned(foreign, admin, s.pos.id, { entryKey: 'rf-' + uuid(), reason: 'Outra empresa', expectedCents: 1 } as any)).rejects.toThrow(/não encontrad/i)
    const movement = await db.cashMovement.findFirstOrThrow({ where: { sessionId: s.session, kind: 'SUPPLY' } })
    await expect(posRefunds.reverse(foreign, admin, movement.id, { entryKey: 'rv-' + uuid(), reason: 'Outra empresa' } as any)).rejects.toThrow(/não encontrad/i)
    await expect(customers.workspace(foreign, s.customer.id)).rejects.toThrow(/não encontrad/i)
    expect((await ledger.entries(foreign, {})).items).toEqual([])
    expect(await db.receiptSettlement.count({ where: { entryId: entry.id } })).toBe(0)
  })

  it('keeps every KPI identical after switching to the ledger, including transactions made after the switch', async () => {
    const snapshot = async () => ({
      overview: await finance.overview(org).then((o: any) => [o.paidAmountCents, o.posReceipts.netCents, o.totalReceivedAmountCents]),
      monthly: await Promise.all((await activityMonths()).map((month) => expenses.getMonthlyFinancialResult(org, month).then((m: any) => [month, m.totalRevenueMonth, m.refundedAmountMonth, m.netRevenueMonth]))),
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
    // 01:30 UTC on the 1st is still the evening of the last day in São Paulo: it belongs to the PREVIOUS month there.
    const [firstMonth] = await activityMonths()
    const lateEvening = new Date(`${firstMonth}-01T01:30:00.000Z`)
    const previousMonth = companyMonth(lateEvening)
    expect(previousMonth < firstMonth).toBe(true)
    const c: any = await finance.createCharge({ orgId: org, customerId: s.customer.id, amountCents: 1234, dueDate: lateEvening, idempotencyKey: 'tz-' + uuid() })
    await finance.payCharge({ orgId: org, chargeId: c.charge?.id ?? c.id, amountCents: 1234, method: 'TRANSFER', paidAt: lateEvening.toISOString(), idempotencyKey: 'tz-pay-' + uuid() })
    const monthly = await expenses.getMonthlyFinancialResult(org, previousMonth)
    expect(monthly.totalRevenueMonth).toBe(1234)
    const series = await finance.getRevenueByMonth(org)
    expect(series.find((m: any) => m.month === previousMonth)).toMatchObject({ amountCents: 1234 })
    expect((await ledger.summary(org, previousMonth)).rows.find((r: any) => r.origin === 'CHARGES')).toMatchObject({ receivedCents: 1234 })
    const chart = await (dashboard as any).fetchRevenueData(org)
    expect(chart.reduce((n: number, m: any) => n + Math.round(m.revenue * 100), 0)).toBeGreaterThanOrEqual(15000 + 999 + 700 + 1234)
  })

  it('splits receipts at the company midnight, not at UTC midnight, on both sides of a month and a year turn', async () => {
    const customer = await db.customer.create({ data: { orgId: turn, name: 'Cliente da virada', phone: '11955556666' } })
    // Instant, month it belongs to in São Paulo (written by hand) and amount.
    const receipts = [
      ['2025-12-01T02:59:59.999Z', '2025-11', 10000], // 30/11 23:59:59
      ['2025-12-01T03:00:00.000Z', '2025-12', 20000], // 01/12 00:00
      ['2025-12-31T23:59:59.999Z', '2025-12', 1], //     31/12 20:59:59
      ['2026-01-01T00:00:00.000Z', '2025-12', 20], //    31/12 21:00, already January in UTC
      ['2026-01-01T02:59:59.999Z', '2025-12', 300], //   31/12 23:59:59
      ['2026-01-01T03:00:00.000Z', '2026-01', 4000], //  01/01 00:00
    ] as const
    for (const [at, month, amountCents] of receipts) {
      expect([at, companyMonth(new Date(at))]).toEqual([at, month])
      const c: any = await finance.createCharge({ orgId: turn, customerId: customer.id, amountCents, dueDate: new Date(at), idempotencyKey: 'turn-' + uuid() })
      await finance.payCharge({ orgId: turn, chargeId: c.charge?.id ?? c.id, amountCents, method: 'PIX', paidAt: at, idempotencyKey: 'turn-pay-' + uuid() })
    }
    const expected = { '2025-11': 10000, '2025-12': 20321, '2026-01': 4000 }
    for (const source of ['LEGACY', 'LEDGER'] as const) {
      if (source === 'LEDGER') await ledger.switchKpis(turn, admin, source)
      for (const [month, cents] of Object.entries(expected)) {
        const reconciled = await ledger.reconcile(turn, month)
        expect([month, reconciled.status, reconciled.totals.CHARGES.legacy.receivedCents, reconciled.totals.CHARGES.ledger.receivedCents]).toEqual([month, 'MATCHED', cents, cents])
        expect((await ledger.summary(turn, month)).rows).toMatchObject([{ origin: 'CHARGES', receivedCents: cents }])
        expect((await expenses.getMonthlyFinancialResult(turn, month)).totalRevenueMonth).toBe(cents)
      }
      expect(Object.fromEntries((await finance.getRevenueByMonth(turn)).map((m: any) => [m.month, m.amountCents]))).toEqual(expected)
    }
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
