import { NotFoundException } from '@nestjs/common'
import { ApiExceptionFilter, INTERNAL_ERROR_MESSAGE } from './api-exception.filter'
import { ledgerSignals } from '../finance/ledger-signals'

describe('§30 ApiExceptionFilter counts receipts-ledger failures for the monitor', () => {
  const host = (orgId?: string) => {
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), headersSent: false }
    return { res, host: { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ requestId: 'r1', user: orgId ? { orgId } : undefined }) }) } as any }
  }
  beforeEach(() => ledgerSignals.reset())

  it('records a trigger rejection for the tenant and still answers a generic 500 without the database text', () => {
    const { res, host: h } = host('org-1')
    new ApiExceptionFilter().catch(new Error('ERROR: Entrada do razão sem documento de origem verificado (POS_PAYMENT: abc).'), h)
    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json.mock.calls[0][0].message).toBe(INTERNAL_ERROR_MESSAGE)
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('razão')
    expect(ledgerSignals.snapshot('org-1').byKind.RECORDING_REJECTED).toBe(1)
  })

  it('ignores unrelated errors', () => {
    const { host: h } = host('org-1')
    new ApiExceptionFilter().catch(new NotFoundException('Cliente não encontrado'), h)
    new ApiExceptionFilter().catch(new Error('connection reset'), h)
    expect(ledgerSignals.snapshot().total).toBe(0)
  })
})
