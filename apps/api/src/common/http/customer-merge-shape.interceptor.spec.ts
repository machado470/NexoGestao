import { stripUnmergedCustomerFields } from './customer-merge-shape.interceptor'

describe('stripUnmergedCustomerFields (F2 · Lote 13)', () => {
  it('removes null merge fields from nested customers, keeping everything else', () => {
    const createdAt = new Date('2026-12-01T00:00:00Z')
    const payload = { items: [{ id: 'c1', amountCents: 100, customer: { id: 'x', name: 'Ana', mergedIntoId: null, mergedAt: null, createdAt } }], meta: { page: 1 } }
    stripUnmergedCustomerFields(payload)
    expect(payload.items[0].customer).toEqual({ id: 'x', name: 'Ana', createdAt })
    expect(payload.items[0].customer.createdAt).toBe(createdAt)
    expect(payload.meta).toEqual({ page: 1 })
  })

  it('keeps the fields of a merged customer', () => {
    const mergedAt = new Date()
    const customer = { id: 'y', mergedIntoId: 'x', mergedAt }
    expect(stripUnmergedCustomerFields({ customer })).toEqual({ customer: { id: 'y', mergedIntoId: 'x', mergedAt } })
  })

  it('leaves primitives, dates and objects without both fields untouched', () => {
    expect(stripUnmergedCustomerFields(null)).toBeNull()
    expect(stripUnmergedCustomerFields('texto')).toBe('texto')
    expect(stripUnmergedCustomerFields({ mergedIntoId: null })).toEqual({ mergedIntoId: null })
  })
})
