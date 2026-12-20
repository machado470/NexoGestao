import { Test } from '@nestjs/testing'
import { UnauthorizedException } from '@nestjs/common'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { FinancialLedgerService } from './financial-ledger'
import { FinancialLedgerMonitorService } from './financial-ledger-monitor'
import { FinancialReportsService } from './financial-reports'
import { FinancialDiagnosticsService } from './financial-diagnostics'
import { ExpensesService } from '../expenses/expenses.service'
import { PrismaService } from '../prisma/prisma.service'
import { InternalStatsController } from '../health/internal-stats.controller'
import { OperationalDiagnosticsService } from '../health/operational-diagnostics.service'
import { OperationalSignalsService } from '../health/operational-signals.service'
import { QueueService } from '../queue/queue.service'
import { WhatsAppObservabilityService } from '../common/metrics/whatsapp-observability.service'
import { QueueObservabilityService } from '../common/metrics/queue-observability.service'
import { QueueMetricsExporterService } from '../common/metrics/queue-metrics-exporter.service'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { localParts, zonedAt } from '../common/finance/receipt-ledger'

/**
 * §33 — (1) a settlement voided in a later month no longer changes the fees of the month it was settled in (the void is
 * a reversal in the month of the void); (2) /internal/operational-signals: canonical roles, financial signals only for
 * ADMIN/MANAGER, organization always from the session (real RolesGuard/ActiveUserGuard against PostgreSQL).
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Ledger fees with void reversal and operational-signal roles (§33)', () => {
  const tz = 'America/Sao_Paulo'
  let app: any, db: PrismaClient, ledger: FinancialLedgerService, expenses: ExpensesService
  const org = uuid(), foreign = uuid()
  const users = { admin: uuid(), manager: uuid(), staff: uuid(), viewer: uuid(), contractor: uuid(), inactive: uuid(), foreignAdmin: uuid() }
  const s: Record<string, any> = {}
  const now = new Date()
  const p = localParts(now, tz)
  const two = (n: number) => String(n).padStart(2, '0')
  const current = `${p.year}-${two(p.month)}`
  const prevDate = new Date(Date.UTC(p.year, p.month - 2, 1))
  const previous = `${prevDate.getUTCFullYear()}-${two(prevDate.getUTCMonth() + 1)}`
  // 10th of the previous local month at noon; settlement at 23:30 local of the previous month's last day (already the
  // 1st in UTC: the month is the company's, not UTC's).
  const paidAt = zonedAt(prevDate.getUTCFullYear(), prevDate.getUTCMonth() + 1, 10, 12, tz)
  const settledLate = new Date(zonedAt(p.year, p.month, 1, 0, tz).getTime() - 30 * 60_000)

  const pay = async (orgId: string, amountCents: number, at: Date, method: 'PIX' | 'CARD' = 'CARD') => {
    const charge = await db.charge.create({ data: { orgId, customerId: s[`customer-${orgId}`], amountCents, currency: 'BRL', dueDate: at, status: 'PAID', paidAt: at } })
    const payment = await db.payment.create({ data: { orgId, chargeId: charge.id, amountCents, method, paidAt: at } })
    return db.financialReceiptEntry.findFirstOrThrow({ where: { orgId, sourceId: payment.id } })
  }
  const row = async (month?: string, orgId = org) => (await ledger.summary(orgId, month)).rows.find((r: any) => r.origin === 'CHARGES' && r.currency === 'BRL')
  // Closed-month figures (fees and settlements). `pendingSettlement*` is, by definition, the receipt's current state.
  const closed = (r: any) => {
    const { pendingSettlementCents, pendingSettlementCount, ...rest } = r
    void pendingSettlementCents; void pendingSettlementCount
    return rest
  }
  const get = (path: string, who: string, role: string, tenant = org) =>
    request(app.getHttpServer()).get('/internal/operational-signals' + path).set('x-test-actor', who).set('x-test-role', role).set('x-test-org', tenant)

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Taxas §33 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: tz })) })
    const list: Array<[string, string, string, boolean]> = [
      [users.admin, org, 'ADMIN', true], [users.manager, org, 'MANAGER', true], [users.staff, org, 'STAFF', true], [users.viewer, org, 'VIEWER', true],
      [users.contractor, org, 'CONTRACTOR', true], [users.inactive, org, 'MANAGER', false], [users.foreignAdmin, foreign, 'ADMIN', true],
    ]
    await db.user.createMany({ data: list.map(([id, orgId, role, active]) => ({ id, orgId, role: role as any, active, email: `u-${id}@exemplo.invalid` })) })
    for (const o of [org, foreign]) s[`customer-${o}`] = (await db.customer.create({ data: { orgId: o, name: 'Cliente Fictício §33', phone: '1190001' + o.slice(0, 4) } })).id
    const module = await Test.createTestingModule({
      controllers: [InternalStatsController],
      providers: [
        FinancialLedgerService, FinancialLedgerMonitorService, FinancialReportsService, FinancialDiagnosticsService, OperationalDiagnosticsService, OperationalSignalsService,
        RolesGuard, ActiveUserGuard,
        { provide: PrismaService, useValue: db },
        { provide: QueueService, useValue: {} }, { provide: WhatsAppObservabilityService, useValue: {} },
        { provide: QueueObservabilityService, useValue: {} }, { provide: QueueMetricsExporterService, useValue: {} },
      ],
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
    await app.init()
    ledger = module.get(FinancialLedgerService)
    expenses = new ExpensesService(db as any, {} as any)
  })

  afterAll(async () => {
    await app?.close()
    const where = { orgId: { in: [org, foreign] } }
    for (const m of ['auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'payment', 'charge', 'customer', 'user']) await (db as any)[m].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('a later void is a reversal in the month of the void; the settled month never changes', async () => {
    const entry = await pay(org, 10000, paidAt)
    await ledger.settle(org, users.admin, entry.id, { entryKey: 'st-' + uuid(), feeCents: 250, settledAt: settledLate.toISOString(), reference: 'EXTRATO-FICTICIO' } as any)
    const beforeVoid = await row(previous)
    expect(beforeVoid).toMatchObject({ receivedCents: 10000, feesCents: 250, settlementFeesCents: 250, voidedFeesCents: 0, netAfterFeesCents: 9750, settledNetCents: 9750, settlementsCount: 1, voidedSettlementsCount: 0 })
    expect(await row(current)).toBeUndefined() // 23:30 local of the last day belongs to the previous month

    const settlement = await db.receiptSettlement.findFirstOrThrow({ where: { orgId: org, entryId: entry.id, status: 'ACTIVE' } })
    await ledger.voidSettlement(org, users.admin, settlement.id, { reason: 'Taxa informada errada' } as any)
    // Before §33 the previous month dropped to 0 fees here.
    expect(closed(await row(previous))).toEqual(closed(beforeVoid))
    expect(await row(previous)).toMatchObject({ pendingSettlementCount: 1 }) // pending again, now
    expect(await row(current)).toMatchObject({ receivedCents: 0, feesCents: -250, settlementFeesCents: 0, voidedFeesCents: 250, voidedSettlementsCount: 1, settledNetCents: -9750, netAfterFeesCents: 250 })
    expect(await row()).toMatchObject({ feesCents: 0, settledNetCents: 0, settlementsCount: 1, voidedSettlementsCount: 1 })

    // Re-settled this month with the right fee: this month = −250 + 300; the previous month still unchanged.
    await ledger.settle(org, users.admin, entry.id, { entryKey: 'st-' + uuid(), feeCents: 300, settledAt: now.toISOString() } as any)
    expect(await row(current)).toMatchObject({ feesCents: 50, settlementFeesCents: 300, voidedFeesCents: 250, settlementsCount: 1 })
    expect(await row(previous)).toEqual(beforeVoid) // settled again: identical, pending included
    // All periods: exactly the ACTIVE settlements (the behavior before §33 without a period).
    const active = await db.receiptSettlement.aggregate({ where: { orgId: org, status: 'ACTIVE' }, _sum: { feeCents: true, netCents: true } })
    expect(await row()).toMatchObject({ feesCents: active._sum.feeCents, settledNetCents: active._sum.netCents })
    // The accountant's settlements file of each month reproduces the month's fees (sum of the §33 effect column).
    const reports = app.get(FinancialReportsService)
    const csv = async (month: string) => {
      const out = await reports.settlementsCsv(org, users.admin, { month })
      const [header, ...rows] = out.csv.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean).map((l: string) => l.split(',').map((c) => c.replace(/^"|"$/g, '')))
      return { header, rows }
    }
    const prevFile = await csv(previous)
    expect(prevFile.header.slice(-2)).toEqual(['Efeito na taxa do período', 'Efeito no líquido liquidado do período'])
    expect(prevFile.rows.map((r) => [r[1], r.at(-2)])).toEqual([['Anulada', '2.5']])
    const curFile = await csv(current)
    expect(curFile.rows.map((r) => [r[1], r.at(-2)]).sort()).toEqual([['Anulação de liquidação de outro período', '-2.5'], ['Ativa', '3']])
    const effect = (rows: string[][]) => Math.round(rows.reduce((t, r) => t + Number(r.at(-2)), 0) * 100)
    expect(effect(curFile.rows)).toBe((await row(current))!.feesCents)
    expect(effect(prevFile.rows)).toBe((await row(previous))!.feesCents)
    const sum = await ledger.summary(org, current)
    expect(sum.feesBasis).toBe('SETTLEMENT_DATE_WITH_VOID_REVERSAL')
    expect(sum.definitions.fees).toMatch(/anulação/)
  })

  it('preserves records, the monthly result before fees and the reconciliation', async () => {
    const entries = await db.financialReceiptEntry.count({ where: { orgId: org } })
    const settlements = await db.receiptSettlement.findMany({ where: { orgId: org }, orderBy: { createdAt: 'asc' }, select: { status: true, feeCents: true } })
    expect(settlements).toEqual([{ status: 'VOIDED', feeCents: 250 }, { status: 'ACTIVE', feeCents: 300 }])
    expect(entries).toBe(1)
    const result: any = await expenses.getMonthlyFinancialResult(org, previous)
    // §34 — ADR 0006 option B approved: the result before fees is preserved and the result after fees reads the same
    // fees as the ledger summary (settlement date, void as a reversal in the month of the void).
    expect(result.netMonthlyResult).toBe(10000)
    expect(result).toMatchObject({ feesMonth: 250, netMonthlyResultAfterFees: 9750, feesBasis: 'SETTLEMENT_DATE_WITH_VOID_REVERSAL' })
    expect(result.feesMonth).toBe((await row(previous))!.feesCents)
    const cur: any = await expenses.getMonthlyFinancialResult(org, current)
    expect(cur).toMatchObject({ netMonthlyResult: 0, feesMonth: 50, netMonthlyResultAfterFees: -50, feesBreakdown: { settlementFeesCents: 300, voidedFeesCents: 250 } })
    expect((await ledger.reconcile(org)).status).toBe('MATCHED')
    // Another company sees nothing.
    expect(await row(undefined, foreign)).toBeUndefined()
  })

  it('operational signals: canonical roles, financial signals only for finance readers, organization from the session', async () => {
    // An old unsettled card receipt → SETTLEMENTS_OVERDUE (financial, with amounts) and an overdue charge.
    await pay(org, 4000, new Date(Date.now() - 20 * 86_400_000))
    await db.charge.create({ data: { orgId: org, customerId: s[`customer-${org}`], amountCents: 777, currency: 'BRL', dueDate: new Date(Date.now() - 40 * 86_400_000), status: 'OVERDUE' } })

    const full = (await get('?limit=50', users.admin, 'ADMIN').expect(200)).body
    expect(full.orgId).toBe(org)
    expect(full.signals.map((x: any) => x.reason)).toEqual(expect.arrayContaining(['SETTLEMENTS_OVERDUE', 'CHARGE_OVERDUE']))
    const managerView = (await get('?limit=50', users.manager, 'MANAGER').expect(200)).body
    expect(managerView.totalSignals).toBe(full.totalSignals)

    for (const [who, role] of [[users.staff, 'STAFF'], [users.viewer, 'VIEWER']]) {
      const body = (await get('?limit=50', who, role).expect(200)).body
      expect(body.signals.filter((x: any) => OperationalSignalsService.isFinancial(x))).toEqual([])
      expect(JSON.stringify(body)).not.toMatch(/amountCents|byCurrency|SETTLEMENTS_OVERDUE|CHARGE_OVERDUE/)
      const best = (await get('/next-best-action', who, role).expect(200)).body
      expect(best?.routeHint ?? '').not.toMatch(/financ|\/pos/)
    }
    const adminBest = (await get('/next-best-action', users.admin, 'ADMIN').expect(200)).body
    expect(adminBest.area).toBe('FINANCE')

    // CONTRACTOR, non-canonical aliases, inactive users and a session claiming another company are refused.
    await get('', users.contractor, 'CONTRACTOR').expect(403)
    await get('', users.staff, 'OPERADOR').expect(403)
    await get('', users.viewer, 'FINANCEIRO').expect(403)
    await get('', users.inactive, 'MANAGER').expect(403)
    await get('', users.admin, 'ADMIN', foreign).expect(403) // admin of org claiming foreign → not an active user there
    await request(app.getHttpServer()).get('/internal/operational-signals').expect(401)
    // The query string never selects the company.
    const foreignView = (await get(`?limit=50&orgId=${org}`, users.foreignAdmin, 'ADMIN', foreign).expect(200)).body
    expect(foreignView.orgId).toBe(foreign)
    expect(JSON.stringify(foreignView)).not.toContain(org)
  })
})
