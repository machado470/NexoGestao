import { actorSession } from '../auth/actor-session'
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { WebhookService } from './webhook.service'

const actor = actorSession({ sub: 'u1', orgId: 'org1', personId: 'p1', sessionVersion: 0, sid: 's1', exp: 4_102_444_800 })

describe('WebhookService replay failed delivery', () => {
  const makeService = (delivery: any, jobState: string | null = null) => {
    const getState = jest.fn().mockResolvedValue(jobState)
    const remove = jest.fn()
    const getJob = jest.fn().mockResolvedValue(jobState ? { getState, remove } : null)
    const queueService = {
      ensureEnabled: jest.fn().mockResolvedValue(true),
      getQueue: jest.fn().mockReturnValue({ getJob }),
      addJob: jest.fn().mockResolvedValue({ id: 'webhook-dispatch-d1' }),
    }
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]), user: { findFirst: jest.fn().mockResolvedValue({ id: 'u1', emailVerifiedAt: new Date() }) },
      webhookEndpoint: { findFirst: jest.fn().mockResolvedValue({ active: true }) },
      webhookDelivery: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) }, auditEvent: { create: jest.fn(), findFirst: jest.fn() },
    }
    const webhookDelivery = { updateMany: jest.fn().mockResolvedValue({ count: 1 }) }
    const prisma = { $transaction: (work: any) => work(tx), webhookDelivery } as any
    const svc = new WebhookService(prisma, queueService as any)
    jest.spyOn(svc, 'getDeliveryContext').mockResolvedValue(delivery)
    return { svc, queueService, tx, webhookDelivery, remove }
  }

  it('replay FAILED reenfileira com jobId determinístico', async () => {
    const delivery = { id: 'd1', status: 'FAILED', attempts: 5, endpointId: 'w1', endpoint: { orgId: 'org1' } }
    const { svc, queueService } = makeService(delivery)

    const result = await svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })

    expect(queueService.addJob).toHaveBeenCalledWith(
      'webhooks',
      'dispatch-webhook',
      { deliveryId: 'd1' },
      expect.objectContaining({ jobId: 'webhook-dispatch-d1' }),
    )
    expect(result).toEqual(expect.objectContaining({ ok: true, deliveryId: 'd1', jobId: 'webhook-dispatch-d1' }))
    expect(result.jobId).not.toContain(':')
  })

  it.each([
    ['quem deixou de ser administrador', (tx: any) => tx.user.findFirst.mockResolvedValue(null), 403],
    ['conta sem e-mail comprovado', (tx: any) => tx.user.findFirst.mockResolvedValue({ id: 'u1', emailVerifiedAt: null }), 403],
    ['sessão encerrada', (tx: any) => tx.$queryRaw.mockReset().mockResolvedValueOnce([{ id: 'org1' }]).mockResolvedValueOnce([{ id: 'u1' }]).mockResolvedValueOnce([]), 401],
    ['endereço desativado', (tx: any) => tx.webhookEndpoint.findFirst.mockResolvedValue({ active: false }), 409],
    ['segundo pedido simultâneo', (tx: any) => tx.webhookDelivery.updateMany.mockResolvedValue({ count: 0 }), 409],
  ])('não reenvia para %s', async (_label, arrange, status) => {
    const { svc, queueService, tx } = makeService({ id: 'd1', status: 'FAILED', attempts: 5, endpointId: 'w1', endpoint: { orgId: 'org1' } })
    arrange(tx)
    await expect(svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })).rejects.toMatchObject({ status })
    expect(queueService.addJob).not.toHaveBeenCalled()
    expect(tx.auditEvent.create).not.toHaveBeenCalled()
  })

  it('retira da fila o job antigo que falhou, senão o pedido novo seria ignorado', async () => {
    const { svc, queueService, remove } = makeService({ id: 'd1', status: 'FAILED', attempts: 5, endpointId: 'w1', endpoint: { orgId: 'org1' } }, 'failed')
    await svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove.mock.invocationCallOrder?.[0] ?? 0).toBeLessThanOrEqual(queueService.addJob.mock.invocationCallOrder?.[0] ?? 0)
  })

  it.each([[60_000, false], [11 * 60_000, true]])('PENDING há %s ms sem job na fila pode ser pedido de novo: %s', async (age, allowed) => {
    const { svc, queueService } = makeService({ id: 'd1', status: 'PENDING', attempts: 0, endpointId: 'w1', lastAttemptAt: new Date(Date.now() - age), endpoint: { orgId: 'org1' } })
    const call = svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })
    if (allowed) await expect(call).resolves.toMatchObject({ previousStatus: 'PENDING' })
    else await expect(call).rejects.toBeInstanceOf(BadRequestException)
    expect(queueService.addJob).toHaveBeenCalledTimes(allowed ? 1 : 0)
  })

  it('bloqueia replay de SUCCESS', async () => {
    const delivery = { id: 'd1', status: 'SUCCESS', attempts: 1, endpointId: 'w1', endpoint: { orgId: 'org1' } }
    const { svc } = makeService(delivery)

    await expect(svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })).rejects.toBeInstanceOf(BadRequestException)
  })

  it('isola tenant com 404', async () => {
    const delivery = { id: 'd1', status: 'FAILED', attempts: 1, endpointId: 'w1', endpoint: { orgId: 'org-other' } }
    const { svc } = makeService(delivery)

    await expect(svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })).rejects.toBeInstanceOf(NotFoundException)
  })

  it('bloqueia replay duplicado quando já há job ativo', async () => {
    const delivery = { id: 'd1', status: 'FAILED', attempts: 5, endpointId: 'w1', endpoint: { orgId: 'org1' } }
    const { svc, queueService } = makeService(delivery, 'active')

    await expect(svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })).rejects.toBeInstanceOf(ConflictException)
    expect(queueService.addJob).not.toHaveBeenCalled()
  })

  it('restaura FAILED quando Redis impede o enqueue do replay', async () => {
    const { ServiceUnavailableException } = await import('@nestjs/common')

    const delivery = {
      id: 'd1',
      status: 'FAILED',
      attempts: 5,
      endpointId: 'w1',
      endpoint: { orgId: 'org1' },
    }

    const { svc, queueService, tx, webhookDelivery } = makeService(delivery)

    const enqueueError = new ServiceUnavailableException(
      'Fila indisponível: Redis não conectado (webhooks:dispatch-webhook)',
    )

    queueService.addJob.mockRejectedValue(enqueueError)

    const mark = jest.spyOn(svc, 'recordFailure')
    mark.mockClear()

    await expect(
      svc.replayFailedDelivery({
        orgId: 'org1',
        deliveryId: 'd1',
        actor,
      }),
    ).rejects.toBe(enqueueError)

    // Desfaz só a própria reserva: um SUCCESS ou um novo pedido gravado depois tem outro estado ou horário.
    const claimedAt = tx.webhookDelivery.updateMany.mock.calls[0][0].data.lastAttemptAt
    expect(webhookDelivery.updateMany).toHaveBeenCalledWith({ where: { id: 'd1', status: 'PENDING', lastAttemptAt: claimedAt }, data: { status: 'FAILED' } })
    expect(mark).not.toHaveBeenCalled()
    // A Auditoria registra o pedido, não um envio.
    expect(tx.auditEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'WEBHOOK_REPLAY_REQUESTED', actorUserId: 'u1' }) })
  })


  it('mantém PENDING quando o erro após tentativa de enqueue é ambíguo', async () => {
    const delivery = {
      id: 'd1',
      status: 'FAILED',
      attempts: 5,
      endpointId: 'w1',
      endpoint: { orgId: 'org1' },
    }

    const { svc, queueService, tx } = makeService(delivery)

    const enqueueError = new Error('connection reset after command write')
    queueService.addJob.mockRejectedValue(enqueueError)

    const mark = jest.spyOn(svc, 'recordFailure')
    mark.mockClear()

    await expect(
      svc.replayFailedDelivery({
        orgId: 'org1',
        deliveryId: 'd1',
        actor,
      }),
    ).rejects.toBe(enqueueError)

    // Reservado como PENDING na transação e não devolvido para FAILED: o envio pode ter entrado na fila.
    expect(tx.webhookDelivery.updateMany).toHaveBeenCalledTimes(1)
    expect(mark).not.toHaveBeenCalled()
  })

  it('revalida QueueService antes de consultar job após bootstrap degradado', async () => {
    const { ServiceUnavailableException } = await import('@nestjs/common')

    const delivery = {
      id: 'd1',
      status: 'FAILED',
      attempts: 5,
      endpointId: 'w1',
      endpoint: { orgId: 'org1' },
    }

    const { svc, queueService } = makeService(delivery)

    queueService.ensureEnabled.mockResolvedValue(false)

    const mark = jest.spyOn(svc, 'recordFailure')
    mark.mockClear()

    await expect(
      svc.replayFailedDelivery({
        orgId: 'org1',
        deliveryId: 'd1',
        actor,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException)

    expect(queueService.ensureEnabled).toHaveBeenCalledTimes(1)
    expect(queueService.getQueue).not.toHaveBeenCalled()
    expect(mark).not.toHaveBeenCalled()
  })

  it.each(['waiting', 'delayed', 'paused', 'estado-novo-da-fila'])('não remove job que ainda pode enviar (%s)', async state => {
    const { svc, queueService, remove } = makeService({ id: 'd1', status: 'FAILED', attempts: 5, endpointId: 'w1', endpoint: { orgId: 'org1' } }, state)
    await expect(svc.replayFailedDelivery({ orgId: 'org1', deliveryId: 'd1', actor })).rejects.toBeInstanceOf(ConflictException)
    expect(remove).not.toHaveBeenCalled()
    expect(queueService.addJob).not.toHaveBeenCalled()
  })
})

describe('WebhookService delivery results (CFG-01)', () => {
  const setup = (delivery: any, endpoint: any = { id: 'w1', active: true, url: 'https://novo.example', secret: 's' }) => {
    const clock = new Date('2026-12-31T12:00:00Z')
    const tx = { $queryRaw: jest.fn().mockResolvedValue([{ now: clock }]), webhookEndpoint: { findUnique: jest.fn().mockResolvedValue(endpoint) }, webhookDelivery: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } }
    const webhookDelivery = { findUnique: jest.fn().mockResolvedValue(delivery), updateMany: jest.fn().mockResolvedValue({ count: 1 }) }
    return { svc: new WebhookService({ $transaction: (work: any) => work(tx), webhookDelivery } as any, {} as any), tx, webhookDelivery }
  }
  const pending = { id: 'd1', status: 'PENDING', endpointId: 'w1', payload: {}, endpoint: { id: 'w1', active: true, url: 'https://antigo.example', secret: 's' } }

  it('admite com o endereço gravado naquele momento, não com o lido antes', async () => {
    const { svc, tx } = setup(pending)
    expect(await svc.admitDelivery('d1')).toMatchObject({ id: 'd1', endpoint: { url: 'https://novo.example' }, admittedAt: expect.any(Date) })
    expect(tx.webhookDelivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'd1', status: { not: 'SUCCESS' } } }))
  })
  it('entrega confirmada não sai de novo nem muda de estado', async () => {
    const { svc, tx } = setup({ ...pending, status: 'SUCCESS' })
    expect(await svc.admitDelivery('d1')).toBeNull()
    expect(tx.webhookDelivery.updateMany).not.toHaveBeenCalled()
  })
  it('confirmada entre a leitura e a admissão também não sai', async () => {
    const { svc, tx } = setup(pending)
    tx.webhookDelivery.updateMany.mockResolvedValue({ count: 0 })
    expect(await svc.admitDelivery('d1')).toBeNull()
  })
  it('endereço desligado antes da admissão encerra a entrega sem enviar', async () => {
    const { svc, tx } = setup(pending, { id: 'w1', active: false })
    expect(await svc.admitDelivery('d1')).toBeNull()
    expect(tx.webhookDelivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }))
  })
  it('o sucesso guarda a hora da admissão e não reescreve um sucesso já gravado', async () => {
    const { svc, webhookDelivery } = setup(pending), { admittedAt } = (await svc.admitDelivery('d1'))!
    await svc.recordSuccess({ deliveryId: 'd1', attempts: 2, admittedAt })
    expect(webhookDelivery.updateMany).toHaveBeenCalledWith({ where: { id: 'd1', status: { not: 'SUCCESS' } }, data: { attempts: 2, status: 'SUCCESS', lastAttemptAt: admittedAt } })
  })
  it('a falha só vale para a própria tentativa, e nunca sobre um sucesso', async () => {
    const { svc, webhookDelivery } = setup(pending), admittedAt = new Date()
    webhookDelivery.updateMany.mockResolvedValue({ count: 0 })
    expect(await svc.recordFailure({ deliveryId: 'd1', attempts: 5, final: true, admittedAt, finishedAt: new Date() })).toBe(false)
    expect(webhookDelivery.updateMany).toHaveBeenCalledWith({ where: { id: 'd1', status: 'PENDING', lastAttemptAt: admittedAt }, data: { attempts: 5, status: 'FAILED' } })
  })
})
