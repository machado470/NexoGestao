import { Test } from '@nestjs/testing'
import { UnauthorizedException, ValidationPipe } from '@nestjs/common'
import request from 'supertest'
import { Prisma, PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { PrismaService } from '../prisma/prisma.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { NotificationsService } from '../notifications/notifications.service'
import { NotificationPubSubService } from '../notifications/notification-pubsub.service'
import { QueueService } from '../queue/queue.service'
import { OutboxHandlerRegistry } from '../outbox/outbox-handlers'
import { OutboxRepository } from '../outbox/outbox.repository'
import { OutboxWorker } from '../outbox/outbox.worker'
import { OperationalDiagnosticsService } from '../health/operational-diagnostics.service'
import { OperationalSignalsService } from '../health/operational-signals.service'
import { FinancialLedgerService } from './financial-ledger'
import { FinancialLedgerMonitorService } from './financial-ledger-monitor'
import { FinancialReportsService } from './financial-reports'
import { FinancialDiagnosticsService } from './financial-diagnostics'
import {
  DisabledFinancialReportMailer, FINANCIAL_REPORT_EVENT, FINANCIAL_REPORT_MAILER, FinancialReportScheduleController, FinancialReportScheduleService, nextSlot,
} from './financial-report-schedule'

/**
 * §32 — scheduled financial reports through the Outbox and internal notifications (AUD-24) and financial diagnostics
 * from the canonical receipts authority (AUD-33), over a real PostgreSQL: permissions, tenant isolation (service and
 * database), idempotency, concurrency, retries with the real worker, timezone boundaries, privacy, disabled e-mail,
 * ledger monitor alerts and immutability of the financial records.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.REPORTS_TEST_DATABASE_URL === url ? describe : describe.skip)('Financial automation and diagnostics (§32)', () => {
  jest.setTimeout(90000)
  let app: any, db: PrismaClient, service: FinancialReportScheduleService, registry: OutboxHandlerRegistry
  let notifications: NotificationsService, monitor: FinancialLedgerMonitorService, diagnostics: FinancialDiagnosticsService
  const org = uuid(), foreign = uuid()
  const admin = uuid(), manager = uuid(), manager2 = uuid(), staff = uuid(), foreignAdmin = uuid()
  const tz = 'America/Sao_Paulo'
  const secretName = 'Cliente Sigiloso da Silva'
  const mailer = { enabled: false, sent: [] as any[], async send(m: any) { this.sent.push(m); return { delivered: false } } }
  const s: Record<string, any> = {}
  const call = (method: 'get' | 'put' | 'post', path: string, body?: object, who = admin, role = 'ADMIN', tenant = org) => {
    const r = request(app.getHttpServer())[method]('/finance/ledger/report-schedule' + path).set('x-test-actor', who).set('x-test-org', tenant).set('x-test-role', role)
    return body ? r.send(body) : r
  }
  const schedule = (over: Record<string, unknown> = {}) => ({
    enabled: true, frequency: 'DAILY', hourLocal: 7, includeSummary: true, includeAlerts: true, includeDiagnostics: true, skipWhenEmpty: false,
    recipients: [
      { userId: admin, inApp: true, email: true, immediateAlerts: true },
      { userId: manager, inApp: true, email: false, immediateAlerts: false },
      { userId: manager2, inApp: true, email: false, immediateAlerts: true },
    ],
    ...over,
  })
  /** The real Outbox worker, limited to this test's organizations (the shared database may hold other events). */
  class ScopedRepository extends OutboxRepository {
    claimBatch(input: { workerId: string; batchSize: number; staleBefore: Date }) {
      return db.$queryRaw<any[]>(Prisma.sql`
        WITH c AS (SELECT id FROM "OperationalOutboxEvent" WHERE "orgId" IN (${org}, ${foreign})
          AND (("status" IN ('PENDING', 'RETRY') AND "availableAt" <= NOW()) OR ("status" = 'PROCESSING' AND "lockedAt" < ${input.staleBefore}))
          ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT ${input.batchSize})
        UPDATE "OperationalOutboxEvent" e SET "status" = 'PROCESSING', "lockedAt" = NOW(), "lockedBy" = ${input.workerId}, "attempts" = e."attempts" + 1, "updatedAt" = NOW()
        FROM c WHERE e.id = c.id RETURNING e.*`)
    }
  }
  const worker = () => {
    const w = new OutboxWorker(new ScopedRepository(db as any), { dispatchTimelineEvent: jest.fn().mockRejectedValue(new Error('webhook não deveria ser chamado')) } as any, { get: (k: string) => (k === 'OUTBOX_BACKOFF_BASE_MS' ? '1' : undefined) } as any, registry)
    return { tick: async () => { await w.tick(); await w.onApplicationShutdown() } }
  }
  const pay = async (orgId: string, amountCents: number, paidAt: Date, method: 'PIX' | 'CARD' | 'CASH' = 'PIX', currency = 'BRL') => {
    const charge = await db.charge.create({ data: { orgId, customerId: s[`customer-${orgId}`], amountCents, currency, dueDate: paidAt, status: 'PAID', paidAt } })
    return db.payment.create({ data: { orgId, chargeId: charge.id, amountCents, method, paidAt } })
  }

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } })
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: 'Automação §32 ' + id.slice(0, 4), slug: id, currency: 'BRL', timezone: tz })) })
    const users: Array<[string, string, string]> = [[admin, org, 'ADMIN'], [manager, org, 'MANAGER'], [manager2, org, 'MANAGER'], [staff, org, 'STAFF'], [foreignAdmin, foreign, 'ADMIN']]
    await db.user.createMany({ data: users.map(([id, orgId, role]) => ({ id, orgId, role: role as any, active: true, email: `u-${id}@exemplo.invalid` })) })
    await db.person.create({ data: { orgId: org, userId: manager, name: 'Gerente Fictícia', role: 'MANAGER' } })
    for (const o of [org, foreign]) s[`customer-${o}`] = (await db.customer.create({ data: { orgId: o, name: secretName, phone: '1190000' + o.slice(0, 4) } })).id
    const module = await Test.createTestingModule({
      controllers: [FinancialReportScheduleController],
      providers: [
        FinancialLedgerService, FinancialLedgerMonitorService, FinancialReportsService, FinancialDiagnosticsService, FinancialReportScheduleService, OutboxHandlerRegistry,
        NotificationsService, OperationalDiagnosticsService, OperationalSignalsService,
        { provide: PrismaService, useValue: db }, { provide: QueueService, useValue: {} },
        { provide: NotificationPubSubService, useValue: { publish: async () => ({ published: true }) } },
        { provide: FINANCIAL_REPORT_MAILER, useValue: mailer },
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
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }))
    await app.init()
    service = module.get(FinancialReportScheduleService)
    registry = module.get(OutboxHandlerRegistry)
    notifications = module.get(NotificationsService)
    monitor = module.get(FinancialLedgerMonitorService)
    diagnostics = module.get(FinancialDiagnosticsService)
    s.signals = module.get(OperationalSignalsService)
    s.opDiagnostics = module.get(OperationalDiagnosticsService)
    // An unsettled Pix from 10 days ago (overdue for the default 7-day limit).
    s.oldPix = await pay(org, 3000, new Date(Date.now() - 10 * 86_400_000))
    s.paymentsBefore = await db.payment.count({ where: { orgId: org } })
  })

  afterAll(async () => {
    await app?.close()
    const where = { orgId: { in: [org, foreign] } }
    await db.notification.deleteMany({ where })
    for (const m of ['financialReportDelivery', 'financialReportRun', 'financialReportRecipient', 'financialReportSchedule', 'operationalOutboxEvent', 'auditEvent', 'receiptSettlement', 'financialReceiptEntry', 'payment', 'charge', 'customer', 'person', 'user'])
      await (db as any)[m].deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('permissions, validation and tenant isolation of the schedule (API and database)', async () => {
    await call('get', '', undefined, staff, 'STAFF').expect(403)
    await call('get', '', undefined, manager, 'MANAGER').expect(200)
    await call('put', '', schedule(), manager, 'MANAGER').expect(403)
    await call('put', '', schedule({ frequency: 'WEEKLY' })).expect(400)
    await call('put', '', schedule({ hourLocal: 24 })).expect(400)
    await call('put', '', schedule({ frequency: 'HOURLY' })).expect(400)
    await call('put', '', schedule({ recipients: [{ userId: staff, inApp: true, email: false, immediateAlerts: true }] })).expect(400)
    await call('put', '', schedule({ recipients: [{ userId: foreignAdmin, inApp: true, email: false, immediateAlerts: true }] })).expect(400)
    await call('put', '', schedule({ recipients: [{ userId: admin, inApp: true, email: false, immediateAlerts: true }, { userId: admin, inApp: true, email: false, immediateAlerts: true }] })).expect(400)
    await call('put', '', schedule({ recipients: [{ userId: admin, inApp: false, email: false, immediateAlerts: true }] })).expect(400)
    await call('put', '', { ...schedule(), orgId: foreign }).expect(400)
    const saved = (await call('put', '', schedule()).expect(200)).body
    expect(saved).toMatchObject({ enabled: true, frequency: 'DAILY', hourLocal: 7, timeZone: tz, emailDelivery: 'DISABLED' })
    expect(saved.recipients).toHaveLength(3)
    expect(saved.options.map((o: any) => o.userId).sort()).toEqual([admin, manager, manager2].sort())
    expect(saved.options.find((o: any) => o.userId === manager).name).toBe('Gerente Fictícia')
    expect(JSON.stringify(saved)).not.toMatch(/exemplo\.invalid/)
    s.activeSince = new Date(saved.activeSince)
    // The other company sees nothing of this configuration.
    expect((await call('get', '', undefined, foreignAdmin, 'ADMIN', foreign).expect(200)).body).toMatchObject({ configured: false, recipients: [] })
    // Database guards: a recipient from another company and invalid values are refused even without the service.
    await expect(db.financialReportRecipient.create({ data: { orgId: org, userId: foreignAdmin } })).rejects.toThrow(/pertencer à empresa/)
    await expect(db.$executeRawUnsafe(`UPDATE "FinancialReportSchedule" SET "hourLocal" = 30 WHERE "orgId" = '${org}'`)).rejects.toThrow(/FinancialReportSchedule_valid/)
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, action: 'FINANCIAL_REPORT_SCHEDULE_CHANGED' } })
    expect(audit.actorUserId).toBe(admin)
    expect(JSON.stringify(audit.metadata)).not.toMatch(/exemplo\.invalid/)
  })

  it('enqueues once per period: never before activation, idempotent across ticks and concurrent instances', async () => {
    // Activation just happened: the latest slot is before it → nothing is sent retroactively.
    expect(await service.enqueueDue(new Date())).toMatchObject({ enqueued: 0 })
    const slot = nextSlot(s.activeSince, tz, { frequency: 'DAILY', hourLocal: 7 })
    s.slot = slot
    const at = new Date(slot.dueAt.getTime() + 60_000)
    const results = await Promise.all(Array.from({ length: 5 }, () => service.enqueueDue(at)))
    expect(results.reduce((n, r) => n + r.enqueued, 0)).toBe(1)
    expect((await service.enqueueDue(new Date(at.getTime() + 3_600_000))).enqueued).toBe(0)
    const events = await db.operationalOutboxEvent.findMany({ where: { orgId: org, eventType: FINANCIAL_REPORT_EVENT } })
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ idempotencyKey: `financial-report:${slot.periodKey}`, status: 'PENDING' })
    expect(JSON.stringify(events[0].payload)).not.toMatch(new RegExp(`${secretName}|exemplo\\.invalid`))
  })

  it('delivers through the real Outbox worker: retry after a failure, frozen content, no duplicates, timezone boundaries', async () => {
    const { start, end } = s.slot as { start: Date; end: Date }
    // Boundaries in the company's timezone: only [start, end) counts; another currency stays apart.
    await pay(org, 2000, new Date(start.getTime() + 60_000), 'CARD')
    await pay(org, 10000, new Date(end.getTime() - 30 * 60_000), 'PIX')
    await pay(org, 7000, new Date(start.getTime() - 60_000), 'PIX')
    await pay(org, 5000, new Date(end.getTime() + 30 * 60_000), 'PIX')
    await pay(org, 1000, new Date(end.getTime() - 60 * 60_000), 'PIX', 'USD')
    s.paymentsBefore = await db.payment.count({ where: { orgId: org } })
    // First attempt: the notification for the second recipient fails (transient) → the worker schedules a retry.
    const spy = jest.spyOn(notifications, 'createNotificationNow')
    spy.mockImplementationOnce((input) => (NotificationsService.prototype.createNotificationNow as any).call(notifications, input)).mockRejectedValueOnce(new Error('falha transitória'))
    await worker().tick()
    const retry = await db.operationalOutboxEvent.findFirstOrThrow({ where: { orgId: org, eventType: FINANCIAL_REPORT_EVENT } })
    expect(retry).toMatchObject({ status: 'RETRY', attempts: 1, lastError: 'falha transitória' })
    // Data changes between attempts must not change the frozen report.
    await pay(org, 99900, new Date(end.getTime() - 10 * 60_000), 'PIX')
    await db.operationalOutboxEvent.update({ where: { id: retry.id }, data: { availableAt: new Date(Date.now() - 1000) } })
    await worker().tick()
    spy.mockRestore()
    expect(await db.operationalOutboxEvent.findUniqueOrThrow({ where: { id: retry.id } })).toMatchObject({ status: 'PROCESSED', attempts: 2 })
    const run = await db.financialReportRun.findUniqueOrThrow({ where: { orgId_periodKey: { orgId: org, periodKey: s.slot.periodKey } } })
    const content = run.content as any
    expect(content.summary).toMatchObject({ currency: 'BRL', source: 'LEGACY', receivedCents: 12000, refundedCents: 0, netCents: 12000, reconciled: true })
    expect(content.summary.otherCurrencies).toEqual([{ currency: 'USD', receivedCents: 1000, refundedCents: 0, netCents: 1000 }])
    expect(content.alerts.overdueSettlements).toMatchObject({ count: 1, byCurrency: [{ currency: 'BRL', count: 1, amountCents: 3000 }] })
    expect(content.attention).toBe(true)
    const deliveries = await db.financialReportDelivery.findMany({ where: { runId: run.id } })
    expect(deliveries.map((d) => `${d.userId === admin ? 'admin' : d.userId === manager ? 'manager' : 'manager2'}:${d.channel}:${d.status}`).sort())
      .toEqual(['admin:EMAIL:EMAIL_DISABLED', 'admin:IN_APP:SENT', 'manager2:IN_APP:SENT', 'manager:IN_APP:SENT'])
    const notes = await db.notification.findMany({ where: { orgId: org, type: 'FINANCIAL_REPORT' }, include: { recipients: true } })
    expect(notes).toHaveLength(3)
    expect(notes.every((n) => n.recipients.length === 1 && n.routeHint === '/financial-ledger' && n.severity === 'WARNING')).toBe(true)
    expect(new Set(notes.map((n) => n.message)).size).toBe(1)
    expect(notes[0].message).toMatch(/Líquido recebido R\$\s120,00/)
    expect(notes[0].message).toMatch(/US\$\s10,00/)
    // Privacy: aggregated figures only — no customer, e-mail or document identifiers in what was stored or "sent".
    const stored = JSON.stringify([content, notes.map((n) => [n.title, n.message, n.metadata]), mailer.sent])
    expect(stored).not.toMatch(new RegExp(`${secretName}|exemplo\\.invalid|${s.oldPix.id}|${s.oldPix.chargeId}`))
    expect(mailer.sent).toEqual([{ orgId: org, userId: admin, subject: notes[0].title, text: notes[0].message }])
    // The external webhook path was never used (the stub throws if it were).
  })

  it('repeated and concurrent deliveries of the same period are idempotent', async () => {
    const event = await db.operationalOutboxEvent.findFirstOrThrow({ where: { orgId: org, eventType: FINANCIAL_REPORT_EVENT } })
    await Promise.all([service.handle(event), service.handle(event), service.handle(event)])
    expect(await db.financialReportRun.count({ where: { orgId: org } })).toBe(1)
    expect(await db.financialReportDelivery.count({ where: { orgId: org } })).toBe(4)
    expect(await db.notification.count({ where: { orgId: org, type: 'FINANCIAL_REPORT' } })).toBe(3)
    expect(mailer.sent).toHaveLength(1)
  })

  it('re-checks recipients at delivery, honors a disabled schedule and empty reports', async () => {
    await db.user.update({ where: { id: manager2 }, data: { active: false } })
    const payload = { kind: 'DAILY', periodKey: 'DAILY:2026-01-01', start: '2026-01-01T03:00:00.000Z', end: '2026-01-02T03:00:00.000Z', label: '01/01/2026', timeZone: tz }
    await service.handle({ orgId: org, eventType: FINANCIAL_REPORT_EVENT, payload } as any)
    const run = await db.financialReportRun.findUniqueOrThrow({ where: { orgId_periodKey: { orgId: org, periodKey: 'DAILY:2026-01-01' } } })
    const byUser = Object.fromEntries((await db.financialReportDelivery.findMany({ where: { runId: run.id, channel: 'IN_APP' } })).map((d) => [d.userId, d.status]))
    expect(byUser).toEqual({ [admin]: 'SENT', [manager]: 'SENT', [manager2]: 'NOT_ELIGIBLE' })
    await db.user.update({ where: { id: manager2 }, data: { active: true } })
    // Disabled schedule: a late event delivers nothing.
    await call('put', '', schedule({ enabled: false })).expect(200)
    expect(await service.handle({ orgId: org, eventType: FINANCIAL_REPORT_EVENT, payload: { ...payload, periodKey: 'DAILY:2026-01-02' } } as any)).toEqual({ status: 'SCHEDULE_DISABLED' })
    expect(await db.financialReportRun.count({ where: { orgId: org, periodKey: 'DAILY:2026-01-02' } })).toBe(0)
    await call('put', '', schedule()).expect(200)
    // Another company with no receipts and "skip when empty": recorded as skipped, nothing notified.
    await call('put', '', schedule({ skipWhenEmpty: true, includeAlerts: false, includeDiagnostics: false, recipients: [{ userId: foreignAdmin, inApp: true, email: false, immediateAlerts: false }] }), foreignAdmin, 'ADMIN', foreign).expect(200)
    await service.handle({ orgId: foreign, eventType: FINANCIAL_REPORT_EVENT, payload } as any)
    expect((await db.financialReportDelivery.findFirstOrThrow({ where: { orgId: foreign } })).status).toBe('SKIPPED_EMPTY')
    expect(await db.notification.count({ where: { orgId: foreign } })).toBe(0)
    // Runs: each company sees only its own; the Outbox state is visible.
    const mine = (await call('get', '/runs').expect(200)).body
    expect(mine.runs.map((r: any) => r.periodKey)).toEqual(expect.arrayContaining([s.slot.periodKey, 'DAILY:2026-01-01']))
    expect(mine.runs.find((r: any) => r.periodKey === s.slot.periodKey)).toMatchObject({ outbox: { status: 'PROCESSED', attempts: 2 }, deliveries: { 'IN_APP:SENT': 3, 'EMAIL:EMAIL_DISABLED': 1 } })
    const theirs = (await call('get', '/runs', undefined, foreignAdmin, 'ADMIN', foreign).expect(200)).body
    expect(theirs.runs.map((r: any) => r.periodKey)).toEqual(['DAILY:2026-01-01'])
    await call('get', '/runs', undefined, staff, 'STAFF').expect(403)
    const preview = (await call('post', '/preview', undefined, manager, 'MANAGER').expect(201)).body
    expect(preview.notification.title).toMatch(/^Relatório financeiro diário — /)
    expect(await db.financialReportRun.count({ where: { orgId: org } })).toBe(2)
  })

  it('ledger monitor transitions alert opted-in recipients immediately and once', async () => {
    const real = monitor.status.bind(monitor)
    const diverged = async (orgId: string) => ({ ...(await real(orgId)), state: 'DIVERGED' as const, reconciliation: { status: 'DIVERGED' as const, issues: [{ check: 'TOTALS_CHARGES', count: 1 }] } })
    const spy = jest.spyOn(monitor, 'status').mockImplementation(diverged)
    expect((await monitor.check(org)).changed).toBe(true)
    expect((await monitor.check(org)).changed).toBe(false)
    spy.mockRestore()
    expect((await monitor.check(org)).changed).toBe(true) // back to OK
    expect(await db.operationalOutboxEvent.count({ where: { orgId: org, eventType: 'FINANCIAL_LEDGER_MONITOR_CHANGED' } })).toBe(2)
    await worker().tick()
    await worker().tick()
    const alerts = await db.notification.findMany({ where: { orgId: org, type: 'FINANCIAL_LEDGER_ALERT' }, include: { recipients: true }, orderBy: { createdAt: 'asc' } })
    // admin and manager2 opted in; manager did not.
    expect(alerts.map((a) => a.recipients[0].userId).sort()).toEqual([admin, admin, manager2, manager2].sort())
    expect(alerts.filter((a) => a.severity === 'CRITICAL')).toHaveLength(2)
    expect(alerts.filter((a) => a.severity === 'INFO')).toHaveLength(2)
    // Without anyone opted in, transitions are still audited but nothing is enqueued.
    await db.financialReportRecipient.updateMany({ where: { orgId: org }, data: { immediateAlerts: false } })
    const spy2 = jest.spyOn(monitor, 'status').mockImplementation(diverged)
    await monitor.check(org)
    spy2.mockRestore()
    await monitor.check(org)
    expect(await db.operationalOutboxEvent.count({ where: { orgId: org, eventType: 'FINANCIAL_LEDGER_MONITOR_CHANGED' } })).toBe(2)
    expect(await db.auditEvent.count({ where: { orgId: org, action: { in: ['LEDGER_MONITOR_ALERT', 'LEDGER_MONITOR_RESOLVED'] } } })).toBe(4)
  })

  it('AUD-33: operational diagnostics and signals read the canonical authority (cached, per company)', async () => {
    const fin = await diagnostics.run(org, { fresh: true })
    expect(fin.ledgerState).toBe('OK')
    expect(fin.findings.map((f) => f.code)).toEqual(['SETTLEMENTS_OVERDUE'])
    expect(fin.findings[0]).toMatchObject({ entityType: 'FinancialReceiptEntry', count: 1, metadata: { amountCents: 3000, thresholdDays: 7 } })
    const op = await s.opDiagnostics.runForOrg(org, 100)
    expect(op.findings[0]).toMatchObject({ area: 'FINANCE', code: 'SETTLEMENTS_OVERDUE', severity: 'WARNING', metadata: { authority: 'RECEIPTS_LEDGER' } })
    const signals = await s.signals.listForOrg(org, 50)
    expect(signals.signals.find((x: any) => x.reason === 'SETTLEMENTS_OVERDUE')).toMatchObject({ actionType: 'SETTLE_PENDING_RECEIPTS', impact: expect.stringMatching(/recebimentos/) })
    // Divergence while the KPIs read the ledger is CRITICAL and becomes the next best action, pointing to the ledger screen.
    await db.financialLedgerSetting.upsert({ where: { orgId: org }, create: { orgId: org, kpiSource: 'LEDGER', switchedByUserId: admin, switchedAt: new Date() }, update: { kpiSource: 'LEDGER' } })
    const real = monitor.status.bind(monitor)
    const spy = jest.spyOn(monitor, 'status').mockImplementation(async (o: string) => ({ ...(await real(o)), state: 'DIVERGED' as const, reconciliation: { status: 'DIVERGED' as const, issues: [{ check: 'POS_PAYMENT_WITHOUT_ENTRY', count: 2 }] } }))
    const div = await diagnostics.run(org, { fresh: true })
    expect(div.findings[0]).toMatchObject({ code: 'LEDGER_RECONCILIATION_DIVERGED', severity: 'CRITICAL', count: 1 })
    const best = await s.signals.getNextBestAction(org)
    expect(best).toMatchObject({ reason: 'LEDGER_RECONCILIATION_DIVERGED', actionType: 'REVIEW_LEDGER_RECONCILIATION', routeHint: '/financial-ledger' })
    // Cached for polling: a second read within the TTL does not reconcile again.
    const calls = spy.mock.calls.length
    await diagnostics.run(org)
    expect(spy.mock.calls.length).toBe(calls)
    spy.mockRestore()
    await db.financialLedgerSetting.update({ where: { orgId: org }, data: { kpiSource: 'LEGACY' } })
    // The other company has no findings from this one.
    expect((await diagnostics.run(foreign, { fresh: true })).findings).toEqual([])
    // A failure never breaks the operational diagnostics: it becomes a finding.
    const fail = jest.spyOn(monitor, 'status').mockRejectedValueOnce(new Error('db down'))
    expect((await diagnostics.run(org, { fresh: true })).findings[0].code).toBe('FINANCIAL_DIAGNOSTICS_UNAVAILABLE')
    fail.mockRestore()
  })

  it('preserves the financial records: no payment, entry or settlement changed; reconciliation still matches', async () => {
    expect(await db.payment.count({ where: { orgId: org } })).toBe(s.paymentsBefore + 1) // + the one added between retries
    expect(await db.financialReceiptEntry.count({ where: { orgId: org } })).toBe(await db.payment.count({ where: { orgId: org } }))
    expect(await db.receiptSettlement.count({ where: { orgId: org } })).toBe(0)
    expect((await new FinancialLedgerService(db as any).reconcile(org)).status).toBe('MATCHED')
    expect(new DisabledFinancialReportMailer().enabled).toBe(false)
    expect(await new DisabledFinancialReportMailer().send()).toEqual({ delivered: false })
  })
})
