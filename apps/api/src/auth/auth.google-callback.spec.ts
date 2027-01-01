import { UnauthorizedException } from '@nestjs/common'
import { AuthController } from './auth.controller'
import { assertGoogleOwnsEmail } from './google-authority'

describe('legacy Google callback (CFG-01)', () => {
  const settings: Record<string, string> = {
    GOOGLE_CLIENT_ID: 'id-ficticio', GOOGLE_CLIENT_SECRET: 'valor-ficticio', GOOGLE_REDIRECT_URL: 'https://api.test/auth/google/callback', FRONTEND_URL: 'https://nexo.test',
  }
  const run = async (validateGoogleUser: () => Promise<unknown>, query = {}) => {
    const redirect = jest.fn()
    const controller = new AuthController({ validateGoogleUser } as any, { get: (key: string) => settings[key] } as any, {} as any)
    await controller.googleAuthRedirect({ user: {}, query }, { redirect })
    return new URL(redirect.mock.calls[0][0])
  }

  it('sends the person back to sign in with guidance when Google does not answer for the address', async () => {
    const url = await run(async () => assertGoogleOwnsEmail({ email: 'dono@provedor.test', emailVerified: true }))
    expect(`${url.origin}${url.pathname}`).toBe('https://nexo.test/login')
    expect(url.searchParams.get('error')).toBe('google_email_not_authoritative')
    expect(url.searchParams.get('token')).toBeNull()
  })
  it('does not disclose why any other sign-in was refused', async () => {
    const url = await run(async () => { throw new UnauthorizedException('Conta não ativada') })
    expect(url.search).toBe('?error=google_oauth_callback_failed')
  })
  it('explains that the old password was voided, like the BFF flow', async () => {
    const url = await run(async () => ({ token: 'sessao-ficticia', credentialsReset: true }))
    expect(url.pathname).toBe('/auth/callback')
    expect(url.searchParams.get('redirect')).toBe('/profile?senha=anulada')
  })
  it('does not hide an unavailable service as a refusal', async () => {
    await expect(run(async () => { throw new Error('banco indisponível') })).rejects.toThrow('banco indisponível')
  })
})
