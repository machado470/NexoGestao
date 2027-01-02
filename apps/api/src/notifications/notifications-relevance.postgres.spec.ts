import { PrismaClient } from '@prisma/client'
import { randomUUID as uuid } from 'crypto'
import { NotificationsService } from './notifications.service'

/**
 * F2 · Lote 11 — relevância das notificações com PostgreSQL isolado: o aviso vai para quem recebeu o trabalho (nunca
 * para quem fez a própria ação, nem para pessoa sem acesso), repetir não duplica, a categoria "Atendimentos" recebe os
 * avisos de atribuição, notificações financeiras somem para quem não lê o Financeiro e nada cruza empresas.
 */
const url = 'postgresql://nexo@127.0.0.1:55439/postgres'
;(process.env.NOTIFICATIONS_RELEVANCE_TEST_DATABASE_URL === url ? describe : describe.skip)('Notification relevance with isolated PostgreSQL (F2 · Lote 11)', () => {
  jest.setTimeout(60000)
  const db = new PrismaClient({ datasources: { db: { url } } })
  const service = new NotificationsService(db as any, {} as any, { publish: async () => ({ status: 'published', subscriberCount: 0 }) } as any)
  const org = uuid(), foreign = uuid()
  const users: Record<string, { userId: string; personId: string }> = {}

  async function member(orgId: string, key: string, role: 'ADMIN' | 'STAFF' | 'VIEWER', active = true) {
    const user = await db.user.create({ data: { orgId, email: `${key}-${uuid()}@exemplo.invalid`, role, active } })
    const person = await db.person.create({ data: { orgId, name: key, role, userId: user.id } })
    users[key] = { userId: user.id, personId: person.id }
  }

  const base = (eventKey: string, type = 'SERVICE_ORDER_ASSIGNED') => ({
    orgId: org, eventKey, type, title: 'O.S. atribuída a você', message: '"Instalação" para Cliente.', source: 'service-orders',
    entityType: 'SERVICE_ORDER', entityId: uuid(), routeHint: `/service-orders?id=${uuid()}`, occurredAt: new Date(),
  })

  beforeAll(async () => {
    await db.organization.createMany({ data: [org, foreign].map(id => ({ id, name: 'Notificações', slug: id, currency: 'BRL', timezone: 'America/Sao_Paulo' })) })
    await member(org, 'admin', 'ADMIN')
    await member(org, 'tecnico', 'STAFF')
    await member(org, 'leitura', 'VIEWER')
    await member(org, 'inativo', 'STAFF', false)
    await member(foreign, 'outra', 'ADMIN')
  })

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } }
    await db.notificationRecipient.deleteMany({ where: { notification: where } })
    await db.notification.deleteMany({ where })
    await db.person.deleteMany({ where })
    await db.user.deleteMany({ where })
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } })
    await db.$disconnect()
  })

  it('notifies only the person who received the work, once, never the actor or someone without access', async () => {
    const key = `service-order.assigned:${uuid()}`
    const input = { ...base(key), personId: users.tecnico.personId, actorUserId: users.admin.userId }
    await expect(service.notifyPerson(input)).resolves.toBe('SENT')
    await expect(service.notifyPerson(input)).resolves.toBe('SENT') // repetição: mesma notificação
    const rows = await db.notification.findMany({ where: { orgId: org, eventKey: key }, include: { recipients: true } })
    expect(rows).toHaveLength(1)
    expect(rows[0].recipients.map(r => r.userId)).toEqual([users.tecnico.userId])
    // Quem atribuiu para si mesmo não recebe aviso; pessoa com usuário inativo ou sem pessoa também não.
    await expect(service.notifyPerson({ ...base(`self:${uuid()}`), personId: users.tecnico.personId, actorUserId: users.tecnico.userId })).resolves.toBe('SKIPPED')
    await expect(service.notifyPerson({ ...base(`inactive:${uuid()}`), personId: users.inativo.personId, actorUserId: users.admin.userId })).resolves.toBe('SKIPPED')
    await expect(service.notifyPerson({ ...base(`none:${uuid()}`), personId: null, actorUserId: users.admin.userId })).resolves.toBe('SKIPPED')
    // Pessoa de outra empresa nunca recebe aviso desta.
    await expect(service.notifyPerson({ ...base(`foreign:${uuid()}`), personId: users.outra.personId, actorUserId: users.admin.userId })).resolves.toBe('SKIPPED')

    const appointments = await service.getNotifications(org, users.tecnico.userId, { category: 'appointments', role: 'STAFF' })
    expect(appointments.items.map(n => n.type)).toContain('SERVICE_ORDER_ASSIGNED')
    expect(appointments.unreadCount).toBeGreaterThanOrEqual(1)
  })

  it('hides financial notifications from roles that do not read finance, without deleting them', async () => {
    await service.createNotificationNow({ ...base(`financial:${uuid()}`, 'FINANCIAL_REPORT'), title: 'Relatório financeiro', source: 'FINANCE', severity: 'INFO', routeHint: '/financial-ledger', audience: { kind: 'user', userId: users.leitura.userId } })
    const asViewer = await service.getNotifications(org, users.leitura.userId, { role: 'VIEWER' })
    expect(asViewer.items.map(n => n.type)).not.toContain('FINANCIAL_REPORT')
    expect(asViewer.unreadCount).toBe(0)
    expect(await service.getUnreadCount(org, users.leitura.userId, 'VIEWER')).toBe(0)
    expect((await service.getNotifications(org, users.leitura.userId, { category: 'finance', role: 'VIEWER' })).items).toEqual([])
    // Se o papel voltar a ler o Financeiro, a notificação volta (nada foi apagado).
    expect((await service.getNotifications(org, users.leitura.userId, { role: 'MANAGER' })).items.map(n => n.type)).toContain('FINANCIAL_REPORT')
    // "Marcar todas" não marca o que o papel atual não vê.
    await service.markAllAsRead(org, users.leitura.userId, 'VIEWER')
    expect(await service.getUnreadCount(org, users.leitura.userId, 'MANAGER')).toBe(1)
  })

  it('keeps every read and write inside the organization', async () => {
    const mine = await service.getNotifications(org, users.tecnico.userId, { role: 'STAFF' })
    const target = mine.items[0]
    await expect(service.markAsRead(foreign, users.outra.userId, target.id)).rejects.toMatchObject({ status: 404 })
    expect((await service.getNotifications(foreign, users.outra.userId, { role: 'ADMIN' })).items).toEqual([])
    await expect(service.markAllAsRead(org, users.tecnico.userId, 'STAFF')).resolves.toMatchObject({ success: true })
    expect(await service.getUnreadCount(org, users.tecnico.userId, 'STAFF')).toBe(0)
  })

  it.each([['poucos avisos', 60, 2026], ['muitos avisos', 1_060, 2026], ['avisos antigos, atrás dos de outras pessoas', 90, 2020]])('pages through the same list, in one fixed order, with %s', async (_label, amount, year) => {
    const key = `lista-${amount}`
    await member(org, key, 'ADMIN')
    const userId = users[key].userId, types = ['SERVICE_ORDER_ASSIGNED', 'PAYMENT_RECEIVED', 'RISK_LEVEL_CHANGED']
    // Sete avisos por instante, avisos de outra pessoa no meio e avisos de outra empresa para a mesma pessoa.
    const notification = (orgId: string, n: number) => {
      const at = new Date(Date.UTC(n < 100_000 ? year : 2026, 0, 1) + Math.floor(n / 7) * 1000)
      return { id: uuid(), orgId, eventKey: `${key}:${n}`, payloadHash: 'x', type: types[n % 3], title: 't', message: 'm', severity: 'INFO', source: 's', occurredAt: at, createdAt: at }
    }
    const mine = Array.from({ length: amount }, (_, n) => notification(org, n)), others = Array.from({ length: 1_200 }, (_, n) => notification(org, 100_000 + n)), elsewhere = Array.from({ length: 5 }, (_, n) => notification(foreign, n))
    await db.notification.createMany({ data: [...mine, ...others, ...elsewhere] })
    const readAt = new Date()
    await db.notificationRecipient.createMany({ data: [
      ...[...mine, ...elsewhere].map((item, n) => ({ notificationId: item.id, userId, readAt: n % 4 ? readAt : null, createdAt: item.createdAt })),
      ...[...mine, ...others].map(item => ({ notificationId: item.id, userId: users.admin.userId, createdAt: item.createdAt })),
    ] })
    const expected = (keep: (type: string) => boolean) => mine.map((item, n) => ({ ...item, read: n % 4 > 0 })).filter(item => keep(item.type))
      .sort((a, b) => +b.createdAt - +a.createdAt || (a.id < b.id ? 1 : -1)).map(({ id, read }) => ({ id, read }))
    const walk = async (params: { role?: string; category?: string }, limit: number) => {
      const first = await service.getNotifications(org, userId, { ...params, limit }), seen = [...first.items]
      for (let page = 2; page <= first.pages; page++) seen.push(...(await service.getNotifications(org, userId, { ...params, limit, page })).items)
      expect((await service.getNotifications(org, userId, { ...params, limit, page: first.pages + 1 })).items).toEqual([])
      expect(first.total).toBe(seen.length)
      return { list: seen.map(({ id, read }) => ({ id, read })), unread: first.unreadCount }
    }
    const everything = await walk({ role: 'ADMIN' }, 50), withoutFinance = await walk({ role: 'STAFF' }, 50), risk = await walk({ role: 'ADMIN', category: 'risk' }, 20)
    expect(everything.list).toEqual(expected(() => true))
    expect(everything.unread).toBe(everything.list.filter(item => !item.read).length)
    expect(withoutFinance.list).toEqual(expected(type => type !== 'PAYMENT_RECEIVED'))
    expect(withoutFinance.unread).toBe(withoutFinance.list.filter(item => !item.read).length)
    expect(risk.list).toEqual(expected(type => type === 'RISK_LEVEL_CHANGED'))
    await service.markAsRead(org, userId, everything.list.find(item => !item.read)!.id)
    expect((await service.getNotifications(org, userId, { role: 'ADMIN' })).unreadCount).toBe(everything.unread - 1)
  })
})
