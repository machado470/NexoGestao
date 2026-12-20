import Stripe from 'stripe'
import { PaymentsService } from './payments.service'

// §36 (G1) — signed dispute webhooks: authoritative state read from the provider, no accounting call. Local fakes only.
describe('Signed dispute (chargeback) webhooks', () => {
  const secret = 'whsec_dispute_local_only'
  function fixture() {
    const disputes = { record: jest.fn().mockResolvedValue({ duplicate: false }) }
    const finance = { payCharge: jest.fn() }
    const refunds = { record: jest.fn(), reverse: jest.fn() }
    const service = new PaymentsService({ get: (key: string) => key === 'STRIPE_SECRET_KEY' ? 'sk_test_local_only' : key === 'STRIPE_WEBHOOK_SECRET' ? secret : 'test' } as any,
      {} as any, finance as any, refunds as any, disputes as any)
    const stripe = (service as any).stripe as Stripe
    const dispute: any = { id: 'dp_1', status: 'needs_response', reason: 'fraudulent', payment_intent: 'pi_1', amount: 5000, currency: 'brl', created: 200 }
    const retrieve = jest.spyOn(stripe.disputes, 'retrieve').mockImplementation(async () => dispute)
    jest.spyOn(stripe.paymentIntents, 'retrieve').mockResolvedValue({ id: 'pi_1', metadata: { orgId: 'org', chargeId: 'charge' } } as any)
    const send = (type: string, object: any) => {
      const payload = JSON.stringify({ id: 'evt_dispute', created: 201, type, data: { object } })
      return service.handleWebhook(Buffer.from(payload), Stripe.webhooks.generateTestHeaderString({ payload, secret }))
    }
    return { disputes, finance, refunds, service, dispute, retrieve, send }
  }

  it.each(['charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated'])(
    '%s records the provider state from the intent metadata (body is not trusted)', async (type) => {
      const f = fixture()
      await f.send(type, { id: 'dp_1', status: 'won', amount: 1, metadata: { orgId: 'forged' } })
      expect(f.retrieve).toHaveBeenCalledWith('dp_1', {}, expect.anything())
      expect(f.disputes.record).toHaveBeenCalledWith({ orgId: 'org', chargeId: 'charge', paymentIntentId: 'pi_1', providerDisputeId: 'dp_1', providerEventId: 'evt_dispute',
        status: 'needs_response', reason: 'fraudulent', amountCents: 5000, currency: 'brl', openedAt: new Date(200000) })
      // No accounting effect: no payment, refund or reversal is booked.
      expect(f.finance.payCharge).not.toHaveBeenCalled()
      expect(f.refunds.record).not.toHaveBeenCalled()
      expect(f.refunds.reverse).not.toHaveBeenCalled()
    })

  it('ignores disputes of payments outside the tenant mapping', async () => {
    const f = fixture()
    jest.spyOn((f.service as any).stripe.paymentIntents, 'retrieve').mockResolvedValue({ id: 'pi_1', metadata: {} } as any)
    await expect(f.send('charge.dispute.created', { id: 'dp_1' })).resolves.toEqual({ received: true })
    expect(f.disputes.record).not.toHaveBeenCalled()
  })

  it('propagates "payment not reconciled yet" so the provider retries', async () => {
    const f = fixture()
    f.disputes.record.mockRejectedValue(new Error('Pagamento da contestação ainda não conciliado'))
    await expect(f.send('charge.dispute.created', { id: 'dp_1' })).rejects.toThrow('ainda não conciliado')
  })

  it('verifies the signature before reading the provider', async () => {
    const f = fixture()
    await expect(f.service.handleWebhook(Buffer.from('{}'), 'invalid')).rejects.toThrow()
    expect(f.retrieve).not.toHaveBeenCalled()
    expect(f.disputes.record).not.toHaveBeenCalled()
  })
})
