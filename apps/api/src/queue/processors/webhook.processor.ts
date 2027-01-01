import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { Job, Worker } from 'bullmq'
import IORedis from 'ioredis'
import { createHmac } from 'crypto'
import { QUEUE_CONNECTION, QUEUE_DEFAULT_WORKER_OPTIONS, QUEUE_NAMES, WEBHOOK_QUEUE_JOB_NAMES } from '../queue.constants'
import { QueueService } from '../queue.service'
import { WebhookService } from '../../webhooks/webhook.service'
import { QueueObservabilityService } from '../../common/metrics/queue-observability.service'
import { buildOperationalLogContext } from '../../common/logging/operational-log-context'
import { webhookDlqJobId } from '../../webhooks/webhook-job-id'
import { sendWebhook } from '../../webhooks/webhook-http'

@Injectable()
export class WebhookProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookProcessor.name)
  private worker?: Worker
  /** Tentativa admitida por este processo, para que a falha dela não altere outra. */
  private readonly admissions = new WeakMap<object, Date>()

  constructor(
    @Inject(QUEUE_CONNECTION) private readonly connection: IORedis,
    private readonly queueService: QueueService,
    private readonly webhookService: WebhookService,
    private readonly queueMetrics: QueueObservabilityService,
  ) {}

  async onModuleInit() {
    try {
      this.worker = new Worker(
        QUEUE_NAMES.WEBHOOKS,
        async (job: Job<any>) => this.queueService.processJobWithTracing(QUEUE_NAMES.WEBHOOKS, job.name, job.data, async () => {
          await this.queueService.updateJobStatus({ queue: QUEUE_NAMES.WEBHOOKS, jobId: job.id?.toString() ?? '', status: 'ACTIVE' })
          if (job.name !== WEBHOOK_QUEUE_JOB_NAMES.DISPATCH) return

          this.admissions.delete(job)
          // Já confirmada, removida ou com endereço desligado: não envia nada.
          const delivery = await this.webhookService.admitDelivery(job.data.deliveryId)
          if (!delivery) return
          this.admissions.set(job, delivery.admittedAt)
          const correlationId = job.data?.meta?.correlationId ?? job.data?.correlationId ?? null

          const payloadText = JSON.stringify(delivery.payload)
          const signature = createHmac('sha256', delivery.endpoint.secret).update(payloadText).digest('hex')
          const webhookStartedAt = Date.now()
          await sendWebhook(delivery.endpoint.url, payloadText, {
            'content-type': 'application/json', 'x-nexo-signature': signature,
            // Igual em toda tentativa e reenvio: permite ao destino descartar o que já recebeu.
            'x-nexo-delivery-id': delivery.id,
            ...(correlationId ? { 'x-correlation-id': String(correlationId) } : {}),
          })

          const webhookLatencyMs = Date.now() - webhookStartedAt
          this.queueMetrics.observeDuration('webhook.dispatch.latency_ms', webhookLatencyMs)

          await this.webhookService.recordSuccess({ deliveryId: delivery.id, attempts: job.attemptsMade + 1, admittedAt: delivery.admittedAt })
          await this.queueService.updateJobStatus({ queue: QUEUE_NAMES.WEBHOOKS, jobId: job.id?.toString() ?? '', status: 'COMPLETED', completed: true })
        }),
        { connection: this.connection, ...QUEUE_DEFAULT_WORKER_OPTIONS },
      )

      this.worker.on('failed', async (job, error) => {
        await this.handleFailedJob(job, error)
      })
      this.worker.on('stalled', (jobId) => this.logger.warn(JSON.stringify(buildOperationalLogContext({ event: 'webhook.dispatch.job_stalled', jobId: jobId?.toString() ?? null }))))
      this.worker.on('error', (error) => {
        this.logger.error(`Webhook worker error: ${error.message}`)
      })

      this.logger.log('Webhook worker iniciado')
    } catch (err) {
      const error = err as Error
      this.logger.error(`Falha ao iniciar webhook worker: ${error.message}`)
    }
  }

  async handleFailedJob(job: Job<any> | undefined, err: Error) {
    const attemptsMade = job?.attemptsMade ?? 0
    const maxAttempts = job?.opts.attempts ?? 1
    const finalFailure = !!job && attemptsMade >= maxAttempts
    const deliveryId = job?.data?.deliveryId ?? null
    const delivery = deliveryId ? await this.webhookService.getDeliveryContext(deliveryId) : null

    this.queueMetrics.increment('webhook.dispatch.failed.total')
    if (!finalFailure) this.queueMetrics.increment('webhook.dispatch.retry.total')
    this.logger.warn(JSON.stringify({
      ...buildOperationalLogContext({
        event: 'webhook.dispatch.job_failed',
        orgId: delivery?.endpoint?.orgId ?? null,
        requestId: job?.data?.meta?.requestId ?? job?.data?.requestId ?? null,
        correlationId: job?.data?.meta?.correlationId ?? job?.data?.correlationId ?? null,
        jobId: job?.id?.toString() ?? null,
        deliveryId,
        webhookId: delivery?.endpointId ?? null,
        attempt: attemptsMade,
        error: err,
      }),
      queue: QUEUE_NAMES.WEBHOOKS,
      maxAttempts,
      finalFailure,
    }))

    if (!job || !deliveryId) return

    const recorded = await this.webhookService.recordFailure({
      deliveryId, attempts: attemptsMade, final: finalFailure, admittedAt: this.admissions.get(job), finishedAt: new Date(job.finishedOn ?? Date.now()),
    })

    // Sem registro, a entrega já tem resultado ou pedido mais novo: esta falha não vale mais.
    if (!finalFailure || !recorded) return

    await this.queueService.addJob(QUEUE_NAMES.WEBHOOKS_DLQ, WEBHOOK_QUEUE_JOB_NAMES.DISPATCH_DLQ, {
      deliveryId,
      orgId: delivery?.endpoint?.orgId ?? null,
      webhookId: delivery?.endpointId ?? null,
      failedReason: err.message,
      attemptsMade,
      jobId: job.id?.toString() ?? null,
    }, { jobId: webhookDlqJobId(deliveryId) })

    this.queueMetrics.increment('webhook.dispatch.dlq.total')
    this.logger.error(JSON.stringify({
      ...buildOperationalLogContext({
        event: 'webhook.dispatch.job_dead_lettered',
        orgId: delivery?.endpoint?.orgId ?? null,
        requestId: job?.data?.meta?.requestId ?? job?.data?.requestId ?? null,
        correlationId: job?.data?.meta?.correlationId ?? job?.data?.correlationId ?? null,
        jobId: job.id?.toString() ?? null,
        deliveryId,
        webhookId: delivery?.endpointId ?? null,
        attempt: attemptsMade,
        error: err,
      }),
      queue: QUEUE_NAMES.WEBHOOKS_DLQ,
    }))
  }

  async onModuleDestroy() {
    try {
      await this.worker?.close()
    } catch (err) {
      const error = err as Error
      this.logger.error(`Erro ao fechar webhook worker: ${error.message}`)
    }
  }
}
