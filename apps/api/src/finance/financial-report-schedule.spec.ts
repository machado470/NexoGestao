import { latestSlot, nextSlot, reportMessage } from './financial-report-schedule'
import { OutboxWorker } from '../outbox/outbox.worker'
import { OutboxHandlerRegistry } from '../outbox/outbox-handlers'

const SP = 'America/Sao_Paulo'
describe('§32 scheduled financial reports — slots in the organization timezone', () => {
  it('daily: before the hour the latest slot is yesterday (covering the day before); after, today (covering yesterday)', () => {
    // 2026-12-02 10:59 UTC = 07:59 in São Paulo; hour 8.
    const before = latestSlot(new Date('2026-12-02T10:59:00Z'), SP, { frequency: 'DAILY', hourLocal: 8 })
    expect(before.periodKey).toBe('DAILY:2026-11-30')
    expect(before.dueAt.toISOString()).toBe('2026-12-01T11:00:00.000Z')
    const after = latestSlot(new Date('2026-12-02T11:00:00Z'), SP, { frequency: 'DAILY', hourLocal: 8 })
    expect(after).toMatchObject({ periodKey: 'DAILY:2026-12-01', label: '01/12/2026' })
    expect(after.start.toISOString()).toBe('2026-12-01T03:00:00.000Z')
    expect(after.end.toISOString()).toBe('2026-12-02T03:00:00.000Z')
    expect(nextSlot(new Date('2026-12-02T11:00:00Z'), SP, { frequency: 'DAILY', hourLocal: 8 }).dueAt.toISOString()).toBe('2026-12-03T11:00:00.000Z')
  })

  it('weekly: the slot on the chosen weekday covers the 7 previous local days', () => {
    // Monday 2026-11-30 at 08:00 SP; now = Wednesday 2026-12-02.
    const s = latestSlot(new Date('2026-12-02T15:00:00Z'), SP, { frequency: 'WEEKLY', hourLocal: 8, weekday: 1 })
    expect(s).toMatchObject({ periodKey: 'WEEKLY:2026-11-23', label: '23/11/2026 a 29/11/2026' })
    expect(s.dueAt.toISOString()).toBe('2026-11-30T11:00:00.000Z')
    // Same weekday, before the hour → previous week.
    expect(latestSlot(new Date('2026-11-30T10:00:00Z'), SP, { frequency: 'WEEKLY', hourLocal: 8, weekday: 1 }).periodKey).toBe('WEEKLY:2026-11-16')
    expect(nextSlot(new Date('2026-12-02T15:00:00Z'), SP, { frequency: 'WEEKLY', hourLocal: 8, weekday: 1 }).dueAt.toISOString()).toBe('2026-12-07T11:00:00.000Z')
  })

  it('monthly: covers the previous calendar month; crosses the year boundary', () => {
    const s = latestSlot(new Date('2027-01-05T12:00:00Z'), SP, { frequency: 'MONTHLY', hourLocal: 6, monthDay: 2 })
    expect(s).toMatchObject({ periodKey: 'MONTHLY:2026-12', label: '12/2026' })
    expect(s.start.toISOString()).toBe('2026-12-01T03:00:00.000Z')
    expect(s.end.toISOString()).toBe('2027-01-01T03:00:00.000Z')
    expect(latestSlot(new Date('2027-01-01T12:00:00Z'), SP, { frequency: 'MONTHLY', hourLocal: 6, monthDay: 2 }).periodKey).toBe('MONTHLY:2026-11')
    expect(nextSlot(new Date('2027-12-10T12:00:00Z'), SP, { frequency: 'MONTHLY', hourLocal: 6, monthDay: 2 }).dueAt.toISOString()).toBe('2028-01-02T09:00:00.000Z')
  })

  it('is DST-safe: a 23-hour local day and the slot hour stay in local time', () => {
    const NY = 'America/New_York' // DST starts 2027-03-14 02:00 local
    const s = latestSlot(new Date('2027-03-15T13:00:00Z'), NY, { frequency: 'DAILY', hourLocal: 8 })
    expect(s.periodKey).toBe('DAILY:2027-03-14')
    expect(s.end.getTime() - s.start.getTime()).toBe(23 * 3600_000)
    expect(s.dueAt.toISOString()).toBe('2027-03-15T12:00:00.000Z') // 08:00 EDT
    expect(latestSlot(new Date('2027-03-10T14:00:00Z'), NY, { frequency: 'DAILY', hourLocal: 8 }).dueAt.toISOString()).toBe('2027-03-10T13:00:00.000Z') // 08:00 EST
  })

  it('the same instant is a different local day in another timezone', () => {
    const now = new Date('2026-12-02T02:30:00Z') // 23:30 on 01/12 in São Paulo, 11:30 on 02/12 in Tokyo
    expect(latestSlot(now, SP, { frequency: 'DAILY', hourLocal: 0 }).periodKey).toBe('DAILY:2026-11-30')
    expect(latestSlot(now, 'Asia/Tokyo', { frequency: 'DAILY', hourLocal: 0 }).periodKey).toBe('DAILY:2026-12-01')
    expect(latestSlot(now, 'Invalid/Zone', { frequency: 'DAILY', hourLocal: 0 }).periodKey).toBe('DAILY:2026-12-01')
  })
})

describe('§32 report message (aggregated, deterministic)', () => {
  const base = {
    version: 1, kind: 'WEEKLY', periodKey: 'WEEKLY:2026-11-23', label: '23/11/2026 a 29/11/2026', timeZone: SP, period: null,
    summary: { source: 'LEDGER', currency: 'BRL', receivedCents: 150000, refundedCents: 2000, netCents: 148000, byOrigin: {} as any, otherCurrencies: [{ currency: 'USD', receivedCents: 1000, refundedCents: 0, netCents: 1000 }], reconciled: true },
    alerts: { settlementOverdueDays: 7, pendingRefundDays: 3, overdueSettlements: { count: 2, byCurrency: [{ currency: 'BRL', count: 2, amountCents: 3000 }] }, pendingRefunds: { count: 0, byCurrency: [] } },
    diagnostics: { ledgerState: 'OK', kpiSource: 'LEDGER', findings: [{ code: 'SETTLEMENTS_OVERDUE', severity: 'WARNING', count: 2 }] },
    monitor: null, attention: true, empty: false,
  } as any
  it('summarizes the period without personal or document data and never mixes currencies', () => {
    const m = reportMessage(base)
    expect(m.title).toBe('Relatório financeiro semanal — 23/11/2026 a 29/11/2026')
    expect(m.severity).toBe('WARNING')
    expect(m.message).toMatch(/Líquido recebido R\$\s1\.480,00/)
    expect(m.message).toMatch(/Outras moedas, sem conversão: US\$\s10,00/)
    expect(m.message).toMatch(/2 recebimento\(s\) sem liquidação há mais de 7 dia/)
    expect(m.message).toMatch(/Razão: gravação ativa e conciliado/)
    expect(reportMessage(base)).toEqual(m)
  })
  it('monitor transitions are critical alerts or informational resolutions', () => {
    const alert = reportMessage({ ...base, kind: 'LEDGER_MONITOR', monitor: { state: 'RECORDING_DISABLED', previous: 'OK', issues: 3 } })
    expect(alert).toMatchObject({ title: 'Alerta do razão de recebimentos', severity: 'CRITICAL' })
    expect(alert.message).toMatch(/gravação do razão desativada.*3 diferença/)
    expect(reportMessage({ ...base, kind: 'LEDGER_MONITOR', monitor: { state: 'OK', previous: 'DIVERGED', issues: 0 } }).severity).toBe('INFO')
  })
})

describe('§32 Outbox routing', () => {
  const config = { get: jest.fn().mockReturnValue(undefined) } as any
  it('delivers registered event types only to the internal handler, never to webhooks', async () => {
    const event = { id: 'e1', orgId: 'o1', eventType: 'FINANCIAL_REPORT_DUE', correlationId: 'c', attempts: 1, payload: { periodKey: 'DAILY:2026-12-01' } } as any
    const repository = { claimBatch: jest.fn().mockResolvedValue([event]), markProcessed: jest.fn().mockResolvedValue({ count: 1 }), markRetry: jest.fn(), markFailed: jest.fn() }
    const webhooks = { dispatchTimelineEvent: jest.fn() }
    const registry = new OutboxHandlerRegistry()
    const handler = jest.fn().mockResolvedValue(undefined)
    registry.register('FINANCIAL_REPORT_DUE', handler)
    expect(() => registry.register('FINANCIAL_REPORT_DUE', handler)).toThrow(/já registrado/)
    const worker = new OutboxWorker(repository as any, webhooks as any, config, registry)
    await worker.tick()
    await worker.onApplicationShutdown()
    expect(handler).toHaveBeenCalledWith(event)
    expect(webhooks.dispatchTimelineEvent).not.toHaveBeenCalled()
    expect(repository.markProcessed).toHaveBeenCalledWith('e1', expect.any(String))
  })
  it('a failing handler is retried with a sanitized error (no e-mail or token leaks)', async () => {
    const event = { id: 'e2', orgId: 'o1', eventType: 'FINANCIAL_REPORT_DUE', correlationId: 'c', attempts: 1, payload: {} } as any
    const repository = { claimBatch: jest.fn().mockResolvedValue([event]), markProcessed: jest.fn(), markRetry: jest.fn().mockResolvedValue({ count: 1 }), markFailed: jest.fn() }
    const registry = new OutboxHandlerRegistry()
    registry.register('FINANCIAL_REPORT_DUE', jest.fn().mockRejectedValue(new Error('falha para financeiro@exemplo.invalid token=abc')))
    const worker = new OutboxWorker(repository as any, { dispatchTimelineEvent: jest.fn() } as any, config, registry)
    await worker.tick()
    await worker.onApplicationShutdown()
    expect(repository.markProcessed).not.toHaveBeenCalled()
    expect(repository.markRetry).toHaveBeenCalledWith(expect.objectContaining({ error: 'falha para <redacted-email> token=<redacted>' }))
  })
})
