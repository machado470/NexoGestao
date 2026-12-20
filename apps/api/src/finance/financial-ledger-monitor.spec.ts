import { FinancialLedgerMonitorScheduler, FinancialLedgerMonitorService, LEDGER_TRIGGERS } from './financial-ledger-monitor'
import { ledgerSignals } from '../common/finance/ledger-signals'

const clean = { status: 'MATCHED', checks: [{ check: 'POS_PAYMENT_WITHOUT_ENTRY', count: 0 }], byMethod: [], byCurrencyCompare: [], totals: { CHARGES: { matches: true }, POS: { matches: true } } }

function setup(opts: { triggers?: Array<{ name: string; enabled: boolean }>; report?: any; lastAlert?: any; optedIn?: number } = {}) {
  const audits: any[] = []
  const outbox: any[] = []
  let last = opts.lastAlert ?? null
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue(opts.triggers ?? LEDGER_TRIGGERS.map((t) => ({ name: t.name, enabled: true }))),
    financialLedgerSetting: { findUnique: jest.fn().mockResolvedValue({ kpiSource: 'LEDGER' }) },
    auditEvent: {
      findFirst: jest.fn(async () => last),
      create: jest.fn(async ({ data }) => { audits.push(data); last = { action: data.action, metadata: data.metadata, createdAt: new Date('2026-12-02T12:00:00Z') }; return { id: `audit-${audits.length}`, ...data } }),
    },
    // §32: the audited transition and the optional immediate-alert Outbox event are written in one transaction.
    financialReportRecipient: { count: jest.fn().mockResolvedValue(opts.optedIn ?? 0) },
    operationalOutboxEvent: { createMany: jest.fn(async ({ data }) => { outbox.push(...data); return { count: data.length } }) },
    $transaction: jest.fn(async (fn: any) => fn(prisma)),
    organization: { findMany: jest.fn().mockResolvedValue([{ id: 'a' }, { id: 'b' }]) },
  }
  const ledger = { reconcile: jest.fn().mockResolvedValue(opts.report ?? clean) }
  return { service: new FinancialLedgerMonitorService(prisma as any, ledger as any), prisma, ledger, audits, outbox }
}

describe('§30 ledger monitor', () => {
  beforeEach(() => ledgerSignals.reset())

  it('OK with every trigger enabled and a clean reconciliation; no audit when nothing changed', async () => {
    const { service, audits } = setup()
    expect(await service.check('org')).toMatchObject({ state: 'OK', changed: false, kpiSource: 'LEDGER', recording: { active: true, checked: 8 } })
    expect(audits).toEqual([])
  })

  it('a missing or disabled trigger means RECORDING_DISABLED and raises one audited alert', async () => {
    const triggers = LEDGER_TRIGGERS.filter((t) => t.name !== 'PosPayment_ledger_record').map((t) => ({ name: t.name, enabled: t.name !== 'FinancialReceiptEntry_guard' }))
    const { service, audits } = setup({ triggers })
    const s = await service.check('org', 'admin-1')
    expect(s).toMatchObject({ state: 'RECORDING_DISABLED', changed: true, recording: { active: false, missing: ['PosPayment_ledger_record'], disabled: ['FinancialReceiptEntry_guard'] } })
    expect(audits).toMatchObject([{ orgId: 'org', actorUserId: 'admin-1', action: 'LEDGER_MONITOR_ALERT', context: 'OK → RECORDING_DISABLED' }])
    expect((await service.check('org')).changed).toBe(false)
    expect(audits).toHaveLength(1)
  })

  it('lists every kind of divergence and resolves once reconciled again', async () => {
    const report = { status: 'DIVERGED', checks: [{ check: 'CHARGE_PAYMENT_WITHOUT_ENTRY', count: 2 }], byMethod: [{ origin: 'POS', method: 'CARD', matches: false }], byCurrencyCompare: [{ currency: 'USD', matches: false }], totals: { CHARGES: { matches: false }, POS: { matches: true } } }
    const { service, ledger, audits } = setup({ report })
    const s = await service.check('org')
    expect(s.state).toBe('DIVERGED')
    expect(s.reconciliation.issues).toEqual([
      { check: 'CHARGE_PAYMENT_WITHOUT_ENTRY', count: 2 }, { check: 'METHOD_POS_CARD', count: 1 }, { check: 'CURRENCY_USD', count: 1 }, { check: 'TOTALS_CHARGES', count: 1 },
    ])
    ledger.reconcile.mockResolvedValue(clean)
    expect(await service.check('org')).toMatchObject({ state: 'OK', changed: true, lastAlert: { action: 'LEDGER_MONITOR_RESOLVED', state: 'OK' } })
    expect(audits.map((a) => a.action)).toEqual(['LEDGER_MONITOR_ALERT', 'LEDGER_MONITOR_RESOLVED'])
  })

  it('reports runtime signals of the organization only', async () => {
    ledgerSignals.record('RECORDING_REJECTED', 'org')
    ledgerSignals.record('IMMUTABLE_VIOLATION', 'other')
    const { service } = setup()
    expect((await service.status('org')).signals).toMatchObject({ total: 1, byKind: { RECORDING_REJECTED: 1, IMMUTABLE_VIOLATION: 0 } })
  })

  it('checkAll keeps going when one organization fails; the scheduler honours the opt-out', async () => {
    const { service, ledger } = setup()
    ledger.reconcile.mockImplementation(async (id: string) => { if (id === 'a') throw new Error('boom'); return clean })
    expect(await service.checkAll()).toEqual({ checked: 1, alerts: 0, failures: 1 })
    const monitor = { checkAll: jest.fn() }
    const scheduler = new FinancialLedgerMonitorScheduler(monitor as any)
    process.env.DISABLE_LEDGER_MONITOR_SCHEDULE = 'true'
    await scheduler.tick()
    expect(monitor.checkAll).not.toHaveBeenCalled()
    delete process.env.DISABLE_LEDGER_MONITOR_SCHEDULE
    await scheduler.tick()
    expect(monitor.checkAll).toHaveBeenCalledTimes(1)
  })

  it('§32: a transition enqueues one immediate alert only when someone opted in (same transaction as the audit)', async () => {
    const triggers = LEDGER_TRIGGERS.map((t) => ({ name: t.name, enabled: t.name !== 'Payment_ledger_record' }))
    const none = setup({ triggers })
    await none.service.check('org')
    expect(none.audits).toHaveLength(1)
    expect(none.outbox).toEqual([])
    const opted = setup({ triggers, optedIn: 2 })
    await opted.service.check('org')
    expect(opted.prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(opted.outbox).toEqual([expect.objectContaining({ orgId: 'org', eventType: 'FINANCIAL_LEDGER_MONITOR_CHANGED', idempotencyKey: 'ledger-monitor:audit-1', payload: expect.objectContaining({ state: 'RECORDING_DISABLED', previous: 'OK' }) })])
    await opted.service.check('org')
    expect(opted.outbox).toHaveLength(1)
  })
})
