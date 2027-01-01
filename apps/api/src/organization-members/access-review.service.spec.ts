import { actorSession } from '../auth/actor-session'
import { AccessReviewService } from './access-review.service'

describe('AccessReviewService (CFG-01)', () => {
  const me = actorSession({ sub: 'me', orgId: 'org', personId: 'my-person', sessionVersion: 0, exp: 4_102_444_800 })
  const verifiedAt = new Date('2026-12-20T12:00:00Z'), before = new Date('2026-12-01T12:00:00Z')
  const person = { id: 'u2', email: 'ana@cfg.test', role: 'STAFF', active: true, createdAt: before, updatedAt: before, person: { name: 'Ana' } }
  const hook = { id: 'w1', url: 'https://usuario:ficticia@example.com/caminho?token=marcador', events: ['X'], createdAt: before, updatedAt: before }
  function fixture() {
    const state: any = { audits: [{ action: 'IDENTITY_VERIFIED', entityId: 'me', metadata: { method: 'GOOGLE' }, createdAt: verifiedAt }], users: [{ ...person }], hooks: [{ ...hook }], admin: true }
    const matches = (where: any, event: any) => {
      const actions = where.OR ? where.OR.map((item: any) => item.action) : where.action.in ?? [where.action]
      return actions.includes(event.action) && (!where.entityId || (where.entityId.in ?? [where.entityId]).includes(event.entityId))
    }
    const db: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
      user: { findFirst: jest.fn(async ({ where }) => (where.role && !state.admin ? null : { id: 'me', emailVerifiedAt: verifiedAt })), findMany: jest.fn(async () => state.users) },
      webhookEndpoint: { findMany: jest.fn(async () => state.hooks) },
      auditEvent: {
        findFirst: jest.fn(async ({ where }) => state.audits.find((event: any) => matches(where, event)) ?? null),
        findMany: jest.fn(async ({ where }) => state.audits.filter((event: any) => matches(where, event))),
        create: jest.fn(async ({ data }) => { state.audits.push({ ...data, createdAt: new Date() }) }),
      },
    }
    db.$transaction = (work: any) => work(db)
    return { state, db, service: new AccessReviewService(db) }
  }

  it('shows only the origin of a webhook and the last recorded change', async () => {
    const { service, state } = fixture()
    state.audits.push({ action: 'WEBHOOK_UPDATED', entityId: 'w1', actorUserId: 'outra', createdAt: new Date('2026-12-10T12:00:00Z') })
    const review = await service.get('org', 'me')
    expect(review).toMatchObject({ required: true, verifiedBy: 'GOOGLE', webhooks: [{ id: 'w1', origin: 'https://example.com', lastChange: { byUserId: 'outra', beforeVerification: true } }], accesses: [{ id: 'u2', lastChange: null }] })
    expect(JSON.stringify(review)).not.toMatch(/ficticia|marcador|caminho/)
  })

  it.each([
    ['the destination of a webhook', (state: any) => { state.hooks[0].url = 'https://outro.example/x'; state.hooks[0].updatedAt = new Date() }],
    ['a role', (state: any) => { state.users[0].role = 'ADMIN' }],
    ['the list itself', (state: any) => { state.users.push({ ...person, id: 'u3' }) }],
  ])('refuses to acknowledge what was not shown when %s changed', async (_label, change) => {
    const { service, state, db } = fixture()
    const seen = await service.get('org', 'me')
    change(state)
    await expect(service.complete('org', me, seen.snapshot!)).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'ACCESS_REVIEW_OUTDATED' }) })
    expect(db.auditEvent.create).not.toHaveBeenCalled()
    await expect(service.complete('org', me, (await service.get('org', 'me')).snapshot!)).resolves.toEqual({ reviewed: true })
  })

  it('a conclusion only counts for the verification it was made for', async () => {
    const { service, state } = fixture()
    await service.complete('org', me, (await service.get('org', 'me')).snapshot!)
    expect((await service.get('org', 'me')).required).toBe(false)
    state.audits.find((event: any) => event.action === 'ACCESS_REVIEW_COMPLETED').metadata.verifiedAt = before.toISOString()
    expect((await service.get('org', 'me')).required).toBe(true)
  })

  it('does not ask people who joined by invitation, and warns accounts confirmed before the record existed', async () => {
    const { service, state } = fixture()
    state.audits = [{ action: 'INVITE_ACCEPTED', entityId: 'me', createdAt: before }]
    expect(await service.get('org', 'me')).toMatchObject({ required: false, verifiedBy: 'INVITE', accesses: [], webhooks: [] })
    Object.assign(state, { audits: [], users: [], hooks: [] })
    expect(await service.get('org', 'me')).toMatchObject({ required: true, verifiedBy: 'UNKNOWN' })
  })

  it('refuses someone who is no longer an administrator', async () => {
    const { service, state } = fixture()
    const { snapshot } = await service.get('org', 'me')
    state.admin = false
    await expect(service.complete('org', me, snapshot!)).rejects.toMatchObject({ status: 403 })
  })
})
