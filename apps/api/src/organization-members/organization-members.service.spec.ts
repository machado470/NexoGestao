import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { actorSession } from '../auth/actor-session'
import { OrganizationMembersService } from './organization-members.service'

const actor = (sub = 'actor') => actorSession({ sub, orgId: 'org-1', personId: `person-${sub}`, sessionVersion: 3, sid: 'session-1', exp: 4_102_444_800 })
const stamp = new Date('2026-11-08T12:00:00Z')
describe('OrganizationMembersService', () => {
  const user = { findFirst: jest.fn(), count: jest.fn(), update: jest.fn() }
  const auditEvent = { create: jest.fn(), findFirst: jest.fn() }
  const subscription = { findUnique: jest.fn() }
  const tx = { user, auditEvent, subscription, $queryRaw: jest.fn(), $executeRaw: jest.fn() }
  const prisma = { $transaction: jest.fn() }
  const service = new OrganizationMembersService(prisma as any)
  const member = { id: 'member', email: 'm@example.com', role: 'STAFF', active: true, updatedAt: stamp, emailVerifiedAt: stamp, person: { id: 'person', active: true } }
  beforeEach(() => {
    jest.resetAllMocks()
    prisma.$transaction.mockImplementation(callback => callback(tx))
    user.findFirst.mockResolvedValueOnce({ id: 'actor', role: 'ADMIN', active: true }).mockResolvedValue(member)
    tx.$queryRaw.mockResolvedValue([{ id: 'locked' }])
    user.count.mockResolvedValue(1)
    user.update.mockResolvedValue({ ...member, role: 'VIEWER' })
  })
  it('authorizes the persisted actor after locking the tenant and audits the update', async () => {
    await service.updateMember('org-1', actor(), 'member', { role: 'VIEWER', expectedUpdatedAt: stamp.toISOString() })
    // Empresa, conta e sessão, nesta ordem.
    const locks = tx.$queryRaw.mock.calls.map(([query]) => query.strings.join('?').replace(/\s+/g, ' ').trim())
    expect(locks).toEqual([expect.stringMatching(/"Organization".*FOR UPDATE$/), expect.stringMatching(/"User".*"sessionVersion"/), expect.stringMatching(/"UserSession".*"sessionVersion".*"revokedAt" IS NULL/)])
    expect(user.findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { id: 'actor', orgId: 'org-1', active: true, role: { in: ['ADMIN'] }, person: { is: { id: 'person-actor', active: true } } } }))
    expect(user.findFirst).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { id: 'member', orgId: 'org-1', person: { isNot: null } } }))
    expect(user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'member' }, data: { role: 'VIEWER', active: true } }))
    expect(auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ orgId: 'org-1', actorUserId: 'actor', action: 'ORGANIZATION_MEMBER_ACCESS_UPDATED', metadata: { previousRole: 'STAFF', role: 'VIEWER', previouslyActive: true, active: true } }) })
  })
  it('rejects an actor whose role or activation changed while waiting for the lock', async () => {
    user.findFirst.mockReset().mockResolvedValue(null)
    await expect(service.updateMember('org-1', actor(), 'member', { active: false, expectedUpdatedAt: stamp.toISOString() })).rejects.toBeInstanceOf(ForbiddenException)
    expect(user.update).not.toHaveBeenCalled()
  })
  it.each([
    ['its account version changed', [[{ id: 'org' }], []]],
    ['the session was ended', [[{ id: 'org' }], [{ id: 'actor' }], []]],
  ])('rejects a session that stopped being valid while waiting: %s', async (_label, rows) => {
    tx.$queryRaw.mockReset()
    for (const row of rows) tx.$queryRaw.mockResolvedValueOnce(row)
    await expect(service.updateMember('org-1', actor(), 'member', { active: false, expectedUpdatedAt: stamp.toISOString() })).rejects.toMatchObject({ status: 401 })
    expect(user.update).not.toHaveBeenCalled()
    expect(auditEvent.create).not.toHaveBeenCalled()
  })
  it('rejects an expired token and a session of another company', async () => {
    const input = { active: false, expectedUpdatedAt: stamp.toISOString() }
    await expect(service.updateMember('org-1', { ...actor(), exp: Math.floor(Date.now() / 1000) - 1 }, 'member', input)).rejects.toMatchObject({ status: 401 })
    // Todo token da API tem prazo e pessoa: sem um deles, não é um token antigo, é inválido.
    await expect(service.updateMember('org-1', { ...actor(), exp: null }, 'member', input)).rejects.toMatchObject({ status: 401 })
    await expect(service.updateMember('org-1', { ...actor(), personId: null }, 'member', input)).rejects.toMatchObject({ status: 403 })
    await expect(service.updateMember('org-1', { ...actor(), orgId: 'org-2' }, 'member', input)).rejects.toMatchObject({ status: 403 })
    expect(user.update).not.toHaveBeenCalled()
  })
  it('accepts a token issued before sessions per device, by version and expiry', async () => {
    await service.updateMember('org-1', { ...actor(), sid: null, exp: Math.floor(Date.now() / 1000) + 60 }, 'member', { role: 'VIEWER', expectedUpdatedAt: stamp.toISOString() })
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2)
    expect(user.update).toHaveBeenCalledTimes(1)
  })
  it('rejects other-tenant members and invitation-only accounts', async () => {
    user.findFirst.mockReset().mockResolvedValueOnce({ id: 'actor' }).mockResolvedValue(null)
    await expect(service.updateMember('org-1', actor(), 'foreign', { active: false, expectedUpdatedAt: stamp.toISOString() })).rejects.toBeInstanceOf(NotFoundException)
    expect(user.update).not.toHaveBeenCalled()
  })
  it('rejects stale administrative forms', async () => {
    await expect(service.updateMember('org-1', actor(), 'member', { role: 'VIEWER', expectedUpdatedAt: '2020-01-01T00:00:00Z' })).rejects.toBeInstanceOf(ConflictException)
    expect(user.update).not.toHaveBeenCalled()
  })
  it.each([{ role: 'VIEWER' as const }, { active: false }])('prevents changes to the administrator own access (%j)', async change => {
    await expect(service.updateMember('org-1', actor('member'), 'member', { ...change, expectedUpdatedAt: stamp.toISOString() })).rejects.toBeInstanceOf(BadRequestException)
    expect(user.update).not.toHaveBeenCalled()
  })
  it('protects the last usable administrator', async () => {
    user.findFirst.mockReset().mockResolvedValueOnce({ id: 'actor' }).mockResolvedValue({ ...member, role: 'ADMIN' })
    user.count.mockResolvedValue(0)
    await expect(service.updateMember('org-1', actor(), 'member', { active: false, expectedUpdatedAt: stamp.toISOString() })).rejects.toThrow('pelo menos um administrador ativo')
    expect(user.update).not.toHaveBeenCalled()
  })
  it('does not reactivate an offboarded operational person through access administration', async () => {
    user.findFirst.mockReset().mockResolvedValueOnce({ id: 'actor' }).mockResolvedValue({ ...member, active: false, person: { id: 'person', active: false } })
    await expect(service.updateMember('org-1', actor(), 'member', { active: true, expectedUpdatedAt: stamp.toISOString() })).rejects.toThrow('pessoa vinculada está inativa')
  })
  it.each([[1, true], [2, false]])('applies the plan limit to reactivation (%s seats taken, allowed: %s)', async (seats, allowed) => {
    user.findFirst.mockReset().mockResolvedValueOnce({ id: 'actor' }).mockResolvedValueOnce({ ...member, active: false }).mockResolvedValue({ emailVerifiedAt: new Date() })
    user.count.mockResolvedValue(seats)
    const call = service.updateMember('org-1', actor(), 'member', { active: true, expectedUpdatedAt: stamp.toISOString() })
    if (allowed) await expect(call).resolves.toBeTruthy()
    else await expect(call).rejects.toMatchObject({ response: expect.objectContaining({ code: 'USER_LIMIT_REACHED' }) })
    expect(user.update).toHaveBeenCalledTimes(allowed ? 1 : 0)
  })
  // STAFF -> VIEWER e STAFF -> CONTRACTOR também dão rotas novas.
  it.each([{ role: 'ADMIN' as const }, { role: 'VIEWER' as const }, { role: 'CONTRACTOR' as const }, { active: true }])('does not let an unverified administrator widen access (%j)', async change => {
    user.findFirst.mockReset().mockResolvedValueOnce({ id: 'actor' })
      .mockResolvedValueOnce({ ...member, active: !('active' in change) }).mockResolvedValue({ emailVerifiedAt: null })
    await expect(service.updateMember('org-1', actor(), 'member', { ...change, expectedUpdatedAt: stamp.toISOString() } as any))
      .rejects.toMatchObject({ response: expect.objectContaining({ code: 'EMAIL_VERIFICATION_REQUIRED' }) })
    expect(user.update).not.toHaveBeenCalled()
  })
  it('makes a repeated no-change request a no-op without duplicate audit', async () => {
    await service.updateMember('org-1', actor(), 'member', { role: 'STAFF', expectedUpdatedAt: stamp.toISOString() })
    expect(user.update).not.toHaveBeenCalled()
    expect(auditEvent.create).not.toHaveBeenCalled()
  })
  it('rejects an empty update before opening a transaction', async () => {
    await expect(service.updateMember('org-1', actor(), 'member', { expectedUpdatedAt: stamp.toISOString() })).rejects.toBeInstanceOf(BadRequestException)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })
})
