import { TimelineController } from './timeline.controller'
import { PersonsTimelineController } from '../persons/persons.timeline.controller'
import { presentTimelineEvent, redactTimelineFinance } from './timeline.presenter'

// §36 (G6) — amounts in timeline metadata only for finance readers (ADMIN/MANAGER), same rule as the dashboard (§34).
const raw = (id: string, metadata: Record<string, unknown>) =>
  ({ id, orgId: 'org-1', action: 'PAYMENT_RECEIVED', description: 'Pagamento recebido', createdAt: new Date('2026-11-10T12:00:00Z'),
    customerId: 'c-1', serviceOrderId: null, appointmentId: null, chargeId: null, personId: null, metadata, person: null }) as any

const events = [
  presentTimelineEvent(raw('e1', { amountCents: 12345, currency: 'BRL', status: 'PAID' })),
  presentTimelineEvent(raw('e2', { status: 'DONE' })),
]

describe('timeline financial redaction (§36, G6)', () => {
  const service = {
    listByOrg: jest.fn(async () => events),
    listByCustomerInOrg: jest.fn(async () => events),
    listByServiceOrderInOrg: jest.fn(async () => events),
    listByPersonInOrg: jest.fn(async () => events),
  }
  const controller = new TimelineController(service as any)
  const persons = new PersonsTimelineController({ person: { findFirst: jest.fn(async () => ({ id: 'p-1' })) } } as any, service as any)

  const routes = (role: string) => [
    () => controller.listByOrg('org-1', { role }, {} as any).then((r) => r.data),
    () => controller.listByCustomer('org-1', { role }, 'c-1').then((r) => r.data),
    () => controller.listByServiceOrder('org-1', { role }, 'so-1').then((r) => r.data),
    () => persons.list('org-1', { role }, 'p-1'),
  ]

  it.each(['ADMIN', 'MANAGER'])('%s keeps amounts on every timeline route', async (role) => {
    for (const route of routes(role)) expect(await route()).toEqual(events)
  })

  it.each(['STAFF', 'VIEWER', 'CONTRACTOR', 'OPERADOR', 'FINANCEIRO', ''])('%s gets the event without the amount', async (role) => {
    for (const route of routes(role)) {
      const data = await route()
      expect(data).toHaveLength(2)
      expect(data[0].metadata).toEqual({ currency: 'BRL', status: 'PAID', financialDataRestricted: true })
      expect(data[0]).toMatchObject({ id: 'e1', eventType: events[0].eventType, description: 'Pagamento recebido' })
      expect(data[1]).toBe(events[1]) // nothing financial: untouched
      expect(JSON.stringify(data)).not.toContain('12345')
    }
  })

  it('does not mutate the presented events', () => {
    redactTimelineFinance(events, false)
    expect(events[0].metadata).toEqual({ amountCents: 12345, currency: 'BRL', status: 'PAID' })
  })
})
