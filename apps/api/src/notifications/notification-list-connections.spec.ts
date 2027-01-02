import { NotificationsService } from './notifications.service'

describe('lista de notificações e o conjunto de conexões', () => {
  it('usa uma conexão por vez e devolve o mesmo resultado', async () => {
    let running = 0, peak = 0
    const query = <T,>(value: T) => async () => { peak = Math.max(peak, ++running); await new Promise(done => setTimeout(done, 5)); running--; return value }
    const counts = [7, 3], count = jest.fn(() => query(counts.shift())())
    const findMany = jest.fn(query([{ notification: { id: 'n1' }, readAt: null }]))
    const service = Object.assign(Object.create(NotificationsService.prototype), { prisma: { notification: { findFirst: query(null), findMany: query([]) }, notificationRecipient: { findMany, count } } }) as NotificationsService
    await expect(service.getNotifications('org-a', 'ana', { page: 1, limit: 6 })).resolves.toEqual({ items: [{ id: 'n1', read: false, readAt: null }], total: 7, page: 1, pages: 2, unreadCount: 3 })
    expect(peak).toBe(1)
  })
})
