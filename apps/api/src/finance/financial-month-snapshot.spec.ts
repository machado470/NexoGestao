// §35 — ferramenta de fotografia/comparação dos meses (roteiro de homologação): regras puras de período e comparação.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { compare, months } = require('../../scripts/financial-month-snapshot')

const snap = (over: Record<string, unknown> = {}, tz = 'America/Sao_Paulo') => ({
  orgId: 'org', timezone: tz, currency: 'BRL',
  months: {
    '2026-10': { result: { month: '2026-10', netMonthlyResult: 100, feesMonth: 5, netMonthlyResultAfterFees: 95 }, kpiSource: 'LEDGER', ledgerFees: [] },
    '2026-11': { result: { month: '2026-11', netMonthlyResult: 200, feesMonth: 0, netMonthlyResultAfterFees: 200, ...over }, kpiSource: 'LEDGER', ledgerFees: [] },
  },
})

describe('financial month snapshot tool (§35)', () => {
  it('builds inclusive month ranges across years and rejects invalid ones', () => {
    expect(months('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
    expect(() => months('2026-13', '2027-01')).toThrow()
    expect(() => months('2026-05', '2026-04')).toThrow()
    expect(() => months('2020-01', '2026-01')).toThrow(/60/)
  })

  it('identical snapshots are ok; any field change of a closed month blocks', () => {
    expect(compare(snap(), snap())).toMatchObject({ ok: true, changes: [] })
    const r = compare(snap(), snap({ netMonthlyResultAfterFees: 190, feesMonth: 10 }))
    expect(r.ok).toBe(false)
    expect(r.blocking.map((c: any) => c.field).sort()).toEqual(['result.feesMonth', 'result.netMonthlyResultAfterFees'])
  })

  it('allowed (open) months do not block; timezone/currency changes always block', () => {
    expect(compare(snap(), snap({ netMonthlyResult: 1 }), ['2026-11']).ok).toBe(true)
    const tz = compare(snap(), snap({}, 'America/Manaus'), ['2026-10', '2026-11'])
    expect(tz).toMatchObject({ ok: false, blocking: [{ month: '*', field: 'timezone' }] })
  })
})
