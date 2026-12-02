import { Test } from '@nestjs/testing'
import { UnauthorizedException, ValidationPipe } from '@nestjs/common'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { PosController, PosService } from '../commerce/pos'
import { PosRefundsController, PosRefundsService } from '../commerce/pos-refunds'
import { PosReportsController, PosReportsService } from '../commerce/pos-reports'
import { SalesOrdersService } from '../commerce/sales-orders'
import { PurchasesService } from '../commerce/purchases'
import { CommerceService } from '../commerce/commerce.service'
import { FinanceService } from './finance.service'
import { FinancialLedgerController, FinancialLedgerService } from './financial-ledger'
import { FinancialReportsController, FinancialReportsService } from './financial-reports'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { localDateTime } from '../common/finance/receipt-ledger'

/**
 * §31 — accountant exports of the receipts ledger, configurable financial alerts and the cash report by operator and
 * period, over a real PostgreSQL through HTTP: permissions, tenant isolation, CSV formula guard, keyset batches,
 * pagination, reconciliation with the ledger and immutability of the financial records.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Financial reports and cash report (§31)', () => {
  jest.setTimeout(60000)
  let app: any, db: PrismaClient
  const org = uuid(), foreign = uuid(), staff = uuid(), manager = uuid(), admin = uuid()
  const tz = 'America/Sao_Paulo'
  const s: Record<string, any> = {}
  const call = (method: 'get' | 'post', path: string, body?: object, who = manager, role = 'MANAGER', tenant = org) => {
    const r = request(app.getHttpServer())[method]('/' + path).set('x-test-actor', who).set('x-test-org', tenant).set('x-test-role', role)
    return body ? r.send(body) : r
  }
  const today = () => localDateTime(new Date(), tz).slice(0, 10)
  const month = () => today().slice(0, 7)
  /** Minimal RFC 4180 parser (quoted cells, doubled quotes, CRLF), enough to check the exported files. */
  const parse = (csv: string) => {
    const rows: string[][] = []
    let row: string[] = [], cell = '', quoted = false
    const text = csv.replace(/^﻿/, '')
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false
        else cell += c
      } else if (c === '"') quoted = true
      else if (c === ',') { row.push(cell); cell = '' }
      else if (c === '\r') { /* CRLF */ }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
      else cell += c
    }
    return rows
  }

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Relatórios §31 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: tz })) })
    const commerce = new CommerceService(db as any)
    const purchases = new PurchasesService(db as any)
    s.cabo = await commerce.createProduct(org, { sku: 'CABO-31', name: 'Cabo fictício', expectedCurrency: 'BRL', minQuantity: 0, costCents: 400, saleCents: 1000 } as any, admin)
    s.fita = await commerce.createProduct(org, { sku: 'FITA-31', name: 'Fita fictícia', expectedCurrency: 'BRL', minQuantity: 0, costCents: 100, saleCents: 350 } as any, admin)
    const supplier = await db.supplier.create({ data: { orgId: org, name: 'Fornecedor fictício §31' } })
    for (const prod of [s.cabo, s.fita]) {
      const po = await purchases.create(org, admin, { entryKey: 'po-' + uuid(), expectedCurrency: 'BRL', supplierId: supplier.id, lines: [{ productId: prod.id, quantity: 20, unitCostCents: 100 }] } as any)
      await purchases.receive(org, admin, po.id, { entryKey: 'rc-' + uuid(), lines: [{ lineId: po.lines[0].id, quantity: 20 }] } as any)
    }
    const module = await Test.createTestingModule({
      controllers: [PosReportsController, PosController, PosRefundsController, FinancialReportsController, FinancialLedgerController],
      providers: [PosService, PosRefundsService, PosReportsService, SalesOrdersService, FinancialLedgerService, FinancialReportsService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
    s.reports = module.get(FinancialReportsService)
    await db.user.create({ data: { id: staff, orgId: org, email: `operadora-${staff}@exemplo.invalid`, role: 'STAFF' } })
    await db.person.create({ data: { orgId: org, userId: staff, name: 'Operadora Fictícia', role: 'STAFF' } })

    // Staff session: opening 100,00; sale A = 2 CABO + 1 FITA (23,50: cash 13,50 tendered 20,00 + Pix 10,00); sale B = card 10,00.
    s.staffSession = (await call('post', 'commerce/pos/session', { entryKey: 'open-' + uuid(), expectedCurrency: 'BRL', openingCashCents: 10000 }, staff, 'STAFF').expect(201)).body.session.id
    s.saleA = (await call('post', 'commerce/pos/sales', { entryKey: 'sale-' + uuid(), expectedCurrency: 'BRL', lines: [{ productId: s.cabo.id, quantity: 2 }, { productId: s.fita.id, quantity: 1 }], payments: [{ method: 'CASH', amountCents: 1350, tenderedCents: 2000 }, { method: 'PIX', amountCents: 1000 }] }, staff, 'STAFF').expect(201)).body.order
    s.saleB = (await call('post', 'commerce/pos/sales', { entryKey: 'sale-' + uuid(), expectedCurrency: 'BRL', lines: [{ productId: s.cabo.id, quantity: 1 }], payments: [{ method: 'CARD', amountCents: 1000 }] }, staff, 'STAFF').expect(201)).body.order
    // Supply 20,00 reversed (mistake) and a withdrawal of 10,00.
    await call('post', 'commerce/pos/session/movements', { entryKey: 'mv-' + uuid(), kind: 'SUPPLY', amountCents: 2000, reason: 'Troco' }, staff, 'STAFF').expect(201)
    const supply = await db.cashMovement.findFirstOrThrow({ where: { orgId: org, sessionId: s.staffSession, kind: 'SUPPLY' } })
    await call('post', `commerce/pos/movements/${supply.id}/reverse`, { entryKey: 'rv-' + uuid(), reason: 'Lançado em dobro' }).expect(201)
    await call('post', 'commerce/pos/session/movements', { entryKey: 'mv-' + uuid(), kind: 'WITHDRAWAL', amountCents: 1000, reason: 'Sangria' }, staff, 'STAFF').expect(201)
    // Return of 2 CABO from sale A: 5,00 back in cash from the open staff drawer, 10,00 by Pix (pending confirmation).
    const line = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: s.saleA.id, productId: s.cabo.id } })
    const ret = (await call('post', `commerce/pos/sales/${s.saleA.id}/returns`, { entryKey: 'ret-' + uuid(), reason: 'Devolução fictícia', lines: [{ orderLineId: line.id, quantity: 2, condition: 'SELLABLE' }] }).expect(201)).body.returns[0]
    await call('post', 'commerce/pos/refunds', { entryKey: 'rf-' + uuid(), salesOrderId: s.saleA.id, salesReturnId: ret.id, method: 'CASH', amountCents: 500, sessionId: s.staffSession, reason: 'Dinheiro' }).expect(201)
    await call('post', 'commerce/pos/refunds', { entryKey: 'rf-' + uuid(), salesOrderId: s.saleA.id, salesReturnId: ret.id, method: 'PIX', amountCents: 1000, reason: 'Pix' }).expect(201)
    // Close: expected = 100 + 13,50 + 20 − 10 − 20 − 5 = 98,50; counted 98,00 → difference −0,50.
    s.closed = (await call('post', `commerce/pos/sessions/${s.staffSession}/close`, { countedCashCents: 9800 }, staff, 'STAFF').expect(201)).body
    // Manager session (stays open): sale C = 1 FITA by Pix.
    s.managerSession = (await call('post', 'commerce/pos/session', { entryKey: 'open-' + uuid(), expectedCurrency: 'BRL', openingCashCents: 500 }).expect(201)).body.session.id
    await call('post', 'commerce/pos/sales', { entryKey: 'sale-' + uuid(), expectedCurrency: 'BRL', lines: [{ productId: s.fita.id, quantity: 1 }], payments: [{ method: 'PIX', amountCents: 350 }] }).expect(201)
    // A charge payment (direct documents; the ledger trigger records it) and another company's receipt.
    const customer = await db.customer.create({ data: { orgId: org, name: '=HYPERLINK("http://exemplo.invalid")', phone: '11900000031' } })
    const charge = await db.charge.create({ data: { orgId: org, customerId: customer.id, amountCents: 12345, dueDate: new Date(), status: 'PAID', paidAt: new Date() } })
    await db.payment.create({ data: { orgId: org, chargeId: charge.id, amountCents: 12345, method: 'TRANSFER', paidAt: new Date() } })
    const other = await db.customer.create({ data: { orgId: foreign, name: 'Outra empresa', phone: '11900000032' } })
    const otherCharge = await db.charge.create({ data: { orgId: foreign, customerId: other.id, amountCents: 999, dueDate: new Date(), status: 'PAID', paidAt: new Date() } })
    s.foreignPayment = await db.payment.create({ data: { orgId: foreign, chargeId: otherCharge.id, amountCents: 999, method: 'PIX', paidAt: new Date() } })
    // Settlements: the card receipt with a formula-like reference; the Pix of sale A settled and then voided.
    const card = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'POS_PAYMENT', method: 'CARD' } })
    await call('post', `finance/ledger/entries/${card.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 30, settledAt: new Date().toISOString(), reference: '=SUM(A1:A9)' }).expect(201)
    const pixA = await db.financialReceiptEntry.findFirstOrThrow({ where: { orgId: org, sourceType: 'POS_PAYMENT', method: 'PIX', amountCents: 1000 } })
    const settled = (await call('post', `finance/ledger/entries/${pixA.id}/settlements`, { entryKey: 'st-' + uuid(), feeCents: 0, settledAt: new Date().toISOString(), reference: 'EXTRATO 31' }).expect(201)).body
    await call('post', `finance/ledger/settlements/${settled.settlements[0].id}/void`, { reason: 'Lançada na entrada errada' }).expect(201)
    s.entriesBefore = await db.financialReceiptEntry.count({ where: { orgId: org } })
  })

  afterAll(async () => {
    await app?.close()
    const where = { orgId: { in: [org, foreign] } }
    for (const model of [
      'auditEvent', 'financialAlertSetting', 'receiptSettlement', 'financialReceiptEntry', 'posRefund', 'payment', 'charge', 'posPayment', 'stockMovement', 'salesReturnLine', 'salesReturn',
      'shipmentLine', 'shipment', 'stockReservation', 'salesOrderLine', 'salesOrder',
    ]) await (db as any)[model].deleteMany({ where })
    await db.cashMovement.deleteMany({ where: { ...where, kind: 'REVERSAL' } })
    for (const model of ['cashMovement', 'cashRegisterSession', 'productCostRevision', 'productPriceRevision', 'purchaseReceiptLine', 'purchaseReceipt', 'purchaseOrderLine', 'purchaseOrder', 'supplierProduct', 'supplier', 'person', 'user'])
      await (db as any)[model].deleteMany({ where })
    await db.inventoryProduct.deleteMany({ where })
    await db.customer.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('restricts exports, alerts and the cash report to ADMIN/MANAGER; alert limits to ADMIN', async () => {
    const paths = [`finance/ledger/exports/entries?month=${month()}`, `finance/ledger/exports/settlements?month=${month()}`, 'finance/ledger/alerts', `commerce/pos/reports/cash?from=${today()}&to=${today()}`, `commerce/pos/reports/cash/export?from=${today()}&to=${today()}`]
    for (const [who, role] of [[staff, 'STAFF'], [uuid(), 'VIEWER']] as const) for (const path of paths) await call('get', path, undefined, who, role).expect(403)
    for (const path of paths) await call('get', path).expect(200)
    await call('post', 'finance/ledger/alerts/settings', { settlementOverdueDays: 10, pendingRefundDays: 5 }).expect(403)
    await call('post', 'finance/ledger/alerts/settings', { settlementOverdueDays: 0, pendingRefundDays: 5 }, admin, 'ADMIN').expect(400)
    await call('post', 'finance/ledger/alerts/settings', { settlementOverdueDays: 7, pendingRefundDays: 3, extra: 1 }, admin, 'ADMIN').expect(400)
  })

  it('exports the ledger entries of the month: local time, signed amounts, settlement, isolation and formula guard', async () => {
    const res = (await call('get', `finance/ledger/exports/entries?month=${month()}`).expect(200)).body
    expect(res.filename).toBe(`razao-recebimentos-${month()}.csv`)
    expect(res.csv.startsWith('﻿')).toBe(true)
    const [header, ...rows] = parse(res.csv)
    expect(header.slice(0, 9)).toEqual(['Data (fuso da empresa)', 'Origem', 'Documento', 'Documento ID', 'Natureza', 'Forma', 'Moeda', 'Valor', 'Valor em centavos'])
    const entries = await db.financialReceiptEntry.findMany({ where: { orgId: org } })
    expect(rows).toHaveLength(entries.length)
    expect(res.rows).toBe(entries.length)
    expect(res.csv).not.toContain(s.foreignPayment.id)
    // Reconciliation: the signed cents of the file add up to the ledger net (received − refunds) of the month.
    const summary = (await call('get', `finance/ledger/summary?month=${month()}`).expect(200)).body
    const net = summary.rows.reduce((n: number, r: any) => n + r.netReceiptsCents, 0)
    expect(rows.reduce((n, r) => n + Number(r[8]), 0)).toBe(net)
    // Refunds negative; local wall-clock date in the organization timezone.
    const cashRefund = rows.find((r) => r[2] === 'Reembolso do PDV' && r[5] === 'Dinheiro')!
    expect(cashRefund).toBeDefined()
    expect([cashRefund[7], cashRefund[8]]).toEqual(['-5', '-500'])
    const transfer = rows.find((r) => r[5] === 'Transferência')!
    expect(transfer[7]).toBe('123.45')
    const entry = entries.find((e) => e.method === 'TRANSFER')!
    expect(transfer[0]).toBe(localDateTime(entry.occurredAt, tz))
    // Settlement columns; the user-typed reference cannot become a spreadsheet formula.
    const card = rows.find((r) => r[5] === 'Cartão')!
    expect(card.slice(9, 14)).toEqual(['Liquidado', expect.any(String), '0.3', '9.7', "'=SUM(A1:A9)"])
    expect(rows.find((r) => r[5] === 'Pix' && r[8] === '1000')![9]).toBe('Pendente') // the voided settlement does not count
    expect(rows.find((r) => r[5] === 'Dinheiro' && r[4] === 'Recebimento')![9]).toBe('Não se aplica')
    // Filter by origin, and the same file in tiny keyset batches (no row lost or repeated).
    const charges = (await call('get', `finance/ledger/exports/entries?month=${month()}&origin=CHARGES`).expect(200)).body
    expect(charges.rows).toBe(1)
    const service: FinancialReportsService = s.reports
    service.batchSize = 2
    try {
      const batched = await service.entriesCsv(org, admin, { month: month() })
      expect(batched.csv).toBe(res.csv)
    } finally {
      service.batchSize = 2000
    }
    // Another company exports only its own receipt.
    const foreignCsv = (await call('get', `finance/ledger/exports/entries?month=${month()}`, undefined, admin, 'ADMIN', foreign).expect(200)).body
    expect(foreignCsv.rows).toBe(1)
    expect(foreignCsv.csv).toContain(s.foreignPayment.id)
  })

  it('validates the export period and range limits', async () => {
    for (const q of ['', `month=${month()}&from=${today()}&to=${today()}`, 'month=2026-13', 'from=2026-12-02&to=2026-12-01', 'from=2025-01-01&to=2026-12-31', 'from=2026-02-30&to=2026-03-01', `month=${month()}&origin=MARKETPLACE`])
      await call('get', `finance/ledger/exports/entries?${q}`).expect(400)
    const range = (await call('get', `finance/ledger/exports/entries?from=${today()}&to=${today()}`).expect(200)).body
    expect(range.filename).toBe(`razao-recebimentos-${today()}_a_${today()}.csv`)
  })

  it('exports settlements by settlement date, active and voided, with the void reason', async () => {
    const res = (await call('get', `finance/ledger/exports/settlements?month=${month()}`).expect(200)).body
    const [header, ...rows] = parse(res.csv)
    expect(header[1]).toBe('Situação')
    expect(rows.map((r) => r[1]).sort()).toEqual(['Anulada', 'Ativa'])
    expect(rows.find((r) => r[1] === 'Anulada')![11]).toBe('Lançada na entrada errada')
    expect(rows.find((r) => r[1] === 'Ativa')!.slice(5, 9)).toEqual(['10', '0.3', '9.7', "'=SUM(A1:A9)"])
    expect((await call('get', `finance/ledger/exports/settlements?month=${month()}`, undefined, admin, 'ADMIN', foreign).expect(200)).body.rows).toBe(0)
  })

  it('alerts on unsettled receipts and pending refunds with the organization limits (configurable, audited)', async () => {
    const service: FinancialReportsService = s.reports
    const fresh = (await call('get', 'finance/ledger/alerts').expect(200)).body
    expect(fresh).toMatchObject({ settings: { settlementOverdueDays: 7, pendingRefundDays: 3, configured: false }, overdueSettlements: { count: 0 }, pendingRefunds: { count: 0 } })
    const later = await service.alerts(org, new Date(Date.now() + 8 * 86_400_000))
    // Unsettled non-cash receipts: Pix 10,00 (settlement voided), Pix 3,50 (sale C) and the transfer 123,45; the card is settled.
    expect(later.overdueSettlements).toMatchObject({ count: 3, byCurrency: [{ currency: 'BRL', count: 3, amountCents: 1000 + 350 + 12345 }] })
    expect(later.overdueSettlements.items.every((i) => i.ageDays >= 8 && i.method !== 'CASH')).toBe(true)
    expect(later.pendingRefunds).toMatchObject({ count: 1, byCurrency: [{ currency: 'BRL', count: 1, amountCents: 1000 }] })
    const configured = (await call('post', 'finance/ledger/alerts/settings', { settlementOverdueDays: 30, pendingRefundDays: 10 }, admin, 'ADMIN').expect(201)).body
    expect(configured.settings).toMatchObject({ settlementOverdueDays: 30, pendingRefundDays: 10, configured: true })
    const quiet = await service.alerts(org, new Date(Date.now() + 8 * 86_400_000))
    expect([quiet.overdueSettlements.count, quiet.pendingRefunds.count]).toEqual([0, 0])
    expect((await service.alerts(org, new Date(Date.now() + 31 * 86_400_000))).overdueSettlements.count).toBe(3)
    expect((await service.alerts(foreign, new Date(Date.now() + 31 * 86_400_000))).settings.settlementOverdueDays).toBe(7)
    await expect(db.financialAlertSetting.update({ where: { orgId: org }, data: { pendingRefundDays: 0 } })).rejects.toThrow()
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, action: 'FINANCIAL_ALERT_SETTINGS_CHANGED' } })
    expect(audit.metadata).toMatchObject({ before: { settlementOverdueDays: 7, pendingRefundDays: 3 }, after: { settlementOverdueDays: 30, pendingRefundDays: 10 } })
  })

  it('reports cash by operator and period: sales, methods, supplies, reversals, refunds and closing difference', async () => {
    const r = (await call('get', `commerce/pos/reports/cash?from=${today()}&to=${today()}`).expect(200)).body
    expect(r.ledgerCheck).toEqual({ paymentsCents: 1350 + 1000 + 1000 + 350, ledgerCents: 3700, matches: true })
    const op = r.operators.find((o: any) => o.operatorUserId === staff)
    expect(op).toMatchObject({
      operatorName: 'Operadora Fictícia', currency: 'BRL', sessions: 1, openSessions: 0, salesCount: 2, totalSoldCents: 3350,
      receivedByMethod: { CASH: 1350, PIX: 1000, CARD: 1000, TRANSFER: 0, OTHER: 0 }, changeGivenCents: 650,
      suppliesCents: 2000, reversedSuppliesCents: 2000, withdrawalsCents: 1000, reversedWithdrawalsCents: 0, reversalsCount: 1,
      cashRefundsCents: 500, refundsOnSales: { confirmedCents: 500, pendingCents: 1000, canceledCount: 0 },
      closedSessions: 1, expectedCents: 9850, countedCents: 9800, differenceCents: -50, sessionsWithDifference: 1,
    })
    expect(s.closed.cash).toMatchObject({ expectedCents: 9850, differenceCents: -50 }) // same figures as the POS close
    const mgr = r.operators.find((o: any) => o.operatorUserId === manager)
    expect(mgr).toMatchObject({ sessions: 1, openSessions: 1, totalSoldCents: 350, closedSessions: 0, differenceCents: 0 })
    expect(r.sessions.items.find((i: any) => i.id === s.managerSession).expectedNowCents).toBe(500)
    expect(r.totalsByCurrency).toEqual([expect.objectContaining({ currency: 'BRL', sessions: 2, totalSoldCents: 3700, differenceCents: -50 })])
    // Operator filter, pagination, another company, invalid input.
    const only = (await call('get', `commerce/pos/reports/cash?from=${today()}&to=${today()}&operatorUserId=${staff}`).expect(200)).body
    expect(only.operators.map((o: any) => o.operatorUserId)).toEqual([staff])
    expect((await call('get', `commerce/pos/reports/cash?from=${today()}&to=${today()}&page=2`).expect(200)).body.sessions).toMatchObject({ page: 2, pages: 1, total: 2, items: [] })
    expect((await call('get', `commerce/pos/reports/cash?from=${today()}&to=${today()}`, undefined, admin, 'ADMIN', foreign).expect(200)).body.operators).toEqual([])
    for (const q of ['', `from=${today()}`, 'from=2026-01-01&to=2026-12-31', `from=${today()}&to=${today()}&operatorUserId=nao-uuid`]) await call('get', `commerce/pos/reports/cash?${q}`).expect(400)
    // CSV of the sessions.
    const file = (await call('get', `commerce/pos/reports/cash/export?from=${today()}&to=${today()}`).expect(200)).body
    const [header, ...rows] = parse(file.csv)
    expect(rows).toHaveLength(2)
    const closedRow = rows.find((row) => row[2] === 'Fechada')!
    expect(closedRow[0]).toBe('Operadora Fictícia')
    expect(closedRow.slice(header.indexOf('Esperado'), header.indexOf('Diferença') + 1)).toEqual(['98.5', '98', '-0.5'])
  })

  it('never changes a financial record: entries unchanged, reconciliation matched, exports audited', async () => {
    expect(await db.financialReceiptEntry.count({ where: { orgId: org } })).toBe(s.entriesBefore)
    const recon = (await call('get', 'finance/ledger/reconciliation').expect(200)).body
    expect(recon.status).toBe('MATCHED')
    const exports = await db.auditEvent.findMany({ where: { orgId: org, action: { in: ['FINANCIAL_LEDGER_EXPORTED', 'CASH_REPORT_EXPORTED'] } } })
    expect(exports.length).toBeGreaterThanOrEqual(5)
    expect(exports.every((e) => (e.metadata as any).format === 'csv')).toBe(true)
  })
})
