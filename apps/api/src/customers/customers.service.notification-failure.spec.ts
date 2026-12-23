import { Logger } from '@nestjs/common'
import { CustomersService } from './customers.service'

describe('CustomersService creation without self-notification (F2 · Lote 11)', () => {
  it('persists the customer once and does not notify the person who created it', async () => {
    const created = { id: 'customer-1', orgId: 'org-1', name: 'Cliente', phone: '5511999999999', email: null, active: true, createdAt: new Date() }
    const prisma: any = { customer: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue(created) } }
    const notifications = { createNotification: jest.fn(), notifyPerson: jest.fn() }
    const logger = jest.spyOn(Logger.prototype, 'error').mockImplementation()
    const service = new CustomersService(
      prisma, { log: jest.fn() } as any, { log: jest.fn() } as any, notifications as any,
      { completeOnboardingStep: jest.fn() } as any, { track: jest.fn() } as any,
      { begin: jest.fn().mockResolvedValue({ mode: 'execute', recordId: 'idem-1' }), complete: jest.fn(), fail: jest.fn() } as any,
    )

    await expect(service.create({ orgId: 'org-1', createdBy: 'user-1', personId: null, name: 'Cliente', phone: '+55 11 99999-9999' })).resolves.toBe(created)
    expect(prisma.customer.create).toHaveBeenCalledTimes(1)
    expect(notifications.createNotification).not.toHaveBeenCalled()
    expect(notifications.notifyPerson).not.toHaveBeenCalled()
    expect(logger).not.toHaveBeenCalledWith(expect.objectContaining({ event: 'notification_producer_failed' }))
    logger.mockRestore()
  })
})
