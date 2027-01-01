import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import * as bcrypt from 'bcrypt'
import { actorSession } from './actor-session'
import { AuthService } from './auth.service'
import { CommercialPolicyService } from '../common/commercial/commercial-policy.service'
import { JwtService } from '@nestjs/jwt'
import { validatePersistedSession } from './persisted-session'
import { MeController } from '../me/me.controller'
import { RetentionReportService } from '../organization-settings/retention-report.service'
import { describeDevice } from './session-device'

/**
 * F2 · Lote 12 — segurança da conta e leituras administrativas com PostgreSQL isolado: encerrar todas as sessões,
 * trocar a senha (confere a atual, encerra as sessões, não grava a senha na auditoria) e a assinatura FREE criada
 * uma vez só quando várias pessoas abrem o sistema ao mesmo tempo.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.ACCOUNT_SECURITY_TEST_DATABASE_URL === url ? describe : describe.skip)('Account security with isolated PostgreSQL (F2 · Lote 12)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const jwt = new JwtService({ secret: 'segredo-de-teste-com-mais-de-32-caracteres', signOptions: { expiresIn: '1h' } })
  const auth = new AuthService(db as any, {} as any, { track: async () => {} } as any, { get: () => undefined } as any)
  const sessionAuth = new AuthService(db as any, jwt, { track: async () => {} } as any, { get: () => undefined } as any, { get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36' } as any)
  const org = uuid(), other = uuid()
  let user: { id: string }, google: { id: string }

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, other].map(id => ({ id, name: 'Segurança', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    user = await db.user.create({ data: { orgId: org, email: `conta-${uuid()}@exemplo.invalid`, role: 'STAFF', active: true, password: await bcrypt.hash('senha-antiga-1', 4) } })
    google = await db.user.create({ data: { orgId: org, email: `google-${uuid()}@exemplo.invalid`, role: 'STAFF', active: true } })
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, other] } }
    await db.auditEvent.deleteMany({ where })
    await db.userSession.deleteMany({ where })
    await db.person.deleteMany({ where })
    await db.subscription.deleteMany({ where })
    await db.user.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, other] } } })
    await db.$disconnect()
  })

  it('revokes every session of the account and records it, never across organizations', async () => {
    const before = (await db.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion
    const actor = actorSession({ sub: user.id, orgId: org, sessionVersion: before, exp: 4_102_444_800 })
    await expect(auth.revokeAllSessions({ ...actor, orgId: other })).rejects.toMatchObject({ status: 401 })
    await expect(auth.revokeAllSessions(actor)).resolves.toEqual({ revoked: true })
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion).toBe(before + 1)
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'SESSIONS_REVOKED', entityId: user.id } })).toBe(1)
    // A sessão que pediu também acabou: repetir com ela não encerra de novo.
    await expect(auth.revokeAllSessions(actor)).rejects.toMatchObject({ status: 401 })
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion).toBe(before + 1)
  })

  it('changes the password only with the current one, ends every session and keeps the hash out of the audit', async () => {
    await expect(auth.changePassword({ userId: user.id, orgId: org, currentPassword: 'errada', newPassword: 'senha-nova-123' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'CURRENT_PASSWORD_INVALID' }) })
    await expect(auth.changePassword({ userId: user.id, orgId: org, currentPassword: 'senha-antiga-1', newPassword: 'senha-antiga-1' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PASSWORD_UNCHANGED' }) })
    await expect(auth.changePassword({ userId: google.id, orgId: org, currentPassword: 'x', newPassword: 'senha-nova-123' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PASSWORD_NOT_SET' }) })
    const before = await db.user.findUniqueOrThrow({ where: { id: user.id } })
    await expect(auth.changePassword({ userId: user.id, orgId: org, currentPassword: 'senha-antiga-1', newPassword: 'senha-nova-123' })).resolves.toMatchObject({ changed: true })
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(await bcrypt.compare('senha-nova-123', after.password!)).toBe(true)
    expect(after.sessionVersion).toBe(before.sessionVersion + 1)
    const audits = await db.auditEvent.findMany({ where: { orgId: org, entityId: user.id } })
    expect(audits.map(a => a.action)).toContain('PASSWORD_CHANGED')
    expect(JSON.stringify(audits)).not.toContain(after.password!)
    expect(JSON.stringify(audits)).not.toContain('senha-nova-123')
  })

  it('creates the FREE subscription once when several people open the system at the same time', async () => {
    await db.plan.upsert({ where: { name: 'FREE' as any }, update: {}, create: { name: 'FREE' as any, displayName: 'Free', priceCents: 0 } })
    const commercial = new CommercialPolicyService(db as any, { increment: () => {}, recordCriticalEvent: () => {} } as any)
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => commercial.getContext(other)))
    expect(results.filter(r => r.status === 'rejected')).toEqual([])
    expect(await db.subscription.count({ where: { orgId: other } })).toBe(1)
  })

  describe('F2 · Lote 12.1 — sessões por aparelho', () => {
    let member: any, foreignMember: any
    const login = async (u: any) => {
      const { token } = await sessionAuth.createSessionPayload(u)
      return jwt.decode(token) as any
    }
    beforeAll(async () => {
      const u = await db.user.create({ data: { orgId: org, email: `sessoes-${uuid()}@exemplo.invalid`, role: 'STAFF', active: true, password: await bcrypt.hash('senha-sessoes-1', 4) } })
      const p = await db.person.create({ data: { orgId: org, name: 'Pessoa sessões', role: 'STAFF', userId: u.id } })
      member = { ...u, person: { id: p.id } }
      const f = await db.user.create({ data: { orgId: other, email: `outra-${uuid()}@exemplo.invalid`, role: 'ADMIN', active: true } })
      const fp = await db.person.create({ data: { orgId: other, name: 'Outra empresa', role: 'ADMIN', userId: f.id } })
      foreignMember = { ...f, person: { id: fp.id } }
    })

    it('creates one session per sign-in, validates it in a single query and lists it with the device', async () => {
      const a = await login(member), b = await login(member)
      expect(a.sid).toBeTruthy()
      expect(a.sid).not.toBe(b.sid)
      const validated: any = await validatePersistedSession(db as any, a)
      expect(validated).toMatchObject({ sid: a.sid, activeVerified: true, personId: member.person.id })
      const listed = await sessionAuth.listSessions({ userId: member.id, orgId: org, currentSid: a.sid })
      expect(listed.sessions.map((x: any) => x.id).sort()).toEqual([a.sid, b.sid].sort())
      expect(listed.sessions.find((x: any) => x.id === a.sid)).toMatchObject({ current: true, deviceLabel: 'Chrome no Windows' })
      expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0 Mobile Safari/604.1')).toBe('Safari no iPhone')
    })

    it('ends one session (or this one on logout) without touching the others, and never across accounts', async () => {
      const a = await login(member), b = await login(member)
      const foreign = await login(foreignMember)
      await expect(sessionAuth.revokeSession({ ...actorSession(foreign), sessionId: a.sid })).rejects.toMatchObject({ status: 404 })
      const both = await Promise.allSettled([
        sessionAuth.revokeSession({ ...actorSession(b), sessionId: a.sid }),
        sessionAuth.revokeSession({ ...actorSession(b), sessionId: a.sid }),
      ])
      expect(both.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      await expect(validatePersistedSession(db as any, a)).rejects.toMatchObject({ status: 401 })
      await expect(validatePersistedSession(db as any, b)).resolves.toMatchObject({ sid: b.sid })
      await expect(sessionAuth.logout({ userId: member.id, orgId: org, sid: b.sid })).resolves.toEqual({ revoked: true })
      await expect(validatePersistedSession(db as any, b)).rejects.toMatchObject({ status: 401 })
      // Token antigo, sem sessão: continua válido até expirar (compatibilidade); sair não tem o que encerrar no servidor.
      const legacy = { sub: member.id, orgId: org, role: 'STAFF', personId: member.person.id, sessionVersion: member.sessionVersion }
      await expect(validatePersistedSession(db as any, legacy)).resolves.toMatchObject({ sub: member.id })
      await expect(sessionAuth.logout({ userId: member.id, orgId: org, sid: null })).resolves.toMatchObject({ revoked: false })
    })

    it('rejects expired sessions and ends every session after a password change', async () => {
      const a = await login(member), b = await login(member)
      await db.userSession.update({ where: { id: a.sid }, data: { expiresAt: new Date(Date.now() - 1000) } })
      await expect(validatePersistedSession(db as any, a)).rejects.toMatchObject({ status: 401 })
      await sessionAuth.changePassword({ userId: member.id, orgId: org, currentPassword: 'senha-sessoes-1', newPassword: 'senha-sessoes-2' })
      await expect(validatePersistedSession(db as any, b)).rejects.toMatchObject({ status: 401 })
      const fresh = await db.user.findUniqueOrThrow({ where: { id: member.id } })
      expect((await sessionAuth.listSessions({ userId: member.id, orgId: org })).sessions).toEqual([])
      expect(await db.userSession.count({ where: { userId: member.id, revokedAt: null, sessionVersion: fresh.sessionVersion } })).toBe(0)
    })

    it('answers /me from one query and the retention report counts per organization without writing', async () => {
      const me: any = await new MeController(db as any).me({ user: { sub: member.id, orgId: org, role: 'STAFF', personId: member.person.id }, query: {} })
      expect(me.data.user).toMatchObject({ id: member.id, personId: member.person.id, person: { name: 'Pessoa sessões' } })
      expect(me.data.organization).toMatchObject({ id: org, name: 'Segurança' })
      expect(JSON.stringify(me)).not.toContain('$2b$')
      const report = await new RetentionReportService(db as any).report(org)
      expect(report).toMatchObject({ readOnly: true, status: 'PROPOSTA' })
      expect(report.categories.find(c => c.key === 'sessions')!.total).toBeGreaterThan(0)
      expect(report.categories.find(c => c.key === 'finance')).toMatchObject({ action: 'MANTER', eligible: null })
      const foreign = await new RetentionReportService(db as any).report(other)
      // Só a sessão aberta nesta suíte pela pessoa da outra empresa; nenhuma das daqui.
      expect(foreign.categories.find(c => c.key === 'sessions')!.total).toBe(1)
    })
  })
})
