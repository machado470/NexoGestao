import { ForbiddenException } from '@nestjs/common'
import { INTERNAL_AUTH_RESULT } from '../common/internal-auth/internal-auth.middleware'
import type { InternalAuthService } from '../common/internal-auth/internal-auth.service'
import { LumaInternalCallGuard } from './luma-internal-call.guard'

const context = (result?: { status: string }) => {
  const req: any = {}
  if (result) Object.defineProperty(req, INTERNAL_AUTH_RESULT, { value: result })
  return { switchToHttp: () => ({ getRequest: () => req }) } as any
}
const guard = (mode: 'off' | 'observe') => new LumaInternalCallGuard({ config: { mode } } as unknown as InternalAuthService)

describe('LumaInternalCallGuard', () => {
  const previous = process.env.NODE_ENV
  afterEach(() => {
    process.env.NODE_ENV = previous
  })

  it('observe: só o resultado "valid" do middleware passa', () => {
    expect(guard('observe').canActivate(context({ status: 'valid' }))).toBe(true)
    for (const status of ['missing', 'malformed', 'unknown_kid', 'expired', 'future', 'bad_signature', 'replay', 'replay_check_unavailable']) {
      expect(() => guard('observe').canActivate(context({ status }))).toThrow(ForbiddenException)
    }
    expect(() => guard('observe').canActivate(context())).toThrow(ForbiddenException)
  })

  it('off em produção: falha fechada (403); fora de produção passa, para desenvolvimento e testes', () => {
    process.env.NODE_ENV = 'production'
    expect(() => guard('off').canActivate(context({ status: 'valid' }))).toThrow(ForbiddenException)
    process.env.NODE_ENV = 'test'
    expect(guard('off').canActivate(context())).toBe(true)
  })
})
