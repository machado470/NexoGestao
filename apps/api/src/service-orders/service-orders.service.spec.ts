import { Logger } from '@nestjs/common'
import { ServiceOrdersService, resolveServiceOrderOperationalDecision } from './service-orders.service'

describe('ServiceOrdersService operational decision contract', () => {
  const financialSummary = { hasCharge: false, chargeId: null, chargeStatus: null, chargeAmountCents: null, chargeDueDate: null, paidAt: null } as const

  it('owns overdue threshold, priority and next action on the API', () => {
    expect(resolveServiceOrderOperationalDecision({ status: 'OPEN', assignedToPersonId: 'person-1', dueDate: new Date('2026-08-27T00:00:00Z'), financialSummary, now: new Date('2026-08-30T12:00:00Z') })).toEqual(expect.objectContaining({
      isOverdue: true, overdueDays: 4, operationalStatus: 'RISCO', priority: 'P0', riskLabel: 'Atrasada',
      nextAction: { type: 'start', label: 'Iniciar agora', reason: 'Atrasada sem execução' },
    }))
  })

  it('uses the official financial summary for the charge decision', () => {
    expect(resolveServiceOrderOperationalDecision({ status: 'DONE', assignedToPersonId: 'person-1', financialSummary, now: new Date('2026-08-30T12:00:00Z') })).toEqual(expect.objectContaining({
      operationalStatus: 'RISCO', priority: 'P0', nextAction: { type: 'charge', label: 'Gerar cobrança', reason: 'Concluída sem cobrança' },
    }))
  })
})

describe('ServiceOrdersService notification failure isolation', () => {
  it('continues the operational flow after persisting the order once', async () => {
    const created = { id: 'so-1', orgId: 'org-1', customerId: 'customer-1', title: 'Instalação', status: 'OPEN', appointmentId: null, assignedToPersonId: 'person-2', createdAt: new Date(), customer: { id: 'customer-1', name: 'Cliente', phone: null }, assignedTo: null }
    const prisma: any = { customer: { findFirst: jest.fn().mockResolvedValue({ id: 'customer-1', name: 'Cliente' }) }, serviceOrder: { create: jest.fn().mockResolvedValue(created) } }
    const notifications = { createNotification: jest.fn(), notifyPerson: jest.fn().mockRejectedValue(new Error('sensitive failure details')) }
    const onboarding = { completeOnboardingStep: jest.fn() }
    const logger = jest.spyOn(Logger.prototype, 'error').mockImplementation()
    const service = new ServiceOrdersService(
      prisma, { log: jest.fn() } as any, { log: jest.fn() } as any, { syncAndLogStateChange: jest.fn() } as any,
      {} as any, {} as any, notifications as any, onboarding as any, { enqueueMessage: jest.fn() } as any,
      { track: jest.fn() } as any, { begin: jest.fn().mockResolvedValue({ mode: 'execute', recordId: 'idem-1' }), complete: jest.fn(), fail: jest.fn() } as any,
      { enqueue: jest.fn() } as any,
    {} as any,
    )
    await expect(service.create({ orgId: 'org-1', createdBy: 'user-1', personId: null, customerId: 'customer-1', title: 'Instalação' })).resolves.toBe(created)
    expect(prisma.serviceOrder.create).toHaveBeenCalledTimes(1)
    // F2 · Lote 11: o aviso vai para quem vai atender, não para quem criou.
    expect(notifications.createNotification).not.toHaveBeenCalled()
    expect(notifications.notifyPerson).toHaveBeenCalledWith(expect.objectContaining({ personId: 'person-2', actorUserId: 'user-1', type: 'SERVICE_ORDER_ASSIGNED', eventKey: 'service-order.assigned:so-1:person-2', routeHint: '/service-orders?id=so-1' }))
    expect(onboarding.completeOnboardingStep).toHaveBeenCalled()
    expect(logger).toHaveBeenCalledWith({ event: 'notification_producer_failed', producer: 'service-order.assigned', orgId: 'org-1', entityId: 'so-1', errorType: 'Error' })
    expect(JSON.stringify(logger.mock.calls)).not.toContain('sensitive failure details')
    logger.mockRestore()
  })
})

describe('ServiceOrdersService WhatsApp failure isolation (F2 · Lote 7.1)', () => {
  it('returns the persisted order when the customer notice cannot be queued (WhatsApp disabled)', async () => {
    const created = { id: 'so-2', orgId: 'org-1', customerId: 'customer-1', title: 'Instalação', status: 'OPEN', appointmentId: null, assignedToPersonId: null, createdAt: new Date(), customer: { id: 'customer-1', name: 'Cliente', phone: '11999990000' }, assignedTo: null }
    const prisma: any = { customer: { findFirst: jest.fn().mockResolvedValue({ id: 'customer-1', name: 'Cliente' }) }, serviceOrder: { create: jest.fn().mockResolvedValue(created) } }
    const disabled = Object.assign(new Error('WhatsApp desativado neste ambiente'), { name: 'ServiceUnavailableException', response: { code: 'WHATSAPP_DISABLED' } })
    const whatsApp = { enqueueMessage: jest.fn().mockRejectedValue(disabled) }
    const onboarding = { completeOnboardingStep: jest.fn() }
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    const service = new ServiceOrdersService(
      prisma, { log: jest.fn() } as any, { log: jest.fn() } as any, { syncAndLogStateChange: jest.fn() } as any,
      {} as any, {} as any, { createNotification: jest.fn() } as any, onboarding as any, whatsApp as any,
      { track: jest.fn() } as any, { begin: jest.fn().mockResolvedValue({ mode: 'execute', recordId: 'idem-2' }), complete: jest.fn(), fail: jest.fn() } as any,
      { enqueue: jest.fn() } as any,
      {} as any,
    )
    await expect(service.create({ orgId: 'org-1', createdBy: 'user-1', personId: null, customerId: 'customer-1', title: 'Instalação' })).resolves.toBe(created)
    expect(prisma.serviceOrder.create).toHaveBeenCalledTimes(1)
    expect(whatsApp.enqueueMessage).toHaveBeenCalledTimes(1)
    expect(onboarding.completeOnboardingStep).toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'service_order_whatsapp_enqueue_failed', producer: 'service_order_created', entityId: 'so-2', errorCode: 'WHATSAPP_DISABLED' }))
    warn.mockRestore()
  })
})

describe('ServiceOrdersService timeline hardening', () => {
  it('emite SERVICE_ORDER_COMPLETED ao concluir O.S.', async () => {
    const before = {
      id: 'so-1',
      orgId: 'org-1',
      customerId: 'c-1',
      status: 'IN_PROGRESS',
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      amountCents: 0,
      assignedToPersonId: null,
      title: 'OS crítica',
    }
    const updated = {
      ...before,
      status: 'DONE',
      customer: { id: 'c-1', name: 'Cliente', phone: null },
      assignedTo: null,
    }
    const prisma: any = {
      serviceOrder: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(before),
      },
      $transaction: jest.fn(async (cb: any) =>
        cb({
          serviceOrder: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findFirst: jest.fn().mockResolvedValue(updated),
          },
        }),
      ),
    }
    const timeline = {
      log: jest.fn().mockResolvedValue(undefined),
      logInTransaction: jest.fn().mockResolvedValue({ id: 'timeline-1' }),
    }
    const audit = { log: jest.fn().mockResolvedValue(undefined) }
    const operationalState = { syncAndLogStateChange: jest.fn().mockResolvedValue(undefined) }
    const finance = { ensureChargeForServiceOrderDone: jest.fn() }
    const automation = { executeTrigger: jest.fn().mockResolvedValue(undefined) }
    const notifications = {} as any
    const onboarding = {} as any
    const whatsApp = { enqueueMessage: jest.fn() }
    const analytics = { track: jest.fn().mockResolvedValue(undefined) }
    const idempotency = {
      begin: jest.fn().mockResolvedValue({ mode: 'execute', recordId: 'idem-1' }),
      complete: jest.fn().mockResolvedValue(undefined),
      fail: jest.fn().mockResolvedValue(undefined),
    }

    const service = new ServiceOrdersService(
      prisma,
      timeline as any,
      audit as any,
      operationalState as any,
      finance as any,
      automation as any,
      notifications,
      onboarding,
      whatsApp as any,
      analytics as any,
      idempotency as any,
      { enqueue: jest.fn().mockResolvedValue({ id: 'outbox-1' }) } as any,
    {} as any,
    )

    await service.update({
      orgId: 'org-1',
      updatedBy: 'u-1',
      personId: 'p-1',
      id: 'so-1',
      data: {
        status: 'DONE',
        expectedUpdatedAt: before.updatedAt.toISOString(),
      },
    })

    expect(timeline.logInTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SERVICE_ORDER_COMPLETED',
        serviceOrderId: 'so-1',
        customerId: 'c-1',
      }),
      expect.anything(),
    )
  })
})

describe('ServiceOrdersService appointment linking', () => {
  const input = {
    orgId: 'org-1',
    updatedBy: 'user-1',
    personId: null,
    id: 'order-1',
    data: { appointmentId: 'appointment-1', expectedUpdatedAt: '2026-11-26T12:00:00Z' },
  }

  function setup(appointmentStatus: string | null, appointmentId: string | null = null) {
    const order = {
      id: input.id,
      orgId: input.orgId,
      customerId: 'customer-1',
      title: 'O.S. de orçamento',
      status: 'OPEN',
      amountCents: 40000,
      appointmentId,
    }
    const prisma: any = {
      appointment: {
        findFirst: jest.fn().mockResolvedValue(appointmentStatus ? { status: appointmentStatus } : null),
      },
      serviceOrder: {
        findFirst: jest.fn().mockResolvedValueOnce(order).mockResolvedValue({
          ...order, appointmentId: input.data.appointmentId,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
    }
    const service = new ServiceOrdersService(
      prisma as any, { log: jest.fn() } as any, { log: jest.fn() } as any,
      { syncAndLogStateChange: jest.fn() } as any, {} as any, {} as any,
      {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
    )
    return { service, prisma }
  }

  it('scopes the appointment to the organization and customer and writes only the link', async () => {
    const { service, prisma } = setup('CONFIRMED')
    await expect(service.update(input)).resolves.toMatchObject({
      appointmentId: input.data.appointmentId,
      amountCents: 40000,
    })
    expect(prisma.appointment.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: input.data.appointmentId, orgId: input.orgId, customerId: 'customer-1' },
    }))
    expect(prisma.serviceOrder.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ appointmentId: null, status: 'OPEN' }),
      data: { appointmentId: input.data.appointmentId },
    }))
  })

  it.each([null, 'CANCELED', 'NO_SHOW'])('rejects an unavailable appointment (%s)', async (status) => {
    const { service, prisma } = setup(status)
    await expect(service.update(input)).rejects.toMatchObject({ status: 400 })
    expect(prisma.serviceOrder.updateMany).not.toHaveBeenCalled()
  })

  it('preserves a different existing link and returns the matching link on replay', async () => {
    const linked = setup('CONFIRMED', 'existing-appointment')
    await expect(linked.service.update(input)).rejects.toMatchObject({ status: 409 })
    const replay = setup('CONFIRMED', input.data.appointmentId)
    await expect(replay.service.update(input)).resolves.toMatchObject({ appointmentId: input.data.appointmentId })
    expect(replay.prisma.serviceOrder.updateMany).not.toHaveBeenCalled()
  })

  it('reports a conflict when another order links the same appointment', async () => {
    const { service, prisma } = setup('CONFIRMED')
    prisma.serviceOrder.updateMany.mockRejectedValue({
      code: 'P2002', meta: { target: ['appointmentId'] },
    })
    await expect(service.update(input)).rejects.toMatchObject({ status: 409 })
  })
})
