import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import * as bcrypt from 'bcrypt'
import { AuthService } from './auth.service'
import { CommercialPolicyService } from '../common/commercial/commercial-policy.service'

/**
 * F2 · Lote 12 — segurança da conta e leituras administrativas com PostgreSQL isolado: encerrar todas as sessões,
 * trocar a senha (confere a atual, encerra as sessões, não grava a senha na auditoria) e a assinatura FREE criada
 * uma vez só quando várias pessoas abrem o sistema ao mesmo tempo.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.ACCOUNT_SECURITY_TEST_DATABASE_URL === url ? describe : describe.skip)('Account security with isolated PostgreSQL (F2 · Lote 12)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const auth = new AuthService(db as any, {} as any, { track: async () => {} } as any, { get: () => undefined } as any)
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
    await db.subscription.deleteMany({ where })
    await db.user.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, other] } } })
    await db.$disconnect()
  })

  it('revokes every session of the account and records it, never across organizations', async () => {
    const before = (await db.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion
    await expect(auth.revokeAllSessions({ userId: user.id, orgId: org })).resolves.toEqual({ revoked: true })
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion).toBe(before + 1)
    expect(await db.auditEvent.count({ where: { orgId: org, action: 'SESSIONS_REVOKED', entityId: user.id } })).toBe(1)
    // Token adulterado com outra empresa não alcança a conta.
    await expect(auth.revokeAllSessions({ userId: user.id, orgId: other })).rejects.toMatchObject({ status: 401 })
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
})
