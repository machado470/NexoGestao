import { receiptsAuthority, receiptsAuthorityByMonth, organizationCurrency } from './receipts-authority'
import { weekStartsIn, zonedMidnight } from './receipt-ledger'
import { classifyLedgerFailure, ledgerSignals } from './ledger-signals'

const db = (rows: { legacy: any[]; ledger: any[] }, setting: any = null, currency: any = 'BRL') => {
  const $queryRaw = jest.fn(async (sql: any) => ((sql.strings as string[]).join(' ').includes('FinancialReceiptEntry') ? rows.ledger : rows.legacy))
  return {
    $queryRaw,
    organization: { findUnique: jest.fn().mockResolvedValue(currency === undefined ? null : { currency }) },
    financialLedgerSetting: { findUnique: jest.fn().mockResolvedValue(setting) },
  } as any
}
const row = (origin: string, currency: string, received: number, refunded = 0, month = '') => ({ month, origin, currency, received: BigInt(received), refunded: BigInt(refunded) })

describe('§30 financial authority (R2/R5)', () => {
  beforeEach(() => ledgerSignals.reset())

  it('adds amounts only within the organization currency and reports the others separately (no conversion)', async () => {
    const rows = [row('CHARGES', 'BRL', 1000, 100), row('POS', 'BRL', 500), row('CHARGES', 'USD', 7000, 0), row('POS', 'EUR', 300, 50)]
    const t = await receiptsAuthority(db({ legacy: rows, ledger: rows }), 'org')
    expect(t).toMatchObject({ source: 'LEGACY', currency: 'BRL', receivedCents: 1500, refundedCents: 100, netCents: 1400, reconciled: true })
    expect(t.byOrigin).toEqual({ CHARGES: { receivedCents: 1000, refundedCents: 100, netCents: 900 }, POS: { receivedCents: 500, refundedCents: 0, netCents: 500 } })
    expect(t.otherCurrencies).toEqual([
      { currency: 'EUR', receivedCents: 300, refundedCents: 50, netCents: 250 },
      { currency: 'USD', receivedCents: 7000, refundedCents: 0, netCents: 7000 },
    ])
  })

  it('reads the selected authority and flags a parallel divergence without replacing it', async () => {
    const legacy = [row('CHARGES', 'BRL', 1000)]
    const ledger = [row('CHARGES', 'BRL', 800)]
    const fromLedger = await receiptsAuthority(db({ legacy, ledger }, { kpiSource: 'LEDGER' }), 'org-a')
    expect(fromLedger).toMatchObject({ source: 'LEDGER', receivedCents: 800, reconciled: false })
    const fromDocs = await receiptsAuthority(db({ legacy, ledger }), 'org-a')
    expect(fromDocs).toMatchObject({ source: 'LEGACY', receivedCents: 1000, reconciled: false })
    expect(ledgerSignals.snapshot('org-a').byKind.PARALLEL_DIVERGENCE).toBe(2)
    expect(ledgerSignals.snapshot('org-b').total).toBe(0)
  })

  it('a difference only in method-less zero rows is not a divergence; a different currency is', async () => {
    expect((await receiptsAuthority(db({ legacy: [row('POS', 'BRL', 0)], ledger: [] }), 'org')).reconciled).toBe(true)
    expect((await receiptsAuthority(db({ legacy: [row('POS', 'BRL', 10)], ledger: [row('POS', 'USD', 10)] }), 'org')).reconciled).toBe(false)
  })

  it('skips the parallel read on request and then reports reconciled = null', async () => {
    const d = db({ legacy: [row('CHARGES', 'BRL', 1)], ledger: [] })
    expect((await receiptsAuthority(d, 'org', {}, { parallel: false })).reconciled).toBeNull()
    expect(d.$queryRaw).toHaveBeenCalledTimes(1)
  })

  it('groups by month in the given timezone and passes the timezone to both sources', async () => {
    const rows = [row('CHARGES', 'BRL', 100, 0, '2026-11'), row('POS', 'BRL', 50, 10, '2026-12'), row('CHARGES', 'USD', 999, 0, '2026-12')]
    const d = db({ legacy: rows, ledger: rows })
    const r = await receiptsAuthorityByMonth(d, 'org', 'America/Sao_Paulo')
    expect([...r.months.keys()].sort()).toEqual(['2026-11', '2026-12'])
    expect(r.months.get('2026-12')).toMatchObject({ receivedCents: 50, refundedCents: 10, netCents: 40 })
    expect(r.otherCurrencies).toEqual([{ currency: 'USD', receivedCents: 999, refundedCents: 0, netCents: 999 }])
    for (const [sql] of d.$queryRaw.mock.calls) expect(sql.values).toContain('America/Sao_Paulo')
  })

  it('organization currency: upper-cased, defaulting to BRL when absent or invalid', async () => {
    expect(await organizationCurrency(db({ legacy: [], ledger: [] }, null, 'usd'), 'o')).toBe('USD')
    expect(await organizationCurrency(db({ legacy: [], ledger: [] }, null, undefined), 'o')).toBe('BRL')
    expect(await organizationCurrency(db({ legacy: [], ledger: [] }, null, 'reais'), 'o')).toBe('BRL')
  })
})

describe('§30 week boundaries in the organization timezone (R1)', () => {
  it('Saturday 23:30 in São Paulo is still the week that started on Sunday 29/11 (UTC would already be the next week)', () => {
    const w = weekStartsIn(new Date('2026-12-06T02:30:00Z'), 'America/Sao_Paulo')
    expect(w.current.toISOString()).toBe('2026-11-29T03:00:00.000Z')
    expect(w.previous.toISOString()).toBe('2026-11-22T03:00:00.000Z')
    expect(weekStartsIn(new Date('2026-12-06T02:30:00Z'), 'UTC').current.toISOString()).toBe('2026-12-06T00:00:00.000Z')
  })
  it('survives daylight-saving changes', () => {
    expect(zonedMidnight(2026, 3, 8, 'America/New_York').toISOString()).toBe('2026-03-08T05:00:00.000Z')
    expect(zonedMidnight(2026, 11, 1, 'America/New_York').toISOString()).toBe('2026-11-01T04:00:00.000Z')
    expect(weekStartsIn(new Date('2026-03-10T12:00:00Z'), 'America/New_York').previous.toISOString()).toBe('2026-03-01T05:00:00.000Z')
    expect(weekStartsIn(new Date('2026-12-02T12:00:00Z'), 'Asia/Tokyo').current.toISOString()).toBe('2026-11-28T15:00:00.000Z')
  })
})

describe('§30 ledger failure signals', () => {
  beforeEach(() => ledgerSignals.reset())
  it('classifies the ledger trigger errors and ignores everything else', () => {
    expect(classifyLedgerFailure(new Error('Raw query failed. ERROR: Entrada do razão sem documento de origem verificado (POS_PAYMENT: x).'))).toBe('RECORDING_REJECTED')
    expect(classifyLedgerFailure(new Error('duplicate key value violates unique constraint "FinancialReceiptEntry_orgId_sourceType_sourceId_key"'))).toBe('RECORDING_REJECTED')
    expect(classifyLedgerFailure(new Error('ERROR: Entradas do razão de recebimentos não podem ser alteradas.'))).toBe('IMMUTABLE_VIOLATION')
    expect(classifyLedgerFailure(new Error('Valor, data, forma e cobrança de um pagamento registrado não podem ser alterados.'))).toBe('IMMUTABLE_VIOLATION')
    expect(classifyLedgerFailure(new Error('Cliente não encontrado'))).toBeNull()
    expect(classifyLedgerFailure(undefined)).toBeNull()
  })
  it('keeps a bounded, per-organization snapshot', () => {
    for (let i = 0; i < 600; i++) ledgerSignals.record('RECORDING_REJECTED', i % 2 ? 'a' : 'b')
    expect(ledgerSignals.snapshot().total).toBe(500)
    expect(ledgerSignals.snapshot('a').byKind.RECORDING_REJECTED).toBe(250)
  })
})
