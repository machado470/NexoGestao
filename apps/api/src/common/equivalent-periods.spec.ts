import { monthToDateVsPrevious, percentChange, rollingDaysVsPrevious, shiftCivilDay, todayVsYesterday } from './equivalent-periods'

const iso = (d: Date) => d.toISOString()

describe('equivalent comparison periods (organization civil calendar)', () => {
  it('compares today until now with yesterday until the same elapsed time', () => {
    // 10:30 in São Paulo (UTC-3)
    const periods = todayVsYesterday(new Date('2026-12-11T13:30:00Z'), 'America/Sao_Paulo')
    expect(iso(periods.current.from)).toBe('2026-12-11T03:00:00.000Z')
    expect(iso(periods.current.to)).toBe('2026-12-11T13:30:00.000Z')
    expect(iso(periods.previous.from)).toBe('2026-12-10T03:00:00.000Z')
    expect(iso(periods.previous.to)).toBe('2026-12-10T13:30:00.000Z')
  })

  it('uses the civil day of the organization, not UTC, near midnight', () => {
    // 2026-12-12 01:00 UTC is still 2026-12-11 22:00 in São Paulo
    const periods = todayVsYesterday(new Date('2026-12-12T01:00:00Z'), 'America/Sao_Paulo')
    expect(iso(periods.current.from)).toBe('2026-12-11T03:00:00.000Z')
    expect(iso(periods.previous.from)).toBe('2026-12-10T03:00:00.000Z')
  })

  it('caps yesterday at its real end on a DST day (23-hour day)', () => {
    // New York, 2026-03-09 23:30 local follows the 23-hour 2026-03-08
    const periods = todayVsYesterday(new Date('2026-03-10T03:30:00Z'), 'America/New_York')
    expect(iso(periods.previous.from)).toBe('2026-03-08T05:00:00.000Z')
    expect(iso(periods.previous.to)).toBe('2026-03-09T04:00:00.000Z')
  })

  it('compares month-to-date with the same elapsed time of the previous month, capped at its end', () => {
    const periods = monthToDateVsPrevious(new Date('2026-12-11T13:30:00Z'), 'America/Sao_Paulo')
    expect(iso(periods.current.from)).toBe('2026-12-01T03:00:00.000Z')
    expect(iso(periods.previous.from)).toBe('2026-11-01T03:00:00.000Z')
    expect(iso(periods.previous.to)).toBe('2026-11-11T13:30:00.000Z')
    const march31 = monthToDateVsPrevious(new Date('2027-03-31T20:00:00Z'), 'America/Sao_Paulo')
    expect(iso(march31.previous.to)).toBe('2027-03-01T03:00:00.000Z')
  })

  it('builds rolling windows of whole civil days plus the elapsed part of today', () => {
    const periods = rollingDaysVsPrevious(new Date('2026-12-11T13:30:00Z'), 'America/Sao_Paulo', 7)
    expect(iso(periods.current.from)).toBe('2026-12-05T03:00:00.000Z')
    expect(iso(periods.previous.from)).toBe('2026-11-28T03:00:00.000Z')
    expect(iso(periods.previous.to)).toBe('2026-12-04T13:30:00.000Z')
    expect(() => rollingDaysVsPrevious(new Date(), 'UTC', 0)).toThrow(RangeError)
  })

  it('shifts civil days across DST without drifting the start of day', () => {
    expect(iso(shiftCivilDay(new Date('2026-03-09T12:00:00Z'), 'America/New_York', -1))).toBe('2026-03-08T05:00:00.000Z')
    expect(iso(shiftCivilDay(new Date('2026-03-07T12:00:00Z'), 'America/New_York', 2))).toBe('2026-03-09T04:00:00.000Z')
  })

  it('returns no percentage without a comparable base', () => {
    expect(percentChange(12, 10)).toBe(20)
    expect(percentChange(5, 10)).toBe(-50)
    expect(percentChange(5, 0)).toBeNull()
    expect(percentChange(0, 0)).toBeNull()
  })
})
