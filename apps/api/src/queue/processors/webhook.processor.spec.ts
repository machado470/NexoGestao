import { Worker } from 'bullmq'
import { WebhookProcessor } from './webhook.processor'
import { sendWebhook } from '../../webhooks/webhook-http'
import { QUEUE_NAMES, WEBHOOK_QUEUE_JOB_NAMES } from '../queue.constants'

jest.mock('bullmq', () => ({ Worker: jest.fn().mockImplementation(() => ({ on: jest.fn(), close: jest.fn() })) }))
jest.mock('../../webhooks/webhook-http', () => ({ sendWebhook: jest.fn() }))

describe('WebhookProcessor DLQ hardening', () => {
  it('envia para DLQ quando retries esgotam e marca delivery FAILED', async () => {
    const queueService = {
      ensureEnabled: jest.fn(),
      updateJobStatus: jest.fn(),
      addJob: jest.fn().mockResolvedValue({ id: 'dlq-job-1' }),
    } as any
    const webhookService = {
      getDeliveryContext: jest.fn().mockResolvedValue({ id: 'd1', endpointId: 'w1', endpoint: { orgId: 'org1' } }),
      recordFailure: jest.fn().mockResolvedValue(true),
    } as any

    const processor = new WebhookProcessor({} as any, queueService, webhookService, { increment: jest.fn(), observeDuration: jest.fn() } as any)
    const warnSpy = jest.spyOn((processor as any).logger, 'warn')
    const job = { id: 'job-1', attemptsMade: 5, opts: { attempts: 5 }, data: { deliveryId: 'd1' } } as any

    await processor.handleFailedJob(job, new Error('timeout'))

    expect(webhookService.recordFailure).toHaveBeenCalledWith(expect.objectContaining({ deliveryId: 'd1', attempts: 5, final: true }))
    expect(queueService.addJob).toHaveBeenCalledWith(
      QUEUE_NAMES.WEBHOOKS_DLQ,
      WEBHOOK_QUEUE_JOB_NAMES.DISPATCH_DLQ,
      expect.objectContaining({ deliveryId: 'd1', orgId: 'org1', webhookId: 'w1', attemptsMade: 5 }),
      { jobId: 'webhook-dispatch-dlq-d1' },
    )
    const dlqJobId = queueService.addJob.mock.calls[0][3].jobId
    expect(dlqJobId).not.toContain(':')

    const payload = JSON.parse((warnSpy.mock.calls[0]?.[0] ?? '{}') as string)
    expect(payload).toEqual(expect.objectContaining({
      event: 'webhook.dispatch.job_failed',
      orgId: 'org1',
      jobId: 'job-1',
      deliveryId: 'd1',
      webhookId: 'w1',
      errorMessage: 'timeout',
    }))
  })

  it('falha antiga não vai para a DLQ quando a entrega já tem resultado mais novo', async () => {
    const queueService = { addJob: jest.fn() } as any
    const webhookService = { getDeliveryContext: jest.fn().mockResolvedValue({ id: 'd1', status: 'SUCCESS' }), recordFailure: jest.fn().mockResolvedValue(false) } as any
    const processor = new WebhookProcessor({} as any, queueService, webhookService, { increment: jest.fn(), observeDuration: jest.fn() } as any)
    await processor.handleFailedJob({ id: 'job-1', attemptsMade: 5, opts: { attempts: 5 }, data: { deliveryId: 'd1' } } as any, new Error('timeout'))
    expect(queueService.addJob).not.toHaveBeenCalled()
  })

  const start = async (admitted: unknown) => {
    jest.mocked(Worker).mockClear()
    jest.mocked(sendWebhook).mockReset()
    const queueService = { updateJobStatus: jest.fn(), processJobWithTracing: jest.fn((_queue, _name, _data, run) => run()) } as any
    const webhookService = { admitDelivery: jest.fn().mockResolvedValue(admitted), recordSuccess: jest.fn(), recordFailure: jest.fn().mockResolvedValue(true), getDeliveryContext: jest.fn() } as any
    const processor = new WebhookProcessor({} as any, queueService, webhookService, { increment: jest.fn(), observeDuration: jest.fn() } as any)
    await processor.onModuleInit()
    const work = jest.mocked(Worker).mock.calls[0][1] as (job: unknown) => Promise<unknown>
    return { processor, webhookService, run: (job: unknown) => work(job) }
  }
  const job = () => ({ id: 'job-1', name: WEBHOOK_QUEUE_JOB_NAMES.DISPATCH, attemptsMade: 0, opts: { attempts: 5 }, data: { deliveryId: 'd1' } })
  const admittedAt = new Date('2026-12-31T12:00:00Z')
  const admitted = { id: 'd1', payload: {}, admittedAt, endpoint: { active: true, url: 'https://example.com', secret: 's' } }

  it('não envia o que não foi admitido (já confirmado, removido ou com endereço desligado)', async () => {
    const { webhookService, run } = await start(null)
    await run(job())
    expect(sendWebhook).not.toHaveBeenCalled()
    expect(webhookService.recordSuccess).not.toHaveBeenCalled()
  })
  it('envia com um identificador que não muda e grava o sucesso', async () => {
    const { webhookService, run } = await start(admitted)
    await run(job())
    expect(sendWebhook).toHaveBeenCalledWith('https://example.com', '{}', expect.objectContaining({ 'x-nexo-delivery-id': 'd1' }))
    expect(webhookService.recordSuccess).toHaveBeenCalledWith({ deliveryId: 'd1', attempts: 1, admittedAt })
  })
  it('a falha informa a tentativa a que pertence', async () => {
    const { processor, webhookService, run } = await start(admitted)
    jest.mocked(sendWebhook).mockRejectedValue(new Error('timeout'))
    const current = job()
    await expect(run(current)).rejects.toThrow('timeout')
    await processor.handleFailedJob({ ...current, attemptsMade: 1 } as any, new Error('timeout'))
    expect(webhookService.recordFailure).toHaveBeenLastCalledWith(expect.objectContaining({ admittedAt: undefined }))
    Object.assign(current, { attemptsMade: 1 })
    await processor.handleFailedJob(current as any, new Error('timeout'))
    expect(webhookService.recordFailure).toHaveBeenLastCalledWith(expect.objectContaining({ deliveryId: 'd1', final: false, admittedAt }))
  })
})
