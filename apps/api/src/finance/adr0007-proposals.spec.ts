import { ADR0007_RULES_ACTIVE, chargebackEntries, closeThrough, closingView, fullRefundClosesPending, timezoneChangeDecision } from './adr0007-proposals'

const tz = 'America/Sao_Paulo'
const at = (iso: string) => new Date(iso)

describe('ADR 0007 proposals — pure rules (§37, nothing active)', () => {
  it('is not active', () => expect(ADR0007_RULES_ACTIVE).toBe(false))

  describe('chargeback option C', () => {
    const d = { id: 'dp1', amountCents: 5000, currency: 'BRL' }
    it('books the loss in the month of the loss, never in the month of the payment or of the opening', () => {
      expect(chargebackEntries(d, [{ at: at('2026-10-05T15:00:00Z'), status: 'needs_response' }, { at: at('2026-11-20T15:00:00Z'), status: 'under_review' }, { at: at('2026-12-01T02:00:00Z'), status: 'lost' }], tz))
        // 01/12 02:00 UTC is still 30/11 in São Paulo: the organization's month decides.
        .toEqual([{ kind: 'LOSS', disputeId: 'dp1', at: '2026-12-01T02:00:00.000Z', month: '2026-11', amountCents: -5000, currency: 'BRL' }])
    })
    it('won without loss books nothing; won after a loss books the inverse entry in the month of the win', () => {
      expect(chargebackEntries(d, [{ at: at('2026-10-05T15:00:00Z'), status: 'needs_response' }, { at: at('2026-10-20T15:00:00Z'), status: 'won' }], tz)).toEqual([])
      const entries = chargebackEntries(d, [{ at: at('2026-10-20T15:00:00Z'), status: 'lost' }, { at: at('2027-01-10T15:00:00Z'), status: 'won' }], tz)
      expect(entries.map((e) => [e.kind, e.month, e.amountCents])).toEqual([['LOSS', '2026-10', -5000], ['LOSS_REVERSAL', '2027-01', 5000]])
    })
    it('repeated and out-of-order deliveries never double an entry; fee is optional (decision 1b) and not reversed', () => {
      const t = [{ at: at('2026-10-20T15:00:00Z'), status: 'lost', eventId: 'b' }, { at: at('2026-10-20T15:00:00Z'), status: 'lost', eventId: 'a' }, { at: at('2026-10-01T15:00:00Z'), status: 'needs_response' }]
      expect(chargebackEntries(d, t, tz)).toHaveLength(1)
      const withFee = chargebackEntries(d, [...t, { at: at('2026-12-01T15:00:00Z'), status: 'won' }], tz, 1500)
      expect(withFee.map((e) => e.amountCents)).toEqual([-6500, 5000])
    })
  })

  describe('closing option B', () => {
    const months = ['2026-09', '2026-10', '2026-11', '2026-12']
    const frozen = { '2026-09': { revenue: 100, expenses: 40 }, '2026-10': { revenue: 200, expenses: 50 } }
    const current = { '2026-09': { revenue: 130, expenses: 40 }, '2026-10': { revenue: 200, expenses: 20 }, '2026-11': { revenue: 300, expenses: 10 }, '2026-12': { revenue: 5, expenses: 0 } }
    it('closed months keep their frozen figures; changes move to the first open month, identified by origin; totals preserved', () => {
      const view = closingView({ months, closedThrough: '2026-10', frozen, current })
      expect(view.firstOpenMonth).toBe('2026-11')
      expect(view.months.map((m) => [m.month, m.closed, m.figures])).toEqual([
        ['2026-09', true, { revenue: 100, expenses: 40 }], ['2026-10', true, { revenue: 200, expenses: 50 }],
        ['2026-11', false, { revenue: 330, expenses: -20 }], ['2026-12', false, { revenue: 5, expenses: 0 }],
      ])
      expect(view.months[2].adjustments).toEqual([{ fromMonth: '2026-09', deltas: { revenue: 30 } }, { fromMonth: '2026-10', deltas: { expenses: -30 } }])
      const sum = (rows: Array<Record<string, number>>, k: string) => rows.reduce((n, r) => n + (r[k] ?? 0), 0)
      for (const k of ['revenue', 'expenses']) expect(sum(view.months.map((m) => m.figures), k)).toBe(sum(Object.values(current), k))
    })
    it('without closing it is the live view; a closed month without snapshot is refused', () => {
      expect(closingView({ months, closedThrough: null, frozen: {}, current }).months.every((m) => !m.closed && !m.adjustments.length)).toBe(true)
      expect(() => closingView({ months, closedThrough: '2026-10', frozen: { '2026-10': frozen['2026-10'] }, current })).toThrow('2026-09')
    })
  })

  it('timezone lock: any change is refused once a month is closed; same zone always allowed', () => {
    expect(timezoneChangeDecision({ closedThrough: null, from: 'America/Sao_Paulo', to: 'America/Manaus' }).allowed).toBe(true)
    expect(timezoneChangeDecision({ closedThrough: '2026-10', from: 'America/Sao_Paulo', to: 'America/Sao_Paulo' }).allowed).toBe(true)
    expect(timezoneChangeDecision({ closedThrough: '2026-10', from: 'America/Sao_Paulo', to: 'America/Manaus' })).toMatchObject({ allowed: false })
  })

  it('full refund before settlement closes the pending item; partial, settled and POS stay', () => {
    expect(fullRefundClosesPending({ refundedCents: 3000, amountCents: 3000, settled: false })).toBe(true)
    expect(fullRefundClosesPending({ refundedCents: 2999, amountCents: 3000, settled: false })).toBe(false)
    expect(fullRefundClosesPending({ refundedCents: 3000, amountCents: 3000, settled: true })).toBe(false)
    expect(fullRefundClosesPending({ refundedCents: null, amountCents: 3000, settled: false })).toBe(false)
  })

  describe('§38 robustness (consolidated proposal)', () => {
    const d = { id: 'dp2', amountCents: 8000, currency: 'BRL' }
    it('chargeback reversals: lost → won → lost books loss, reversal and a new loss; net equals the final state', () => {
      const entries = chargebackEntries(d, [
        { at: at('2026-09-10T15:00:00Z'), status: 'lost' }, { at: at('2026-10-10T15:00:00Z'), status: 'won' },
        { at: at('2026-11-10T15:00:00Z'), status: 'lost' }, { at: at('2026-11-11T15:00:00Z'), status: 'lost' },
      ], tz)
      expect(entries.map((e) => [e.kind, e.month, e.amountCents])).toEqual([['LOSS', '2026-09', -8000], ['LOSS_REVERSAL', '2026-10', 8000], ['LOSS', '2026-11', -8000]])
      expect(entries.reduce((n, e) => n + e.amountCents, 0)).toBe(-8000)
      // Reprocessing the same history (any order of delivery) produces exactly the same entries.
      const shuffled = chargebackEntries(d, [
        { at: at('2026-11-11T15:00:00Z'), status: 'lost' }, { at: at('2026-10-10T15:00:00Z'), status: 'won' },
        { at: at('2026-11-10T15:00:00Z'), status: 'lost' }, { at: at('2026-09-10T15:00:00Z'), status: 'lost' },
      ], tz)
      expect(shuffled).toEqual(entries)
    })

    it('closing B across successive closings: absorbed changes are never re-reported; totals always equal the live figures', () => {
      const months = ['2026-01', '2026-02', '2026-03', '2026-04']
      const live: Record<string, Record<string, number>> = { '2026-01': { r: 100 }, '2026-02': { r: 50 }, '2026-03': { r: 70 }, '2026-04': { r: 0 } }
      const total = (v: ReturnType<typeof closingView>) => v.months.reduce((n, m) => n + (m.figures.r ?? 0), 0)
      const liveTotal = () => Object.values(live).reduce((n, f) => n + f.r, 0)
      let state = closeThrough({ months, closedThrough: null, frozen: {}, current: live, month: '2026-01' })
      live['2026-01'] = { r: 110 } // retroactive change after January closed
      let view = closingView({ months, ...state, current: live })
      expect(view.months[1].adjustments).toEqual([{ fromMonth: '2026-01', deltas: { r: 10 } }])
      expect(total(view)).toBe(liveTotal())
      state = closeThrough({ months, ...state, current: live, month: '2026-02' })
      expect(state.frozen['2026-02']).toEqual({ r: 60 }) // February froze with the absorbed adjustment
      view = closingView({ months, ...state, current: live })
      expect(view.months[2].adjustments).toEqual([]) // §37 contract re-reported +10 (Jan) and −10 (Feb) here
      expect(total(view)).toBe(liveTotal())
      live['2026-02'] = { r: 45 } // a new change to February, now closed
      view = closingView({ months, ...state, current: live })
      expect(view.months[2].adjustments).toEqual([{ fromMonth: '2026-02', deltas: { r: -5 } }])
      expect(view.months.slice(0, 2).map((m) => m.figures.r)).toEqual([100, 60]) // closed months never move
      expect(total(view)).toBe(liveTotal())
      // Reprocessing: the same inputs always give the same records and view.
      expect(closeThrough({ months, ...state, current: live, month: '2026-03' })).toEqual(closeThrough({ months, ...state, current: live, month: '2026-03' }))
    })

    it('closing out of order or twice is refused', () => {
      const months = ['2026-01', '2026-02', '2026-03']
      const current = { '2026-01': { r: 1 }, '2026-02': { r: 2 }, '2026-03': { r: 3 } }
      expect(() => closeThrough({ months, closedThrough: null, frozen: {}, current, month: '2026-02' })).toThrow('2026-01')
      const s1 = closeThrough({ months, closedThrough: null, frozen: {}, current, month: '2026-01' })
      expect(() => closeThrough({ months, ...s1, current, month: '2026-01' })).toThrow('2026-02')
    })
  })
})
