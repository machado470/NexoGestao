import { EmailService } from './email.service'

describe('EmailService simulated provider delivery', () => {
  afterEach(() => jest.restoreAllMocks())

  it('delivers an invitation link through the simulated provider without network access', async () => {
    const token = 'simulated-invite-token'
    const inviteLink = `https://nexo.test/auth/accept-invite?token=${token}`
    const provider = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'simulated-provider-message' }),
    } as Response)
    const configValues: Record<string, string> = {
      RESEND_API_KEY: 're_test_simulated_only',
      EMAIL_FROM: 'qa@nexo.test',
    }
    const service = new EmailService({
      get: (key: string) => configValues[key],
    } as any)

    await expect(service.sendInvite('qa-user@nexo.test', inviteLink, 'Equipe QA')).resolves.toBe(true)

    expect(provider).toHaveBeenCalledTimes(1)
    expect(provider.mock.calls[0][0]).toBe('https://api.resend.com/emails')
    const options = provider.mock.calls[0][1] as RequestInit
    expect(options.method).toBe('POST')
    expect((options.headers as Record<string, string>).Authorization).toBe('Bearer re_test_simulated_only')
    const payload = JSON.parse(options.body as string)
    expect(payload).toEqual(expect.objectContaining({
      from: 'qa@nexo.test',
      to: 'qa-user@nexo.test',
      subject: 'Convite para NexoGestao',
    }))
    expect(payload.html).toContain(inviteLink)
    expect(payload.text).toContain(inviteLink)
  })
})
