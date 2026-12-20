import { AuthService } from './auth.service'

/** §38 — sem provedor de e-mail, o aviso no log identifica o usuário pelo id, nunca pelo endereço (dado pessoal). */
describe('verification e-mail without provider (§38, privacy)', () => {
  it('logs the user id and never the e-mail address', async () => {
    const warn = jest.fn()
    const result = await AuthService.prototype.sendVerificationEmail.call({ resend: null, logger: { warn } } as any, 'user-1', 'pessoa@exemplo.invalid')
    expect(result).toBe('provider_unavailable')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('userId=user-1')
    expect(JSON.stringify(warn.mock.calls)).not.toContain('pessoa@')
  })
})
