import { sanitizeSentryEvent, sanitizeUrl } from './sentry-sanitize'

describe('Sentry event minimization (§37, AUD-35)', () => {
  it('drops credentials, bodies, cookies and identifying headers; keeps request id, method and route', () => {
    const event = {
      exception: { values: [{ type: 'Error', value: 'falha fictícia' }] },
      request: {
        method: 'POST', url: 'https://api.exemplo.invalid/quote-approval/respond?token=abc123&page=2',
        query_string: 'token=abc123&page=2',
        headers: { authorization: 'Bearer x', Cookie: 'nexo_token=x', 'stripe-signature': 't=1', 'x-api-key': 'k', 'x-forwarded-for': '10.0.0.1', 'x-request-id': 'req-1', 'content-type': 'application/json' },
        cookies: { nexo_token: 'x' }, data: { cpfCnpj: '00000000000', amountCents: 5000 }, env: { REMOTE_ADDR: '10.0.0.1' },
      },
      user: { id: 'u1', orgId: 'o1', email: 'pessoa@exemplo.invalid', ip_address: '10.0.0.1', username: 'Fulano' },
      extra: { url: '/customers?search=Fulano&customerId=c1', method: 'GET', statusCode: 500, metadata: { amountCents: 100, totalSpentCents: 5, phone: '11999990000', status: 'PAID' } },
      breadcrumbs: [{ message: 'http', data: { url: '/x?token=t', status_code: 200 } }],
    }
    const out: any = sanitizeSentryEvent(event)
    expect(out.exception).toEqual(event.exception)
    expect(out.request).toEqual({
      method: 'POST', url: 'https://api.exemplo.invalid/quote-approval/respond?token=[removido]&page=2', query_string: 'token=[removido]&page=2',
      headers: { 'x-request-id': 'req-1', 'content-type': 'application/json' },
    })
    expect(out.user).toEqual({ id: 'u1', orgId: 'o1' })
    expect(out.extra).toEqual({ url: '/customers?search=[removido]&customerId=c1', method: 'GET', statusCode: 500, metadata: { amountCents: '[removido]', totalSpentCents: '[removido]', phone: '[removido]', status: 'PAID' } })
    expect(out.breadcrumbs).toEqual([{ message: 'http', data: { url: '/x?token=[removido]', status_code: 200 } }])
    expect(JSON.stringify(out)).not.toMatch(/Fulano|abc123|pessoa@|11999990000|00000000000|Bearer|nexo_token=x|10\.0\.0\.1/)
    expect(event.request.headers.authorization).toBe('Bearer x') // input not mutated
  })

  it('urls: long opaque values (approval tokens) are removed even under neutral names; paths and ids stay', () => {
    expect(sanitizeUrl('/service-acceptance/view?t=0123456789abcdef0123456789abcdef01')).toBe('/service-acceptance/view?t=[removido]')
    expect(sanitizeUrl('/finance/charges?page=1&status=PAID')).toBe('/finance/charges?page=1&status=PAID')
    expect(sanitizeUrl('/sem-query')).toBe('/sem-query')
  })
})
