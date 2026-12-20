import { Test } from '@nestjs/testing'
import { UnauthorizedException, ValidationPipe } from '@nestjs/common'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { FinancialLedgerController, FinancialLedgerService } from './financial-ledger'
import { FinanceService } from './finance.service'
import { ExpensesService } from '../expenses/expenses.service'
import { PosService } from '../commerce/pos'
import { PosRefundsService } from '../commerce/pos-refunds'
import { SalesOrdersService } from '../commerce/sales-orders'
import { PurchasesService } from '../commerce/purchases'
import { CommerceService } from '../commerce/commerce.service'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'

/**
 * ADR 0005 phase 2 — unified receipts ledger: entries written in the same transaction as each source document,
 * verified backfill, parallel reconciliation gating the KPI switch, manual settlement with fees, isolation.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.LEDGER_TEST_DATABASE_URL === url ? describe : describe.skip)('Financial receipts ledger (ADR 0005 phase 2)', () => {
  let app: any, db: PrismaClient, pos: PosService, refunds: PosRefundsService, ledger: FinancialLedgerService, finance: FinanceService, expenses: ExpensesService
  const org = uuid(), foreign = uuid(), admin = uuid(), manager = uuid(), staff = uuid()
  const s: Record<string, any> = {}
  const month = new Date().toISOString().slice(0, 7)
  const call = (method: 'get' | 'post', path: string, body?: object, who = admin, role = 'ADMIN', tenant = org) => {
    const r = request(app.getHttpServer())[method]('/finance/ledger/' + path).set('x-test-actor', who).set('x-test-org', tenant).set('x-test-role', role)
    return body ? r.send(body) : r
  }
  const entriesOf = (sourceId: string) => db.financialReceiptEntry.findMany({ where: { orgId: org, sourceId } })
  const viewer = { userId: staff, role: 'STAFF' }
  const sup = { userId: manager, role: 'MANAGER' }

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: 'BRL', timezone: 'UTC' })) })
    const sales = new SalesOrdersService(db as any, {} as any)
    pos = new PosService(db as any, sales)
    refunds = new PosRefundsService(db as any, sales)
    ledger = new FinancialLedgerService(db as any)
    finance = new FinanceService(db as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any)
    expenses = new ExpensesService(db as any, {} as any)
    const commerce = new CommerceService(db as any)
    const purchases = new PurchasesService(db as any)
    s.cabo = await commerce.createProduct(org, { sku: 'CABO', name: 'Cabo', expectedCurrency: 'BRL', minQuantity: 0, costCents: 400, saleCents: 1000 } as any, admin)
    const supplier = await db.supplier.create({ data: { orgId: org, name: 'Fornecedor fictício' } })
    const po = await purchases.create(org, admin, { entryKey: 'po-' + uuid(), expectedCurrency: 'BRL', supplierId: supplier.id, lines: [{ productId: s.cabo.id, quantity: 50, unitCostCents: 400 }] } as any)
    await purchases.receive(org, admin, po.id, { entryKey: 'rc-' + uuid(), lines: [{ lineId: po.lines[0].id, quantity: 50 }] } as any)
    s.customer = await db.customer.create({ data: { orgId: org, name: 'Cliente fictício', phone: '11900000000' } })
    s.alienCustomer = await db.customer.create({ data: { orgId: foreign, name: 'Outro', phone: '11900000001' } })
    const module = await Test.createTestingModule({
      controllers: [FinancialLedgerController],
      providers: [FinancialLedgerService, { provide: PrismaService, useValue: db }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest()
          if (!req.headers['x-test-actor']) throw new UnauthorizedException()
          req.user = { sub: req.headers['x-test-actor'], orgId: req.headers['x-test-org'], role: req.headers['x-test-role'] }
          return true
        },
      })
      .compile()
    app = module.createNestApplication()
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    const where = { orgId: { in: [org, foreign] } }
    await db.$executeRawUnsafe('ALTER TABLE "Payment" ENABLE TRIGGER "Payment_ledger_record"')
    for (const model of [
      'auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'financialLedgerSetting', 'paymentRefund', 'payment', 'charge', 'posRefund', 'posPayment', 'stockMovement',
      'salesReturnLine', 'salesReturn', 'shipmentLine', 'shipment', 'stockReservation', 'salesOrderLine', 'salesOrder',
    ]) await (db as any)[model].deleteMany({ where })
    await db.cashMovement.deleteMany({ where: { ...where, kind: 'REVERSAL' } })
    for (const model of ['cashMovement', 'cashRegisterSession', 'productCostRevision', 'productPriceRevision', 'purchaseReceiptLine', 'purchaseReceipt', 'purchaseOrderLine', 'purchaseOrder', 'supplierProduct', 'supplier'])
      await (db as any)[model].deleteMany({ where })
    await db.inventoryProduct.deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('records one entry per source document, in the same transaction, for charges and POS', async () => {
    s.charge = await db.charge.create({ data: { orgId: org, customerId: s.customer.id, amountCents: 5000, currency: 'BRL', status: 'PAID', dueDate: new Date(), paidAt: new Date() } })
    s.payment = await db.payment.create({ data: { orgId: org, chargeId: s.charge.id, amountCents: 5000, method: 'PIX' } })
    expect(await entriesOf(s.payment.id)).toMatchObject([{ origin: 'CHARGES', sourceType: 'CHARGE_PAYMENT', kind: 'RECEIPT', amountCents: 5000, currency: 'BRL', method: 'PIX', recordedVia: 'LIVE', chargeId: s.charge.id }])
    s.refund = await db.paymentRefund.create({ data: { orgId: org, paymentId: s.payment.id, providerRefundId: 're_' + uuid(), providerEventId: 'evt', amountCents: 1000, currency: 'brl', refundedAt: new Date() } })
    await db.paymentRefund.update({ where: { id: s.refund.id }, data: { reversedAt: new Date() } })
    expect((await entriesOf(s.refund.id)).map((e) => [e.sourceType, e.amountCents, e.currency]).sort()).toEqual([['CHARGE_REFUND', 1000, 'BRL'], ['CHARGE_REFUND_REVERSAL', 1000, 'BRL']])
    // POS: open a session, sell (cash + Pix), refund cash and Pix (pending → confirmed).
    s.session = (await pos.open(org, viewer, { entryKey: 'open-' + uuid(), expectedCurrency: 'BRL', openingCashCents: 10000 })).session!.id
    const key = 'sale-' + uuid()
    const sale = { entryKey: key, expectedCurrency: 'BRL', lines: [{ productId: s.cabo.id, quantity: 3 }], payments: [{ method: 'CASH', amountCents: 1000, tenderedCents: 2000 }, { method: 'PIX', amountCents: 2000 }] } as any
    s.sale = (await pos.sale(org, viewer, sale)).order
    await pos.sale(org, viewer, sale) // replay: no extra entries
    const posEntries = await db.financialReceiptEntry.findMany({ where: { orgId: org, salesOrderId: s.sale.id } })
    expect(posEntries.map((e) => [e.sourceType, e.method, e.amountCents]).sort()).toEqual([['POS_PAYMENT', 'CASH', 1000], ['POS_PAYMENT', 'PIX', 2000]])
    // A failed sale (payments ≠ total) writes nothing to the ledger.
    const before = await db.financialReceiptEntry.count({ where: { orgId: org } })
    await expect(pos.sale(org, viewer, { ...sale, entryKey: 'sale-' + uuid(), payments: [{ method: 'PIX', amountCents: 1 }] })).rejects.toThrow()
    expect(await db.financialReceiptEntry.count({ where: { orgId: org } })).toBe(before)
    const line = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: s.sale.id } })
    const ret = (await refunds.registerReturn(org, manager, s.sale.id, { entryKey: 'ret-' + uuid(), reason: 'Devolução fictícia', lines: [{ orderLineId: line.id, quantity: 3, condition: 'SELLABLE' }] } as any)).returns[0]
    await refunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.sale.id, salesReturnId: ret.id, method: 'CASH', amountCents: 1000, sessionId: s.session, reason: 'Dinheiro' } as any)
    const pix = (await refunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.sale.id, salesReturnId: ret.id, method: 'PIX', amountCents: 500, reason: 'Pix' } as any)).refunds.find((r: any) => r.method === 'PIX')!
    expect(await entriesOf(pix.id)).toEqual([]) // pending: no movement yet
    await refunds.settle(org, manager, pix.id, 'CONFIRMED', 'E2E-1')
    expect(await entriesOf(pix.id)).toMatchObject([{ sourceType: 'POS_REFUND', amountCents: 500, method: 'PIX' }])
    const canceled = (await refunds.refund(org, manager, { entryKey: 'rf-' + uuid(), salesOrderId: s.sale.id, salesReturnId: ret.id, method: 'PIX', amountCents: 100, reason: 'Pix 2' } as any)).refunds.find((r: any) => r.amountCents === 100)!
    await refunds.settle(org, manager, canceled.id, 'CANCELED', 'Negado')
    expect(await entriesOf(canceled.id)).toEqual([])
  })

  it('keeps entries immutable, unique per source and backed by a verified document', async () => {
    const [entry] = await entriesOf(s.payment.id)
    await expect(db.$executeRaw`UPDATE "FinancialReceiptEntry" SET "amountCents" = 1 WHERE id = ${entry.id}`).rejects.toThrow(/não podem ser alteradas/)
    await expect(db.financialReceiptEntry.create({ data: { ...entry, id: uuid(), recordedVia: 'BACKFILL' } })).rejects.toThrow(/Unique|unique/)
    await expect(db.financialReceiptEntry.create({ data: { orgId: org, origin: 'CHARGES', sourceType: 'CHARGE_PAYMENT', sourceId: uuid(), kind: 'RECEIPT', method: 'PIX', amountCents: 99, currency: 'BRL', occurredAt: new Date(), recordedVia: 'LIVE' } })).rejects.toThrow(/sem documento de origem/)
    await expect(db.financialReceiptEntry.create({ data: { ...entry, id: uuid(), orgId: foreign, sourceId: s.payment.id } })).rejects.toThrow(/sem documento de origem/) // another tenant
    await expect(db.$executeRaw`UPDATE "Payment" SET "amountCents" = 1 WHERE id = ${s.payment.id}`).rejects.toThrow(/não podem ser alterados/)
    await expect(db.$executeRaw`UPDATE "PaymentRefund" SET "reversedAt" = NULL WHERE id = ${s.refund.id}`).rejects.toThrow(/não pode ser alterado/)
    await db.payment.update({ where: { id: s.payment.id }, data: { notes: 'Observação pode mudar' } }) // fields outside the ledger stay editable
  })

  it('reconciles legacy and ledger totals in parallel, blocks the KPI switch on divergence and backfills verified records', async () => {
    const clean = (await call('get', 'reconciliation').expect(200)).body
    expect(clean.status).toBe('MATCHED')
    expect(clean.totals.CHARGES).toMatchObject({ legacy: { receivedCents: 5000, refundedCents: 0 }, ledger: { receivedCents: 5000, refundedCents: 0 }, matches: true })
    expect(clean.totals.POS).toMatchObject({ legacy: { receivedCents: 3000, refundedCents: 1500 }, matches: true })
    // A historical payment recorded before the ledger existed (simulated with the trigger disabled).
    await db.$executeRawUnsafe('ALTER TABLE "Payment" DISABLE TRIGGER "Payment_ledger_record"')
    let legacyPayment: any
    try {
      legacyPayment = await db.payment.create({ data: { orgId: org, chargeId: s.charge.id, amountCents: 700, method: 'CARD', paidAt: new Date() } })
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "Payment" ENABLE TRIGGER "Payment_ledger_record"')
    }
    const diverged = (await call('get', 'reconciliation').expect(200)).body
    expect(diverged.status).toBe('DIVERGED')
    expect(diverged.totals.CHARGES).toMatchObject({ legacy: { receivedCents: 5700 }, ledger: { receivedCents: 5000 }, matches: false })
    expect(diverged.checks.find((c: any) => c.check === 'CHARGE_PAYMENT_WITHOUT_ENTRY')).toEqual({ check: 'CHARGE_PAYMENT_WITHOUT_ENTRY', count: 1, sample: [legacyPayment.id] })
    const blocked = (await call('post', 'kpi-source', { target: 'LEDGER' }).expect(409)).body
    expect(blocked.reconciliation.status).toBe('DIVERGED')
    expect((await call('get', 'kpi-source').expect(200)).body.kpiSource).toBe('LEGACY')
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'LEDGER_KPI_SWITCH_BLOCKED' } })).toBe(1)
    // Verified backfill (idempotent) resolves it.
    const [{ n }] = await db.$queryRaw<Array<{ n: number }>>`SELECT "nexo_ledger_backfill"(${org}) AS n`
    expect(Number(n)).toBe(1)
    const [{ again }] = await db.$queryRaw<Array<{ again: number }>>`SELECT "nexo_ledger_backfill"(${org}) AS again`
    expect(Number(again)).toBe(0)
    expect(await entriesOf(legacyPayment.id)).toMatchObject([{ recordedVia: 'BACKFILL', amountCents: 700 }])
    expect((await call('get', `reconciliation?month=${month}`).expect(200)).body.status).toBe('MATCHED')
    expect((await call('get', 'reconciliation').expect(200)).body.status).toBe('MATCHED')
  })

  it('switches KPIs to the ledger only after a clean reconciliation, with identical values, and back (rollback)', async () => {
    const legacyOverview = await finance.overview(org)
    const legacyMonth = await expenses.getMonthlyFinancialResult(org, month)
    const legacySeries = await finance.getRevenueByMonth(org)
    expect(legacyOverview.kpiSource).toBe('LEGACY')
    await call('post', 'kpi-source', { target: 'LEDGER' }, manager, 'MANAGER').expect(403) // ADMIN only
    const switched = (await call('post', 'kpi-source', { target: 'LEDGER' }).expect(201)).body
    expect(switched).toMatchObject({ kpiSource: 'LEDGER', reconciliationSnapshot: { totals: { CHARGES: { matches: true }, POS: { matches: true } } } })
    await call('post', 'kpi-source', { target: 'LEDGER' }).expect(201) // idempotent
    const ledgerOverview = await finance.overview(org)
    const ledgerMonth = await expenses.getMonthlyFinancialResult(org, month)
    const ledgerSeries = await finance.getRevenueByMonth(org)
    const pick = (o: any) => ({ paid: o.paidAmountCents, total: o.totalReceivedAmountCents, pos: o.posReceipts.netCents })
    expect(ledgerOverview.kpiSource).toBe('LEDGER')
    expect(pick(ledgerOverview)).toEqual(pick(legacyOverview))
    expect({ ...ledgerMonth, kpiSource: 'x' }).toEqual({ ...legacyMonth, kpiSource: 'x' })
    expect(ledgerSeries.map(({ kpiSource: _k, ...m }: any) => m)).toEqual(legacySeries)
    expect(pick(ledgerOverview)).toEqual({ paid: 5700, total: 5700 + 1500, pos: 1500 })
    await call('post', 'kpi-source', { target: 'LEGACY' }).expect(201)
    expect((await finance.overview(org)).kpiSource).toBe('LEGACY')
    await call('post', 'kpi-source', { target: 'LEDGER' }).expect(201)
  })

  it('settles non-cash receipts manually with fees, once, and distinguishes gross, received, refunds, fees and net', async () => {
    const pixReceipt = (await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'POS_PAYMENT', method: 'PIX' } }))
    const cashReceipt = (await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'POS_PAYMENT', method: 'CASH' } }))
    const today = new Date().toISOString()
    const key = 'st-' + uuid()
    await call('post', `entries/${cashReceipt.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 0, settledAt: today }).expect(400)
    await call('post', `entries/${pixReceipt.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 2001, settledAt: today }).expect(400)
    await call('post', `entries/${pixReceipt.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 10, settledAt: '2000-01-01T00:00:00.000Z' }).expect(400)
    await call('post', `entries/${pixReceipt.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 10, settledAt: today }, staff, 'STAFF').expect(403)
    const race = await Promise.all([1, 2].map(() => call('post', `entries/${pixReceipt.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 20, settledAt: today, reference: 'EXTRATO-1' })))
    expect(race.map((r) => r.status).sort()).toEqual([201, 409])
    const active = await db.receiptSettlement.findFirstOrThrow({ where: { entryId: pixReceipt.id, status: 'ACTIVE' } })
    expect(active).toMatchObject({ grossCents: 2000, feeCents: 20, netCents: 1980 })
    await expect(db.$executeRaw`UPDATE "ReceiptSettlement" SET "feeCents" = 1 WHERE id = ${active.id}`).rejects.toThrow()
    await call('post', `settlements/${active.id}/void`, { reason: 'Taxa informada errada' }).expect(201)
    await call('post', `settlements/${active.id}/void`, { reason: 'Taxa informada errada' }).expect(201) // idempotent
    const body = { entryKey: key, feeCents: 50, settledAt: today, reference: 'EXTRATO-2' }
    const settled = (await call('post', `entries/${pixReceipt.id}/settlements`, body).expect(201)).body
    expect(settled.settlements.map((x: any) => [x.status, x.feeCents])).toEqual([['VOIDED', 20], ['ACTIVE', 50]])
    await call('post', `entries/${pixReceipt.id}/settlements`, body).expect(201) // replay
    await call('post', `entries/${pixReceipt.id}/settlements`, { ...body, feeCents: 51 }).expect(409)
    const summary = (await call('get', `summary?month=${month}`).expect(200)).body
    const posRow = summary.rows.find((r: any) => r.origin === 'POS')
    expect(posRow).toMatchObject({ currency: 'BRL', grossSalesCents: 3000, receivedCents: 3000, refundedCents: 1500, netReceiptsCents: 1500, feesCents: 50, netAfterFeesCents: 1450, settledNetCents: 1950, pendingSettlementCount: 0, settlementFeesCents: 70, voidedFeesCents: 20, settlementsCount: 2, voidedSettlementsCount: 1 })
    const chargesRow = summary.rows.find((r: any) => r.origin === 'CHARGES')
    expect(chargesRow).toMatchObject({ receivedCents: 5700, refundedCents: 0, pendingSettlementCount: 2, pendingSettlementCents: 5700 })
    const pending = (await call('get', `entries?settlement=PENDING&month=${month}`).expect(200)).body
    expect(pending.items.map((i: any) => i.amountCents).sort((a: number, b: number) => a - b)).toEqual([700, 5000])
    expect((await call('get', 'entries?origin=PIX').expect(400)))
    expect((await call('get', 'summary', undefined, manager, 'MANAGER').expect(200)).body.kpiSource).toBe('LEDGER')
  })

  it('is isolated per organization and restricted by role', async () => {
    const pixReceipt = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'POS_PAYMENT', method: 'PIX' } })
    await call('post', `entries/${pixReceipt.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 0, settledAt: new Date().toISOString() }, admin, 'ADMIN', foreign).expect(404)
    const other = (await call('get', 'summary', undefined, admin, 'ADMIN', foreign).expect(200)).body
    expect(other.rows).toEqual([])
    expect((await call('get', 'reconciliation', undefined, admin, 'ADMIN', foreign).expect(200)).body.status).toBe('MATCHED')
    for (const role of ['STAFF', 'VIEWER']) await call('get', 'summary', undefined, uuid(), role).expect(403)
  })
})
