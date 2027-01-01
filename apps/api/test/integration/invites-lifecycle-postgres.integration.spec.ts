import { actorSession } from '../../src/auth/actor-session'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import * as bcrypt from 'bcrypt'
import { EmailService } from '../../src/email/email.service'
import { InvitesService } from '../../src/invites/invites.service'
import { describeRealIntegration } from './infra-guards'

describeRealIntegration('Invites lifecycle with real PostgreSQL', () => {
  jest.setTimeout(30000)
  const prisma = new PrismaClient()
  const orgId = randomUUID(), adminId = randomUUID(), adminPersonId = randomUUID()
  const admin = actorSession({ sub: adminId, personId: adminPersonId, orgId, sessionVersion: 0, exp: 4_102_444_800 })
  const email = { sendInvite: jest.fn() }
  const auth = { createSessionPayload: jest.fn().mockReturnValue({ token: 'test-session' }) }
  const service = new InvitesService(prisma as any, email as any, { get: () => 'https://nexo.test' } as any, auth as any)

  beforeAll(async () => {
    await prisma.organization.create({ data: { id: orgId, name: 'Invitation integration', slug: `invite-${orgId}` } })
    await prisma.user.create({ data: { id: adminId, orgId, email: `${adminId}@invite.test`, role: 'ADMIN', active: true, emailVerifiedAt: new Date(), person: { create: { id: adminPersonId, orgId, name: 'Admin', role: 'Gestão' } } } })
    const plan = await prisma.plan.upsert({ where: { name: 'BUSINESS' }, update: {}, create: { name: 'BUSINESS', displayName: 'Business', priceCents: 0 } })
    await prisma.subscription.create({ data: { orgId, planId: plan.id, status: 'ACTIVE', currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 86_400_000) } })
  })
  beforeEach(() => {
    email.sendInvite.mockReset().mockResolvedValue(true)
    auth.createSessionPayload.mockClear()
  })
  afterAll(async () => {
    await prisma.subscription.deleteMany({ where: { orgId } })
    await prisma.auditEvent.deleteMany({ where: { orgId } })
    await prisma.person.deleteMany({ where: { orgId } })
    await prisma.user.deleteMany({ where: { orgId } })
    await prisma.organization.deleteMany({ where: { id: orgId } })
    await prisma.$disconnect()
  })
  async function pending() {
    const rawToken = randomUUID()
    const user = await prisma.user.create({ data: {
      orgId, email: `${randomUUID()}@invite.test`, role: 'STAFF', active: false,
      inviteToken: await bcrypt.hash(rawToken, 10), inviteExpiresAt: new Date(Date.now() + 60000),
    } })
    return { user, rawToken }
  }

  it('invalidates the old token after resend and activates with the new link', async () => {
    const { user, rawToken } = await pending()
    await service.resendInvite(orgId, user.id, 'Admin', admin)
    const newToken = new URL(email.sendInvite.mock.calls[0][1]).searchParams.get('token')!
    await expect(service.acceptInvite(user.email, rawToken, 'Ana', 'Password123!')).rejects.toThrow()
    await expect(service.acceptInvite(user.email, newToken, 'Ana', 'Password123!')).resolves.toMatchObject({ success: true })
    expect(await prisma.person.count({ where: { orgId, userId: user.id } })).toBe(1)
  })

  it('activates a contractor and carries its linked person into the session', async () => {
    const address = `${randomUUID()}@invite.test`
    const invite = await service.createInvite(orgId, address, 'Admin', 'CONTRACTOR', admin)
    expect(invite.role).toBe('CONTRACTOR')
    const token = new URL(email.sendInvite.mock.calls[0][1]).searchParams.get('token')!
    await expect(service.acceptInvite(address, token, 'Prestador', 'Password123!'))
      .resolves.toMatchObject({ success: true })
    const user = await prisma.user.findUniqueOrThrow({ where: { id: invite.id }, include: { person: true } })
    expect(user).toMatchObject({ active: true, role: 'CONTRACTOR', person: { orgId, role: 'CONTRACTOR' } })
    expect(auth.createSessionPayload).toHaveBeenCalledWith(
      expect.objectContaining({ id: user.id, role: 'CONTRACTOR', person: expect.objectContaining({ id: user.person!.id }) }),
    )
  })

  it('creates and activates an invitation delivered by the simulated email provider', async () => {
    const configValues: Record<string, string> = {
      RESEND_API_KEY: 're_test_simulated_only',
      EMAIL_FROM: 'qa@nexo.test',
      FRONTEND_URL: 'https://nexo.test',
    }
    const config = {
      get: (key: string) => configValues[key],
    }
    const provider = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 'simulated-provider-message' }), { status: 200 }),
    )
    try {
      const emailService = new EmailService(config as any)
      const providerBackedInvites = new InvitesService(prisma as any, emailService, config as any, auth as any)
      const address = `${randomUUID()}@invite.test`
      const invite = await providerBackedInvites.createInvite(orgId, address, 'Admin', 'STAFF', admin)
      const requestBody = JSON.parse(provider.mock.calls[0][1]?.body as string)
      const link = requestBody.html.match(/href="([^"]*\/auth\/accept-invite\?token=[^"]+)"/)?.[1]
      expect(provider).toHaveBeenCalledTimes(1)
      expect(requestBody.to).toBe(address)
      expect(link).toBeTruthy()

      await expect(providerBackedInvites.acceptInvite(address, new URL(link!).searchParams.get('token')!, 'Pessoa QA', 'Password123!'))
        .resolves.toMatchObject({ success: true })
      expect(await prisma.user.findUniqueOrThrow({ where: { id: invite.id } })).toMatchObject({ active: true, role: 'STAFF' })
      expect(await prisma.person.count({ where: { orgId, userId: invite.id } })).toBe(1)
    } finally {
      provider.mockRestore()
    }
  })

  it('revokes idempotently and rejects activation of the revoked link', async () => {
    const { user, rawToken } = await pending()
    await service.revokeInvite(orgId, user.id, admin)
    await service.revokeInvite(orgId, user.id, admin)
    await expect(service.acceptInvite(user.email, rawToken, 'Ana', 'Password123!')).rejects.toThrow()
    expect(await prisma.auditEvent.count({ where: { orgId, entityId: user.id, action: 'INVITE_REVOKED' } })).toBe(1)
    // O e-mail fica livre; o registro continua na Auditoria.
    expect(await prisma.user.findUnique({ where: { email: user.email } })).toBeNull()
  })

  it('allows only one of two concurrent acceptances to create a person and session', async () => {
    const { user, rawToken } = await pending()
    const results = await Promise.allSettled([
      service.acceptInvite(user.email, rawToken, 'Ana', 'Password123!'),
      service.acceptInvite(user.email, rawToken, 'Ana', 'Password123!'),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(await prisma.person.count({ where: { orgId, userId: user.id } })).toBe(1)
    expect(auth.createSessionPayload).toHaveBeenCalledTimes(1)
  })

  it('never activates a link successfully revoked in a concurrent request', async () => {
    const { user, rawToken } = await pending()
    const results = await Promise.allSettled([
      service.acceptInvite(user.email, rawToken, 'Ana', 'Password123!'),
      service.revokeInvite(orgId, user.id, admin),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const persisted = await prisma.user.findUnique({ where: { id: user.id } })
    if (results[0].status === 'fulfilled') expect(persisted).toMatchObject({ active: true, inviteToken: null })
    else expect(persisted).toBeNull()
  })

  it('does not restore a revoked token when delivery fails after concurrent revocation', async () => {
    const { user, rawToken } = await pending()
    email.sendInvite.mockImplementationOnce(async () => {
      await service.revokeInvite(orgId, user.id, admin)
      return false
    })
    await expect(service.resendInvite(orgId, user.id, 'Admin', admin)).rejects.toThrow('Não foi possível reenviar')
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull()
    await expect(service.acceptInvite(user.email, rawToken, 'Ana', 'Password123!')).rejects.toThrow()
  })
})
