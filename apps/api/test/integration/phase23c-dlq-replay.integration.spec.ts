import { actorSession } from '../../src/auth/actor-session'
import { createServer, Server } from 'node:http'
import { randomUUID } from 'node:crypto'
import IORedis from 'ioredis'
import { PrismaService } from '../../src/prisma/prisma.service'
import { QueueService } from '../../src/queue/queue.service'
import { QueueObservabilityService } from '../../src/common/metrics/queue-observability.service'
import { webhookDispatchJobId } from '../../src/webhooks/webhook-job-id'
import { WEBHOOK_ORPHAN_AFTER_MS, WebhookService } from '../../src/webhooks/webhook.service'
import * as webhookHttp from '../../src/webhooks/webhook-http'
import { OrganizationSettingsService } from '../../src/organization-settings/organization-settings.service'
import { WebhookProcessor } from '../../src/queue/processors/webhook.processor'
import { QUEUE_NAMES, WEBHOOK_QUEUE_JOB_NAMES } from '../../src/queue/queue.constants'
import { assertDedicatedPhase23cInfrastructure, eventually } from './phase23c-harness'
import { describeRealIntegration, RUN_REAL_INTEGRATION, REAL_INTEGRATION_SKIP_REASON } from './infra-guards'

if (!RUN_REAL_INTEGRATION) console.warn(`[integration-skip] REAL BULLMQ webhook DLQ/replay: ${REAL_INTEGRATION_SKIP_REASON}`)

describeRealIntegration('Phase 2.3C — REAL BULLMQ webhook DLQ, replay and tenant isolation', () => {
  jest.setTimeout(120_000)
  const orgA = randomUUID()
  const orgB = randomUUID()
  let prisma: PrismaService
  let redis: IORedis
  let queueService: QueueService
  let processor: WebhookProcessor
  let webhooks: WebhookService
  let metrics: QueueObservabilityService
  let server: Server
  let destinationHealthy = false
  let successfulEffects = 0
  let endpointId: string
  const operatorId = randomUUID(), operatorPersonId = randomUUID()
  const operator = actorSession({ sub: operatorId, personId: operatorPersonId, orgId: orgA, sessionVersion: 0, exp: 4_102_444_800 })
  const received: Array<{ path?: string; id?: string }> = []
  /** Segura a resposta do destino para provar o que acontece durante o envio. */
  let hold: Promise<void> | null = null
  let deliveryId: string

  beforeAll(async () => {
    assertDedicatedPhase23cInfrastructure()
    // This suite exercises real queue/replay behavior using its controlled loopback receiver.
    // Public-destination/TLS enforcement is covered independently in webhook-http.spec.ts.
    jest.spyOn(webhookHttp, 'sendWebhook').mockImplementation(async (url, body, headers) => {
      const response = await fetch(url, { method: 'POST', body, headers, signal: AbortSignal.timeout(15000), redirect: 'error' })
      if (!response.ok) throw new Error(`Webhook HTTP error status=${response.status}`)
    })
    server = createServer(async (request, response) => {
      request.resume()
      received.push({ path: request.url, id: request.headers['x-nexo-delivery-id'] as string })
      await hold
      if (!destinationHealthy) { response.writeHead(503).end('controlled failure'); return }
      successfulEffects += 1
      response.writeHead(204).end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Fake webhook server did not bind')

    prisma = new PrismaService({ get: () => undefined } as any)
    await prisma.$connect()
    redis = new IORedis(process.env.REDIS_URL!, { maxRetriesPerRequest: null })
    metrics = new QueueObservabilityService()
    queueService = new QueueService(redis, prisma, metrics, { requestId: 'request-A', correlationId: 'correlation-A' } as any)
    await queueService.onModuleInit()
    webhooks = new WebhookService(prisma, queueService)
    processor = new WebhookProcessor(redis, queueService, webhooks, metrics)
    await processor.onModuleInit()
    await prisma.organization.createMany({ data: [
      { id: orgA, name: 'Phase23C Org A', slug: `phase23c-a-${orgA}` },
      { id: orgB, name: 'Phase23C Org B', slug: `phase23c-b-${orgB}` },
    ] })
    const endpoint = await prisma.webhookEndpoint.create({ data: {
      orgId: orgA, url: `http://127.0.0.1:${address.port}/controlled`, secret: 'test-only', active: true, events: ['phase23c.test'],
    } })
    endpointId = endpoint.id
    await prisma.user.create({ data: {
      id: operatorId, orgId: orgA, email: `${operatorId}@test.invalid`, role: 'ADMIN', active: true, emailVerifiedAt: new Date(),
      person: { create: { id: operatorPersonId, orgId: orgA, name: 'Operador', role: 'Gestão' } },
    } as any })
    const delivery = await webhooks.createPendingDelivery({
      endpointId, eventType: 'phase23c.test', idempotencyKey: `phase23c-${orgA}`,
      payload: { orgId: orgB, meta: { orgId: orgB, traceContext: { orgId: orgB, traceparent: 'invalid' } } },
    })
    deliveryId = delivery.id
  })

  afterAll(async () => {
    await processor?.onModuleDestroy()
    jest.restoreAllMocks()
    if (queueService) {
      for (const name of [QUEUE_NAMES.WEBHOOKS, QUEUE_NAMES.WEBHOOKS_DLQ]) {
        await queueService.getQueue(name).obliterate({ force: true }).catch(() => undefined)
      }
      await queueService.onModuleDestroy()
    }
    if (prisma) {
      await prisma.webhookEndpoint.deleteMany({ where: { orgId: { in: [orgA, orgB] } } }).catch(() => undefined)
      for (const model of ['auditEvent', 'person', 'user'] as const) await (prisma[model] as any).deleteMany({ where: { orgId: { in: [orgA, orgB] } } }).catch(() => undefined)
      await prisma.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } }).catch(() => undefined)
      await prisma.$disconnect()
    }
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('exhausts real retries, persists FAILED, and dead-letters under the authoritative tenant', async () => {
    await queueService.addJob(QUEUE_NAMES.WEBHOOKS, WEBHOOK_QUEUE_JOB_NAMES.DISPATCH, {
      deliveryId, orgId: orgB, meta: { orgId: orgB, requestId: 'request-A', correlationId: 'correlation-A' },
      // Mesmo identificador do envio normal: o job que falhou fica guardado e o reenvio precisa substituí-lo.
    }, { attempts: 2, backoff: { type: 'fixed', delay: 100 }, jobId: webhookDispatchJobId(deliveryId) })

    const failed = await eventually(
      () => prisma.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { endpoint: true } }),
      (delivery) => delivery?.status === 'FAILED', 30_000,
    )
    expect(failed).toMatchObject({ status: 'FAILED', attempts: 2, endpoint: { orgId: orgA } })
    // O processador grava FAILED, depois enfileira na DLQ e só então incrementa a métrica: a entrega
    // FAILED (e até o job na DLQ) podem ser vistos antes do incremento. Espera-se o fim do tratamento
    // (job na DLQ e contador presente) e as contagens continuam conferidas com valores EXATOS abaixo,
    // de modo que um dead-letter duplicado ou ausente ainda falha o teste.
    await eventually(
      async () => ({
        dlqWaiting: await queueService.getQueue(QUEUE_NAMES.WEBHOOKS_DLQ).getJobCountByTypes('waiting'),
        dlqCounter: metrics.snapshot().counters['webhook.dispatch.dlq.total'],
      }),
      ({ dlqWaiting, dlqCounter }) => dlqWaiting >= 1 && (dlqCounter ?? 0) >= 1,
      10_000,
    )
    expect(await queueService.getQueue(QUEUE_NAMES.WEBHOOKS_DLQ).getJobCountByTypes('waiting')).toBe(1)
    expect(metrics.snapshot().counters).toMatchObject({
      'webhook.dispatch.failed.total': 2,
      'webhook.dispatch.retry.total': 1,
      'webhook.dispatch.dlq.total': 1,
    })
    expect(await webhooks.listDeliveries(orgB)).toHaveLength(0)
    await expect(webhooks.replayFailedDelivery({ orgId: orgB, deliveryId, actor: actorSession({ sub: 'attacker-B', orgId: orgB, sessionVersion: 0 }) })).rejects.toThrow('não encontrado')
  })

  it('uses official replay, completes once, and rejects duplicate completed replay', async () => {
    destinationHealthy = true
    const replay = await webhooks.replayFailedDelivery({ orgId: orgA, deliveryId, actor: operator })
    expect(replay).toMatchObject({ ok: true, nextStatus: 'PENDING' })
    await eventually(() => prisma.webhookDelivery.findUnique({ where: { id: deliveryId } }), (delivery) => delivery?.status === 'SUCCESS')
    expect(successfulEffects).toBe(1)
    await expect(webhooks.replayFailedDelivery({ orgId: orgA, deliveryId, actor: operator })).rejects.toThrow('SUCCESS')
    expect(successfulEffects).toBe(1)
    expect((await webhooks.listDeliveries(orgA, { status: 'SUCCESS' })).map((item: any) => item.id)).toContain(deliveryId)
    expect(await webhooks.listDeliveries(orgA, { status: 'PENDING' })).toHaveLength(0)
  })

  it('neither sends nor leaves pending a delivery whose address was turned off before the worker ran', async () => {
    const delivery = await webhooks.createPendingDelivery({ endpointId, eventType: 'phase23c.test', idempotencyKey: `off-${orgA}`, payload: { ok: true } })
    await prisma.webhookEndpoint.update({ where: { id: endpointId }, data: { active: false } })
    const before = successfulEffects
    await queueService.addJob(QUEUE_NAMES.WEBHOOKS, WEBHOOK_QUEUE_JOB_NAMES.DISPATCH, { deliveryId: delivery.id }, { jobId: webhookDispatchJobId(delivery.id) })
    await eventually(() => prisma.webhookDelivery.findUnique({ where: { id: delivery.id } }), (item) => item?.status === 'FAILED')
    expect(successfulEffects).toBe(before)
    await expect(webhooks.replayFailedDelivery({ orgId: orgA, deliveryId: delivery.id, actor: operator })).rejects.toMatchObject({ status: 409 })
    await prisma.webhookEndpoint.update({ where: { id: endpointId }, data: { active: true } })
  })

  it('recovers a request confirmed in the database that never reached the queue', async () => {
    const actor = operator
    const delivery = await webhooks.createPendingDelivery({ endpointId, eventType: 'phase23c.test', idempotencyKey: `orphan-${orgA}`, payload: { ok: true } })
    await prisma.webhookDelivery.update({ where: { id: delivery.id }, data: { lastAttemptAt: new Date() } })
    await expect(webhooks.replayFailedDelivery({ orgId: orgA, deliveryId: delivery.id, actor })).rejects.toMatchObject({ status: 400 })
    await prisma.webhookDelivery.update({ where: { id: delivery.id }, data: { lastAttemptAt: new Date(Date.now() - WEBHOOK_ORPHAN_AFTER_MS - 1_000) } })
    await expect(webhooks.replayFailedDelivery({ orgId: orgA, deliveryId: delivery.id, actor })).resolves.toMatchObject({ ok: true, previousStatus: 'PENDING' })
    await eventually(() => prisma.webhookDelivery.findUnique({ where: { id: delivery.id } }), (item) => item?.status === 'SUCCESS')
  })

  const deliveryWith = async (key: string, data: object = {}) => {
    const delivery = await webhooks.createPendingDelivery({ endpointId, eventType: 'phase23c.test', idempotencyKey: `${key}-${orgA}`, payload: { ok: true } })
    return prisma.webhookDelivery.update({ where: { id: delivery.id }, data })
  }
  const enqueue = (id: string, options: object = {}) => queueService.addJob(QUEUE_NAMES.WEBHOOKS, WEBHOOK_QUEUE_JOB_NAMES.DISPATCH, { deliveryId: id }, { jobId: webhookDispatchJobId(id), ...options })
  const stateOf = (id: string, status: string) => eventually(() => prisma.webhookDelivery.findUnique({ where: { id } }), (item) => item?.status === status)
  const jobGone = (id: string) => eventually(() => queueService.getQueue(QUEUE_NAMES.WEBHOOKS).getJob(webhookDispatchJobId(id)), (job) => !job)
  const hits = (id: string) => received.filter((item) => item.id === id)

  it('an old job for a delivery already confirmed sends nothing and keeps the result', async () => {
    const { id } = await deliveryWith('confirmed', { status: 'SUCCESS', attempts: 1, lastAttemptAt: new Date() })
    await enqueue(id)
    await jobGone(id)
    expect(hits(id)).toHaveLength(0)
    expect(await prisma.webhookDelivery.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'SUCCESS', attempts: 1 })
  })

  it('two simultaneous requests: one is accepted and one delivery arrives', async () => {
    const { id } = await deliveryWith('double', { status: 'FAILED' })
    const results = await Promise.allSettled([1, 2].map(() => webhooks.replayFailedDelivery({ orgId: orgA, deliveryId: id, actor: operator })))
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1)
    await stateOf(id, 'SUCCESS')
    expect(hits(id)).toHaveLength(1)
  })

  it('does not replace a job that can still send', async () => {
    const { id } = await deliveryWith('delayed', { status: 'FAILED' })
    const job = await enqueue(id, { delay: 60_000 })
    await expect(webhooks.replayFailedDelivery({ orgId: orgA, deliveryId: id, actor: operator })).rejects.toMatchObject({ status: 409 })
    expect(await job.getState()).toBe('delayed')
    await job.remove()
    expect(hits(id)).toHaveLength(0)
  })

  it('losing the answer of the queue leaves the request pending, and the delivery still arrives once', async () => {
    const { id } = await deliveryWith('lost-answer', { status: 'FAILED' })
    const real = queueService.addJob.bind(queueService)
    const spy = jest.spyOn(queueService, 'addJob').mockImplementationOnce(async (...args: any[]) => { await (real as any)(...args); throw new Error('connection reset after command write') })
    await expect(webhooks.replayFailedDelivery({ orgId: orgA, deliveryId: id, actor: operator })).rejects.toThrow('connection reset')
    spy.mockRestore()
    await stateOf(id, 'SUCCESS')
    expect(hits(id)).toHaveLength(1)
  })

  it('a crash between sending and recording sends again with the same identifier: at least once, never a lost success', async () => {
    const { id } = await deliveryWith('crash')
    const spy = jest.spyOn(webhooks, 'recordSuccess').mockRejectedValueOnce(new Error('banco indisponível'))
    await enqueue(id, { attempts: 3, backoff: { type: 'fixed', delay: 50 } })
    await stateOf(id, 'SUCCESS')
    spy.mockRestore()
    expect(hits(id)).toHaveLength(2)
  })

  it('a late failure does not undo a success nor a newer request', async () => {
    const old = new Date(Date.now() - 60_000), { id } = await deliveryWith('late', { status: 'SUCCESS', lastAttemptAt: new Date() })
    const late = { deliveryId: id, attempts: 5, final: true, finishedAt: old }
    expect(await webhooks.recordFailure({ ...late, admittedAt: old })).toBe(false)
    expect(await webhooks.recordFailure(late)).toBe(false)
    await prisma.webhookDelivery.update({ where: { id }, data: { status: 'PENDING', lastAttemptAt: new Date() } })
    expect(await webhooks.recordFailure({ ...late, admittedAt: old })).toBe(false)
    expect(await webhooks.recordFailure(late)).toBe(false)
    expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING')
  })

  it('an address change confirmed before the admission is the one that counts', async () => {
    const { url } = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointId } }), { id } = await deliveryWith('address')
    await prisma.$transaction(async (tx) => {
      await tx.webhookEndpoint.update({ where: { id: endpointId }, data: { url: `${url}-novo` } })
      await enqueue(id)
      // O worker espera a alteração em andamento: nada sai antes de ela ser confirmada.
      await eventually(() => prisma.$queryRaw<Array<{ waiting: number }>>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%"WebhookEndpoint"%FOR SHARE%'`, ([row]) => row.waiting > 0)
      expect(hits(id)).toHaveLength(0)
    }, { timeout: 20_000 })
    await stateOf(id, 'SUCCESS')
    expect(hits(id)).toEqual([{ id, path: '/controlled-novo' }])
    await prisma.webhookEndpoint.update({ where: { id: endpointId }, data: { url } })
  })

  it('turning the address off during the call does not cancel it, and the real result is recorded', async () => {
    const { id } = await deliveryWith('during')
    let release!: () => void
    hold = new Promise((resolve) => { release = resolve })
    await enqueue(id)
    await eventually(async () => hits(id).length, (count) => count === 1)
    await prisma.webhookEndpoint.update({ where: { id: endpointId }, data: { active: false } })
    release()
    hold = null
    await stateOf(id, 'SUCCESS')
    await prisma.webhookEndpoint.update({ where: { id: endpointId }, data: { active: true } })
  })

  it('a late answer from the old address stays in the history but does not vouch for the new one', async () => {
    const settings = new OrganizationSettingsService(prisma)
    const webhookStatus = async () => (await settings.integrationStatus(orgA)).items.find((item: any) => item.key === 'webhooks')!
    const { url } = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    await prisma.webhookDelivery.deleteMany({ where: { endpointId } })
    const { id } = await deliveryWith('old-address')
    let release!: () => void
    hold = new Promise((resolve) => { release = resolve })
    await enqueue(id)
    await eventually(async () => hits(id).length, (count) => count === 1)
    await webhooks.updateEndpoint(orgA, endpointId, { url: 'https://93.184.216.34/novo' }, operator)
    release()
    hold = null
    const { lastAttemptAt } = (await stateOf(id, 'SUCCESS'))!
    const changed = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    expect(lastAttemptAt!.getTime()).toBeLessThan(changed.updatedAt.getTime())
    expect(await webhookStatus()).toMatchObject({ state: 'CONNECTED', verified: false, evidence: expect.anything() })
    // O endereço local não passa pela validação pública; a hora da troca é a que o serviço gravou.
    await prisma.webhookEndpoint.update({ where: { id: endpointId }, data: { url: `${url}-b`, updatedAt: changed.updatedAt } })
    const first = await deliveryWith('new-address')
    await enqueue(first.id)
    await stateOf(first.id, 'SUCCESS')
    expect(hits(first.id)).toEqual([{ id: first.id, path: '/controlled-b' }])
    expect(await webhookStatus()).toMatchObject({ state: 'CONNECTED', verified: true })
    await prisma.webhookEndpoint.update({ where: { id: endpointId }, data: { url } })
  })

  it('an address change that was already waiting when the sending was admitted still counts as later', async () => {
    const { id } = await deliveryWith('waiting-change')
    let admitted!: NonNullable<Awaited<ReturnType<typeof webhooks.admitDelivery>>>, change!: Promise<unknown>
    // A alteração chega primeiro e espera a empresa; o envio é admitido enquanto isso.
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgA} FOR UPDATE`
      change = webhooks.updateEndpoint(orgA, endpointId, { events: ['phase23c.test', 'outro'] }, operator)
      await eventually(() => prisma.$queryRaw<Array<{ waiting: number }>>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%"Organization"%FOR UPDATE%'`, ([row]) => row.waiting > 0)
      admitted = (await webhooks.admitDelivery(id))!
    }, { timeout: 20_000 })
    await change
    await webhooks.recordSuccess({ deliveryId: id, attempts: 1, admittedAt: admitted.admittedAt })
    const endpoint = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    expect(admitted.admittedAt.getTime()).toBeLessThanOrEqual(endpoint.updatedAt.getTime())
  })
})
