import { treasuryCents, treasuryCurrency, treasuryInstallments } from './treasury-rules'

describe('Treasury V9 monetary rules', () => {
  it('conserves every cent when dividing the total into dated installments', () => {
    const parts = treasuryInstallments(1001, ['2026-12-20','2027-01-20','2027-02-20'])
    expect(parts.map(p => p.amountCents)).toEqual([334,334,333])
    expect(parts.map(p => p.installmentNumber)).toEqual([1,2,3])
    expect(parts.every(p => p.installmentCount === 3)).toBe(true)
    expect(parts[1].dueDate.toISOString()).toBe('2027-01-20T00:00:00.000Z')
  })

  it('rejects invalid monetary input and installments without a positive cent each', () => {
    for (const n of [0,-1,0.5,NaN,Infinity,2147483648]) expect(() => treasuryCents(n)).toThrow()
    expect(treasuryCents(0,true)).toBe(0)
    expect(() => treasuryInstallments(1,['2027-01-01','2027-01-02'])).toThrow()
    expect(() => treasuryInstallments(10,[])).toThrow()
  })

  it('rejects nonexistent, malformed and unsorted civil dates', () => {
    for (const dates of [['2027-02-29'],['2027-04-31'],['2027-01-01T12:00:00Z'],['2027-01-02','2027-01-01'],['2027-01-01','2027-01-01']]) {
      expect(() => treasuryInstallments(100,dates)).toThrow()
    }
    expect(treasuryInstallments(100,['2028-02-29'])).toHaveLength(1)
  })

  it('does not assume BRL or silently normalize a missing currency', () => {
    expect(treasuryCurrency('BRL')).toBe('BRL')
    expect(treasuryCurrency('USD')).toBe('USD')
    for (const currency of ['brl','','BR',' BRL']) expect(() => treasuryCurrency(currency)).toThrow()
  })
})
