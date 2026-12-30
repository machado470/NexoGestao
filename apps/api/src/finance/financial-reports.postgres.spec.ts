import { Test } from '@nestjs/testing'
import { UnauthorizedException, ValidationPipe } from '@nestjs/common'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { PosController, PosService } from '../commerce/pos'
import { PosRefundsController, PosRefundsService } from '../commerce/pos-refunds'
import { PosSalesController, PosSalesService } from '../commerce/pos-sales'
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
      controllers: [PosReportsController, PosSalesController, PosController, PosRefundsController, FinancialReportsController, FinancialLedgerController],
      providers: [PosService, PosSalesService, PosRefundsService, PosReportsService, SalesOrdersService, FinancialLedgerService, FinancialReportsService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
    // Return of 1 CABO + 1 FITA from sale A, 13,50: all of it in cash, from the open staff drawer. Then the other CABO, 10,00 by Pix (pending).
    const lineOf = (product: any) => db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: s.saleA.id, productId: product.id } })
    const [cabo, fita] = [await lineOf(s.cabo), await lineOf(s.fita)]
    const back = (expectedCents: number, lines: any[]) =>
      call('post', `commerce/pos/sales/${s.saleA.id}/return-refund`, { entryKey: 'ret-' + uuid(), reason: 'Devolução fictícia', sessionId: s.staffSession, expectedCents, lines: lines.map((l) => ({ orderLineId: l.id, quantity: 1, condition: 'SELLABLE' })) }).expect(201)
    await back(1350, [cabo, fita])
    await back(1000, [cabo])
    // Close: expected = 100 + 13,50 + 20 − 10 − 20 − 13,50 = 90,00; counted 89,50 → difference −0,50.
    s.closed = (await call('post', `commerce/pos/sessions/${s.staffSession}/close`, { countedCashCents: 8950 }, staff, 'STAFF').expect(201)).body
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
    const paths = [`finance/ledger/exports/entries?month=${month()}`, `finance/ledger/exports/settlements?month=${month()}`, 'finance/ledger/alerts', 'commerce/pos/sessions', `commerce/pos/reports/cash/export?from=${today()}&to=${today()}`]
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
    expect([cashRefund[7], cashRefund[8]]).toEqual(['-13.5', '-1350'])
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

  it('lists the registers of the team, open ones first, without revealing what is expected in an open drawer (Lote 7)', async () => {
    expect(s.closed.cash).toMatchObject({ expectedCents: 9000, countedCents: 8950, differenceCents: -50, cashSalesCents: 1350, cashRefundsCents: 1350, changeGivenCents: 650 })
    const team = async (q = '', who = manager, role = 'MANAGER', tenant = org) => (await call('get', `commerce/pos/sessions${q}`, undefined, who, role, tenant).expect(200)).body
    const r = await team()
    expect(r).toMatchObject({
      currency: 'BRL', total: 2, page: 1, pages: 1, pendingRefunds: { count: 1, cents: 1000 },
      totals: { all: { count: 2, soldCents: 3350 + 350 }, open: { count: 1, stale: 0 }, difference: { count: 1, cents: -50 } },
    })
    expect(r.items.map((i: any) => i.id)).toEqual([s.managerSession, s.staffSession])
    expect(r.items[0]).toMatchObject({ status: 'OPEN', stale: false, salesCount: 1, totalSoldCents: 350, expectedCashCents: null, countedCashCents: null, differenceCents: null })
    expect(r.items[1]).toMatchObject({ operatorName: 'Operadora Fictícia', salesCount: 2, totalSoldCents: 3350, expectedCashCents: 9000, countedCashCents: 8950, differenceCents: -50 })
    expect(r.operators).toEqual([{ id: staff, name: 'Operadora Fictícia' }, { id: manager, name: null }])
    expect((await team('?situation=open')).items.map((i: any) => i.id)).toEqual([s.managerSession])
    expect((await team('?situation=difference')).items.map((i: any) => i.id)).toEqual([s.staffSession])
    expect(await team(`?operatorUserId=${staff}&days=90`)).toMatchObject({ total: 1, totals: { all: { soldCents: 3350 }, open: { count: 0 } } })
    expect(await team('?page=2')).toMatchObject({ page: 2, pages: 1, total: 2, items: [] })
    expect(await team('', admin, 'ADMIN', foreign)).toMatchObject({ total: 0, items: [], operators: [], pendingRefunds: { count: 0, cents: 0 } })
    for (const q of ['?days=8', '?situation=closed', '?operatorUserId=nao-uuid', '?page=0', '?extra=1']) await call('get', `commerce/pos/sessions${q}`).expect(400)
    // Um caixa esquecido aparece mesmo fora do período.
    await db.$executeRawUnsafe(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "CashRegisterSession" SET "openedAt" = "openedAt" - interval '40 days' WHERE id = '${s.managerSession}'; END $$`)
    expect(await team()).toMatchObject({ total: 2, totals: { all: { soldCents: 3700 }, open: { count: 1, stale: 1 } }, items: [{ id: s.managerSession, stale: true, totalSoldCents: 350 }, { id: s.staffSession }] })
    await db.$executeRawUnsafe(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "CashRegisterSession" SET "openedAt" = "openedAt" + interval '40 days' WHERE id = '${s.managerSession}'; END $$`)
  })

  it('exports the registers of the period: the same figures as the close, blank where the drawer is still open', async () => {
    const path = (q: string) => `commerce/pos/reports/cash/export?${q}`
    const file = (await call('get', path(`from=${today()}&to=${today()}`)).expect(200)).body
    const [header, ...rows] = parse(file.csv)
    expect(rows).toHaveLength(2)
    const of = (row: string[]) => Object.fromEntries(header.map((name, index) => [name, row[index]]))
    expect(of(rows.find((row) => row[2] === 'Fechada')!)).toMatchObject({
      Operador: 'Operadora Fictícia', Moeda: 'BRL', Vendas: '2', 'Total vendido': '33.5', 'Recebido Dinheiro': '13.5', 'Recebido Pix': '10', 'Recebido Cartão': '10', 'Recebido Transferência': '0',
      Troco: '6.5', 'Fundo de abertura': '100', Suprimentos: '20', Sangrias: '10', 'Estornos de suprimento': '20', 'Estornos de sangria': '0', 'Reembolsos em dinheiro': '13.5',
      'Reembolsos confirmados das vendas': '13.5', 'Reembolsos pendentes das vendas': '10', Esperado: '90', Contado: '89.5', Diferença: '-0.5', 'Sessão ID': s.staffSession,
    })
    expect(of(rows.find((row) => row[2] === 'Aberta')!)).toMatchObject({
      Vendas: '1', 'Total vendido': '3.5', 'Fundo de abertura': '5', 'Recebido Dinheiro': '', Troco: '', 'Reembolsos em dinheiro': '', Esperado: '', Contado: '', Diferença: '',
    })
    const only = parse((await call('get', path(`from=${today()}&to=${today()}&operatorUserId=${staff}`)).expect(200)).body.csv)
    expect(only).toHaveLength(2)
    expect(parse((await call('get', path(`from=${today()}&to=${today()}`), undefined, admin, 'ADMIN', foreign).expect(200)).body.csv)).toHaveLength(1)
    for (const q of ['', `from=${today()}`, 'from=2026-01-01&to=2026-12-31', `from=${today()}&to=${today()}&operatorUserId=nao-uuid`]) await call('get', path(q)).expect(400)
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
