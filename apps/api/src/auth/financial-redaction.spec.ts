import { redactAmounts, redactCustomerWorkspace, redactOperationalRisk, redactServiceOrderCharge } from './financial-redaction'

describe('financial redaction helpers (§37)', () => {
  it('nulls every *Cents number deeply, keeps keys, counts, labels and dates, and never mutates the input', () => {
    const at = new Date('2026-12-01T12:00:00Z')
    const input = { amountCents: 100, nested: { totalSpentCents: 5, items: [{ feeCents: 1, count: 3 }] }, overdueCharges: 2, label: 'x', at, currency: 'BRL' }
    const copy = JSON.parse(JSON.stringify(input))
    const out = redactAmounts(input)
    expect(out).toEqual({ amountCents: null, nested: { totalSpentCents: null, items: [{ feeCents: null, count: 3 }] }, overdueCharges: 2, label: 'x', at, currency: 'BRL' })
    expect(JSON.parse(JSON.stringify(input))).toEqual(copy)
    expect(redactAmounts(null)).toBeNull()
    expect(redactAmounts('a')).toBe('a')
  })

  it('nulls only the amount risk factor (value/threshold), not the counting factors', () => {
    const breakdown = [
      { code: 'HIGH_OVERDUE_AMOUNT', label: 'Valor', points: 25, value: 150000, threshold: 100000 },
      { code: 'OVERDUE_CHARGES', label: 'Vencidas', points: 50, value: 2, threshold: 1 },
    ]
    expect(redactOperationalRisk({ breakdown, factors: { overdueAmountCents: 150000, overdueCharges: 2 } })).toEqual({
      breakdown: [{ ...breakdown[0], value: null, threshold: null }, breakdown[1]],
      factors: { overdueAmountCents: null, overdueCharges: 2 },
      financialDataRestricted: true,
    })
  })

  it('workspace: no charges, no total spent, no spending block, timeline amounts nulled, events kept', () => {
    const out = redactCustomerWorkspace({
      customer: { id: 'c' }, serviceOrders: [{ amountCents: 9 }], charges: [{ amountCents: 1 }],
      timeline: [{ metadata: { amountCents: 1, status: 'PAID' } }, { metadata: null }],
      totalSpentCents: 10, spending: { source: 'LEDGER' },
    })
    expect(out).toEqual({
      customer: { id: 'c' }, serviceOrders: [{ amountCents: 9 }], charges: [],
      timeline: [{ metadata: { amountCents: null, status: 'PAID' } }, { metadata: null }],
      totalSpentCents: null, financialDataRestricted: true,
    })
  })

  it('service order: only the linked charge amount is removed', () => {
    const order = { id: 'o', amountCents: 9, financialSummary: { hasCharge: true, chargeStatus: 'OVERDUE', chargeAmountCents: 5 } }
    expect(redactServiceOrderCharge(order)).toEqual({ ...order, financialSummary: { ...order.financialSummary, chargeAmountCents: null } })
    expect(redactServiceOrderCharge({ id: 'x', financialSummary: null })).toEqual({ id: 'x', financialSummary: null })
  })
})
