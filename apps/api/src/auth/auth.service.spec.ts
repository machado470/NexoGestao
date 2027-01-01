import { UnauthorizedException } from '@nestjs/common'

import { AuthService } from './auth.service'

describe('AuthService Google OAuth', () => {
  const persistedUser = {
    id: 'user-persisted',
    email: 'existing@gmail.com',
    role: 'MEMBER',
    orgId: 'org-persisted',
    active: true,
    emailVerifiedAt: new Date(),
    person: { id: 'person-persisted', active: true },
  }

  function createSubject(foundUser: any = persistedUser) {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(foundUser),
        create: jest.fn(),
        update: jest.fn(),
      },
      organization: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
    }
    const jwt = { sign: jest.fn().mockReturnValue('signed-test-token') }
    const config = { get: jest.fn().mockReturnValue(undefined) }
    const service = new AuthService(
      prisma as any,
      jwt as any,
      {} as any,
      config as any,
    )

    return { service, prisma, jwt }
  }

  it('authenticates an active existing user with persisted identity and tenant data', async () => {
    const { service, prisma, jwt } = createSubject()

    const result = await service.validateGoogleUser({
      email: ' Existing@Gmail.com ',
      emailVerified: true,
      role: 'ADMIN',
      orgId: 'org-from-client',
    })

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'existing@gmail.com' },
      include: { person: true },
    })
    expect(jwt.sign).toHaveBeenCalledWith({
      sub: persistedUser.id,
      sessionVersion: 0,
      role: persistedUser.role,
      orgId: persistedUser.orgId,
      personId: persistedUser.person.id,
    })
    expect(result.user).toEqual({
      id: persistedUser.id,
      role: persistedUser.role,
      orgId: persistedUser.orgId,
      personId: persistedUser.person.id,
    })
  })

  it('denies an unknown user without creating identities, tenants, or a JWT', async () => {
    const { service, prisma, jwt } = createSubject(null)

    await expect(
      service.validateGoogleUser({ email: 'unknown@gmail.com', emailVerified: true }),
    ).rejects.toBeInstanceOf(UnauthorizedException)

    expect(prisma.user.create).not.toHaveBeenCalled()
    expect(prisma.user.update).not.toHaveBeenCalled()
    expect(prisma.organization.findFirst).not.toHaveBeenCalled()
    expect(prisma.organization.create).not.toHaveBeenCalled()
    expect(jwt.sign).not.toHaveBeenCalled()
  })

  it.each([
    ['an inactive account', { ...persistedUser, active: false }],
    ['an account without a person', { ...persistedUser, person: null }],
    [
      'an account with an inactive person',
      { ...persistedUser, person: { ...persistedUser.person, active: false } },
    ],
  ])('denies %s before issuing a JWT', async (_label, user) => {
    const { service, jwt } = createSubject(user)

    await expect(
      service.validateGoogleUser({ email: persistedUser.email, emailVerified: true }),
    ).rejects.toBeInstanceOf(UnauthorizedException)
    expect(jwt.sign).not.toHaveBeenCalled()
  })

  it('denies a Google profile without a valid email', async () => {
    const { service, prisma, jwt } = createSubject()

    await expect(service.validateGoogleUser({ email: '  ' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    )
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(jwt.sign).not.toHaveBeenCalled()
  })
  it.each([false, undefined])('denies Google profiles without verified email (%s)', async verified => {
    const { service, jwt } = createSubject()
    await expect(service.validateGoogleUser({ email: persistedUser.email, emailVerified: verified })).rejects.toBeInstanceOf(UnauthorizedException)
    expect(jwt.sign).not.toHaveBeenCalled()
  })

  // CFG-01: endereço de outro provedor não é prova, nem para conta já confirmada.
  it.each([null, undefined, '  '])('denies an e-mail Google does not answer for before looking the account up (hd: %s)', async hostedDomain => {
    const { service, prisma, jwt } = createSubject({ ...persistedUser, email: 'dono@provedor.test' })
    await expect(service.validateGoogleUser({ email: 'dono@provedor.test', emailVerified: true, hostedDomain }))
      .rejects.toMatchObject({ status: 401, response: expect.objectContaining({ code: 'GOOGLE_EMAIL_NOT_AUTHORITATIVE' }) })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
    expect(jwt.sign).not.toHaveBeenCalled()
  })
  it('accepts a managed company address', async () => {
    const { service } = createSubject()
    await expect(service.validateGoogleUser({ email: 'ana@empresa.test', emailVerified: true, hostedDomain: 'empresa.test' })).resolves.toMatchObject({ token: 'signed-test-token' })
  })
})
