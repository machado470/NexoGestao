import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { FinanceService } from './finance.service'
import { FinancialLedgerService } from './financial-ledger'
import { FinancialLedgerMonitorService } from './financial-ledger-monitor'
import { DashboardService } from '../dashboard/dashboard.service'
import { CustomersService } from '../customers/customers.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { OutboxService } from '../outbox/outbox.service'
import { SalesOrdersService } from '../commerce/sales-orders'
import { PurchasesService } from '../commerce/purchases'
import { CommerceService } from '../commerce/commerce.service'
import { weekStartsIn } from '../common/finance/receipt-ledger'
import { ledgerSignals } from '../common/finance/ledger-signals'

/**
 * §30 — financial stabilization on a real PostgreSQL: weekly periods in the organization timezone (R1), no sum across
 * currencies (R2), dashboard and customer spending read from the selected authority with parallel reconciliation (R5),
 * sales ≠ receipts (R6) and the ledger monitor (recording disabled → audited alert → re-activation → resolved).
 */
const url = process.env.STABILIZATION_TEST_DATABASE_URL ?? 'postgresql://nexo@127.0.0.1:55439/postgres'
const parsedTestUrl = new URL(url)
const testDatabaseName = decodeURIComponent(parsedTestUrl.pathname.slice(1))
const loopbackDatabase = ['127.0.0.1', 'localhost'].includes(parsedTestUrl.hostname)
const explicitlyNamedTestDatabase = /(^|[-_])(test|testing|integration|stabilization)([-_]|$)/i.test(testDatabaseName)
const dedicatedLocalDevelopmentDatabase = parsedTestUrl.port === '55439'
  && parsedTestUrl.username === 'nexo'
  && testDatabaseName === 'postgres'
;(process.env.STABILIZATION_TEST_DATABASE_URL === url
  && loopbackDatabase
  && (explicitlyNamedTestDatabase || dedicatedLocalDevelopmentDatabase) ? describe : describe.skip)('Financial stabilization (§30)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const org = uuid(), admin = uuid()
  const tz = 'America/Sao_Paulo'
  const ctx = { requestId: 'stab-30', correlationId: 'stab-30' } as any
  const metrics = { increment: () => {} } as any
  const timeline = new TimelineService(db as any, ctx, { dispatchTimelineEvent: async () => {} } as any)
  const finance = new FinanceService(db as any, { enqueueMessage: async () => ({}) } as any, timeline, { track: async () => {} } as any, ctx,
    new IdempotencyService(db as any, ctx, metrics), metrics, new AuditService(db as any), new OutboxService(ctx))
  const sales = new SalesOrdersService(db as any, finance)
  const ledger = new FinancialLedgerService(db as any)
  const monitor = new FinancialLedgerMonitorService(db as any, ledger)
  const dashboard = new DashboardService(db as any, { get: () => undefined, set: () => {}, getOrSet: async (_k: string, fn: () => any) => fn(), delete: () => {} } as any, { getAutoScore: async () => null } as any)
  const customers = new CustomersService(db as any, timeline, {} as any, {} as any, {} as any, {} as any, {} as any)
  const s: Record<string, any> = {}

  const pay = async (amountCents: number, opts: { currency?: string; paidAt?: Date; method?: string } = {}) => {
    const c: any = opts.currency
      ? await db.charge.create({ data: { orgId: org, customerId: s.customer.id, amountCents, currency: opts.currency, dueDate: new Date(), status: 'PENDING' } })
      : await finance.createCharge({ orgId: org, customerId: s.customer.id, amountCents, dueDate: new Date(), idempotencyKey: 'c-' + uuid() })
    const chargeId = c.charge?.id ?? c.id
    await finance.payCharge({ orgId: org, chargeId, amountCents, method: (opts.method ?? 'PIX') as any, ...(opts.paidAt ? { paidAt: opts.paidAt.toISOString() } : {}), idempotencyKey: 'p-' + uuid() })
    return chargeId
  }
  const metricsNow = () => (dashboard as any).fetchMetrics(org)
  const setTrigger = (enabled: boolean) => db.$executeRawUnsafe(`ALTER TABLE "Payment" ${enabled ? 'ENABLE' : 'DISABLE'} TRIGGER "Payment_ledger_record"`)

  beforeAll(async () => {
    ledgerSignals.reset()
    await db.organization.create({ data: { id: org, name: 'Estabilização §30', slug: org, currency: 'BRL', timezone: tz } })
    s.customer = await db.customer.create({ data: { orgId: org, name: 'Cliente fictício §30', phone: '11955556666' } })
    const commerce = new CommerceService(db as any)
    const purchases = new PurchasesService(db as any)
    s.item = await commerce.createProduct(org, { sku: 'ITEM-30', name: 'Item §30', expectedCurrency: 'BRL', minQuantity: 0, costCents: 100, saleCents: 1000 } as any, admin)
    const supplier = await db.supplier.create({ data: { orgId: org, name: 'Fornecedor fictício §30' } })
    const po = await purchases.create(org, admin, { entryKey: 'po-' + uuid(), expectedCurrency: 'BRL', supplierId: supplier.id, lines: [{ productId: s.item.id, quantity: 10, unitCostCents: 100 }] } as any)
    await purchases.receive(org, admin, po.id, { entryKey: 'rc-' + uuid(), lines: [{ lineId: po.lines[0].id, quantity: 10 }] } as any)
  })

  afterAll(async () => {
    await setTrigger(true) // never leave the database without ledger recording
    const where = { orgId: org }
    for (const model of [
      'operationalOutboxEvent', 'idempotencyRecord', 'timelineEvent', 'auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'financialLedgerSetting', 'paymentRefund', 'payment', 'charge',
      'stockMovement', 'shipmentLine', 'shipment', 'stockReservation', 'salesOrderLine', 'salesOrder',
      'productCostRevision', 'productPriceRevision', 'purchaseReceiptLine', 'purchaseReceipt', 'purchaseOrderLine', 'purchaseOrder', 'supplierProduct', 'supplier',
    ]) await (db as any)[model].deleteMany({ where })
    await db.inventoryProduct.deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: org } })
    await db.$disconnect()
  })

  it('R1: the weekly KPI starts on Sunday 00:00 in the organization timezone', async () => {
    const { current } = weekStartsIn(new Date(), tz)
    await pay(300, { paidAt: new Date(current.getTime() - 60_000) }) // Saturday 23:59 local: previous week
    await pay(500, { paidAt: new Date(current.getTime() + 60_000) }) // Sunday 00:01 local: this week
    const m = await metricsNow()
    expect(m.weeklyRevenueInCents).toBe(500)
    expect(m.paidRevenueInCents).toBe(800)
    expect(m.financialAuthority).toMatchObject({ source: 'LEGACY', currency: 'BRL', reconciled: true, otherCurrencies: [] })
  })

  it('R2: a receipt in another currency is never added to BRL totals and is reported separately', async () => {
    await pay(7000, { currency: 'USD' })
    await db.charge.create({ data: { orgId: org, customerId: s.customer.id, amountCents: 9000, currency: 'EUR', dueDate: new Date(), status: 'PENDING' } })
    const m = await metricsNow()
    expect(m.weeklyRevenueInCents).toBe(500)
    expect(m.paidRevenueInCents).toBe(800)
    expect(m.financialAuthority.otherCurrencies).toEqual([{ currency: 'USD', receivedCents: 7000, refundedCents: 0, netCents: 7000 }])
    const detail: any = await customers.workspace(org, s.customer.id)
    expect(detail.totalSpentCents).toBe(800)
    expect(detail.spending).toMatchObject({ currency: 'BRL', reconciled: true, otherCurrencies: [{ currency: 'USD', netCents: 7000 }] })
    const overview: any = await finance.overview(org)
    expect(overview).toMatchObject({ currency: 'BRL', reconciled: true })
    expect(overview.otherCurrencies).toEqual([expect.objectContaining({ currency: 'USD', netCents: 7000 })])
    expect((await ledger.reconcile(org)).status).toBe('MATCHED')
  })

  it('R6: a fulfilled but unpaid sales order (and its open charge) does not change receipts', async () => {
    const before = await metricsNow()
    const order = await sales.create(org, admin, { entryKey: 'so-' + uuid(), expectedCurrency: 'BRL', customerId: s.customer.id, lines: [{ productId: s.item.id, quantity: 2 }] } as any)
    await sales.fulfill(org, admin, order.id)
    await sales.createCharge(org, admin, order.id, { entryKey: 'ch-' + uuid(), dueDate: new Date().toISOString() } as any)
    const after = await metricsNow()
    expect(after.paidRevenueInCents).toBe(before.paidRevenueInCents)
    expect(after.weeklyRevenueInCents).toBe(before.weeklyRevenueInCents)
    expect((await customers.workspace(org, s.customer.id) as any).totalSpentCents).toBe(800)
  })

  it('R5: dashboard, customer spending, overview and revenue series are identical in LEGACY and LEDGER and stay reconciled', async () => {
    const snapshot = async () => {
      const { financialAuthority: a, ...m } = await metricsNow()
      const c: any = await customers.workspace(org, s.customer.id)
      const o: any = await finance.overview(org)
      return {
        values: { m: [m.weeklyRevenueInCents, m.paidRevenueInCents, m.posNetRevenueInCents, m.totalRevenueInCents], spent: c.totalSpentCents, other: a.otherCurrencies, overview: [o.paidAmountCents, o.totalReceivedAmountCents] },
        chart: await (dashboard as any).fetchRevenueData(org),
        series: (await finance.getRevenueByMonth(org)).map(({ kpiSource: _k, ...r }: any) => r),
        sources: [a.source, c.spending.source, o.kpiSource],
        reconciled: [a.reconciled, c.spending.reconciled, o.reconciled],
      }
    }
    const legacy = await snapshot()
    expect(legacy.sources).toEqual(['LEGACY', 'LEGACY', 'LEGACY'])
    await ledger.switchKpis(org, admin, 'LEDGER')
    const fromLedger = await snapshot()
    expect(fromLedger.sources).toEqual(['LEDGER', 'LEDGER', 'LEDGER'])
    expect(fromLedger.reconciled).toEqual([true, true, true])
    expect(fromLedger.values).toEqual(legacy.values)
    expect(fromLedger.chart).toEqual(legacy.chart)
    expect(fromLedger.series).toEqual(legacy.series)
    expect(ledgerSignals.snapshot(org).byKind.PARALLEL_DIVERGENCE).toBe(0)
  })

  it('monitor: recording disabled → audited alert; divergence is flagged, never auto-switched; re-activation + backfill → resolved, history kept', async () => {
    expect(await monitor.check(org)).toMatchObject({ state: 'OK', changed: false, recording: { active: true } })
    const entriesBefore = await db.financialReceiptEntry.count({ where: { orgId: org } })
    try {
      await setTrigger(false)
      const disabled = await monitor.check(org, admin)
      expect(disabled).toMatchObject({ state: 'RECORDING_DISABLED', changed: true, recording: { active: false, disabled: ['Payment_ledger_record'] } })
      expect(disabled.lastAlert).toMatchObject({ action: 'LEDGER_MONITOR_ALERT', state: 'RECORDING_DISABLED' })
      expect((await monitor.check(org)).changed).toBe(false) // no duplicate alert while the state holds
      await pay(1100) // recorded in the documents only
      const m = await metricsNow()
      expect(m.financialAuthority).toMatchObject({ source: 'LEDGER', reconciled: false }) // still the ADMIN's choice
      expect(m.paidRevenueInCents).toBe(800)
      expect(ledgerSignals.snapshot(org).byKind.PARALLEL_DIVERGENCE).toBeGreaterThan(0)
    } finally {
      await setTrigger(true)
    }
    const diverged = await monitor.check(org)
    expect(diverged).toMatchObject({ state: 'DIVERGED', changed: true, kpiSource: 'LEDGER' })
    expect(diverged.reconciliation.issues.length).toBeGreaterThan(0)
    await db.$queryRawUnsafe(`SELECT "nexo_ledger_backfill"($1)`, org)
    const resolved = await monitor.check(org, admin)
    expect(resolved).toMatchObject({ state: 'OK', changed: true, lastAlert: { action: 'LEDGER_MONITOR_RESOLVED' } })
    expect(await db.financialReceiptEntry.count({ where: { orgId: org } })).toBe(entriesBefore + 1)
    expect((await metricsNow()).paidRevenueInCents).toBe(1900)
    const audit = await db.auditEvent.findMany({ where: { orgId: org, action: { in: ['LEDGER_MONITOR_ALERT', 'LEDGER_MONITOR_RESOLVED'] } }, orderBy: { createdAt: 'asc' } })
    expect(audit.map((a) => [a.action, (a.metadata as any).state])).toEqual([
      ['LEDGER_MONITOR_ALERT', 'RECORDING_DISABLED'], ['LEDGER_MONITOR_ALERT', 'DIVERGED'], ['LEDGER_MONITOR_RESOLVED', 'OK'],
    ])
  })
})
