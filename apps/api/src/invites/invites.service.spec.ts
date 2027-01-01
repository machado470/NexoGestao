import { actorSession } from '../auth/actor-session';
import { InvitesService } from './invites.service';
import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';

jest.mock('bcrypt', () => ({ hash: jest.fn().mockResolvedValue('hashed-token') }));

const admin = actorSession({ sub: 'admin-1', orgId: 'org-1', personId: 'admin-person', sessionVersion: 0, exp: 4_102_444_800 });

describe('InvitesService delivery and tenant isolation', () => {
  const prisma: any = {
    user: { findFirst: jest.fn(), create: jest.fn(), deleteMany: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    auditEvent: { create: jest.fn(), findFirst: jest.fn() },
    subscription: { findUnique: jest.fn() },
    $queryRaw: jest.fn(), $executeRaw: jest.fn(), $transaction: jest.fn(),
  };
  const email = { sendInvite: jest.fn() };
  const config = { get: jest.fn() };
  const service = new InvitesService(prisma as any, email as any, config as any, {} as any);
  const created = { id: 'invite-1', email: 'new@example.com', role: 'STAFF', inviteToken: 'hashed-token', password: 'secret', inviteExpiresAt: new Date() };
  const invite = (address = 'new@example.com') => service.createInvite('org-1', address, 'Admin', 'STAFF', admin);
  /** Consultas diretas: convite revogado com este e-mail (nenhum), travas de empresa e conta, e-mail em uso. */
  const rawResults = (inUse: unknown[]) => prisma.$queryRaw.mockReset().mockImplementation(async (query: any) => {
    const sql = (query.strings ?? query).join('?');
    if (/"inviteExpiresAt" IS NOT NULL/.test(sql)) return [];
    return /WHERE email =/.test(sql) ? inUse : [{ id: 'locked' }];
  });
  beforeEach(() => {
    jest.resetAllMocks();
    require('bcrypt').hash.mockResolvedValue('hashed-token');
    config.get.mockReturnValue('https://nexo.example');
    prisma.$transaction.mockImplementation((work: any) => work(prisma));
    prisma.user.findFirst.mockResolvedValue({ id: 'admin-1', emailVerifiedAt: new Date() });
    prisma.user.count.mockResolvedValue(1);
    prisma.subscription.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(created);
    email.sendInvite.mockResolvedValue(true);
  });

  it('never overwrites an existing account of any organization', async () => {
    rawResults([{ id: 'existing' }]);
    await expect(invite()).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(email.sendInvite).not.toHaveBeenCalled();
  });

  it('normalizes email, sends the correct activation route, records the author and returns only public fields', async () => {
    rawResults([]);
    const result = await invite(' NEW@example.com ');
    expect(prisma.user.create).toHaveBeenCalledWith({ data: expect.objectContaining({ orgId: 'org-1', active: false, email: 'new@example.com', role: 'STAFF' }) });
    expect(prisma.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'INVITE_CREATED', actorUserId: 'admin-1', entityId: 'invite-1' }) });
    expect(JSON.stringify(prisma.auditEvent.create.mock.calls)).not.toContain('hashed-token');
    expect(email.sendInvite).toHaveBeenCalledWith('new@example.com', expect.stringContaining('/auth/accept-invite?token='), 'Admin');
    expect(result).toEqual({ id: created.id, email: created.email, role: created.role, inviteExpiresAt: created.inviteExpiresAt });
  });

  it('refuses above the plan limit and from an unverified account, before sending anything', async () => {
    rawResults([]);
    prisma.user.count.mockResolvedValue(2);
    await expect(invite()).rejects.toMatchObject({ response: expect.objectContaining({ code: 'USER_LIMIT_REACHED' }) });
    prisma.user.findFirst.mockResolvedValue({ id: 'admin-1', emailVerifiedAt: null });
    await expect(invite()).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(email.sendInvite).not.toHaveBeenCalled();
  });

  it('explains a simultaneous invitation from another organization', async () => {
    rawResults([]);
    prisma.user.create.mockRejectedValue({ code: 'P2002' });
    await expect(invite()).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([false, 'throw'])('reports failed delivery (%s) and removes only its own unused invitation', async outcome => {
    rawResults([]);
    if (outcome === 'throw') email.sendInvite.mockRejectedValue(new Error('provider unavailable'));
    else email.sendInvite.mockResolvedValue(false);
    await expect(invite()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.user.deleteMany).toHaveBeenCalledWith({ where: { id: 'invite-1', orgId: 'org-1', active: false, inviteToken: 'hashed-token' } });
    expect(prisma.auditEvent.create).toHaveBeenLastCalledWith({ data: expect.objectContaining({ action: 'INVITE_DELIVERY_FAILED' }) });
  });

  it('validates the frontend configuration before persisting any invitation', async () => {
    config.get.mockReturnValue(undefined);
    await expect(invite()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('lists members and pending invitations scoped to the authenticated organization', async () => {
    prisma.user.findMany.mockResolvedValue([]);
    await expect(service.getOrganizationMembers('org-1')).resolves.toEqual({ users: [], pendingInvites: [], invitations: [] });
    for (const [query] of prisma.user.findMany.mock.calls) expect(query.where.orgId).toBe('org-1');
  });
});
