import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'crypto'
import { ExecutionDiagnosticsService, type DiagnosticInput } from '../../src/execution/execution.diagnostics'
import { ExecutionEventsService } from '../../src/execution/execution.events'
import { TimelineService } from '../../src/timeline/timeline.service'
import { describeRealIntegration } from './infra-guards'

/** TL-03 — repetições do executor com PostgreSQL real: réplicas, reinício, falha de gravação e limite de tentativas. */
describeRealIntegration('Repetições do executor (PostgreSQL)', () => {
  jest.setTimeout(60_000)
  const [a, b] = [new PrismaClient(), new PrismaClient()]
  const [orgId, otherOrg] = [randomUUID(), randomUUID()]
  const policy = { maxRetries: 3, throttleWindowMs: 30 * 60_000 }
  const webhooks: string[] = []

  /** Uma instância nova é uma réplica, ou a API depois de reiniciar: nada em memória. */
  function replica(prisma: PrismaClient) {
    const timeline = new TimelineService(prisma as any, {} as any, { dispatchTimelineEvent: async (e: any) => { webhooks.push(e.timelineEventId) } } as any)
    const events = new ExecutionEventsService(prisma as any, timeline)
    return { events, diagnostics: new ExecutionDiagnosticsService(prisma as any, events) }
  }

  function input(actionId: string, extra: Partial<DiagnosticInput> = {}, org = orgId): DiagnosticInput {
    const status = extra.status ?? 'blocked'
    const reason = extra.reason ?? 'feature_not_in_plan'
    const executionKey = extra.executionKey ?? `key-${actionId}`
    return {
      candidate: { orgId: org, actionId, decisionId: 'd', entityType: 'charge', entityId: 'e', priority: 'high', intent: 'i' } as any,
      executionKey, mode: 'automatic', reason, status, policy,
      payload: {
        eventType: status === 'throttled' ? 'EXECUTION_THROTTLED' : status === 'failed' ? 'EXECUTION_FAILED' : 'EXECUTION_BLOCKED',
        actionId, decisionId: 'd', executionKey, entityType: 'charge', entityId: 'e', status, mode: 'automatic',
        reasonCode: reason, timestamp: new Date().toISOString(), metadata: { origem: 'teste' },
      } as any,
      ...extra,
    }
  }
  const eventsOf = (actionId: string, org = orgId) =>
    a.timelineEvent.findMany({ where: { orgId: org, metadata: { path: ['actionId'], equals: actionId } }, orderBy: { createdAt: 'asc' } })
  const stateOf = (actionId: string) => a.executionDiagnostic.findFirstOrThrow({ where: { orgId, actionId } })
  /** Faz a janela vencer, como se o tempo tivesse passado. */
  const expireWindow = (actionId: string) =>
    a.$executeRaw`UPDATE "ExecutionDiagnostic" SET "nextRecordAt" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE "orgId" = ${orgId} AND "actionId" = ${actionId}`

  beforeAll(async () => {
    for (const id of [orgId, otherOrg]) await a.organization.create({ data: { id, name: 'Repetições', slug: `rep-${id}` } })
  })
  afterAll(async () => {
    await a.timelineEvent.deleteMany({ where: { orgId: { in: [orgId, otherOrg] } } })
    await a.organization.deleteMany({ where: { id: { in: [orgId, otherOrg] } } })
    expect(await a.executionDiagnostic.count({ where: { orgId: { in: [orgId, otherOrg] } } })).toBe(0)
    await Promise.all([a.$disconnect(), b.$disconnect()])
  })

  it('várias réplicas ao mesmo tempo gravam um só evento e nenhuma ocorrência se perde', async () => {
    const results = await Promise.all(Array.from({ length: 16 }, (_, i) => replica(i % 2 ? a : b).diagnostics.record(input('réplicas'))))
    expect(results.filter(Boolean)).toHaveLength(1)
    const events = await eventsOf('réplicas')
    expect(events).toHaveLength(1)
    expect(webhooks.filter((id) => id === events[0].id)).toHaveLength(1)
    expect(await stateOf('réplicas')).toMatchObject({ occurrences: 16, suppressed: 15 })
  })

  it('reiniciar a API não repete o evento; vencida a janela, o próximo diz quantas houve', async () => {
    for (let restart = 0; restart < 5; restart += 1) await replica(a).diagnostics.record(input('reinício'))
    expect(await eventsOf('reinício')).toHaveLength(1)
    const { firstAt } = await stateOf('reinício')
    await expireWindow('reinício')
    await expect(replica(b).diagnostics.record(input('reinício'))).resolves.toBe(true)
    const events = await eventsOf('reinício')
    expect(events).toHaveLength(2)
    expect((events[1].metadata as any).metadata).toEqual({
      origem: 'teste', repeatedSinceLastEvent: 4, occurrences: 6, firstOccurrenceAt: firstAt.toISOString(),
    })
  })

  it('datas guardadas não dependem do fuso da sessão', async () => {
    await replica(a).diagnostics.record(input('fuso'))
    const state = await stateOf('fuso')
    expect(Math.abs(state.lastAt.getTime() - Date.now())).toBeLessThan(60_000)
    expect(state.nextRecordAt.getTime() - state.lastRecordedAt.getTime()).toBe(60 * 60_000)
  })

  it('outro motivo, outra ação, outro modo e outra empresa não são repetição', async () => {
    const { diagnostics } = replica(a)
    await expect(diagnostics.record(input('distintos'))).resolves.toBe(true)
    await expect(diagnostics.record(input('distintos', { reason: 'missing_customer_phone' }))).resolves.toBe(true)
    await expect(diagnostics.record(input('distintos', { mode: 'manual' }))).resolves.toBe(true)
    await expect(diagnostics.record(input('distintos-2'))).resolves.toBe(true)
    await expect(diagnostics.record(input('distintos', {}, otherOrg))).resolves.toBe(true)
    await expect(diagnostics.record(input('distintos'))).resolves.toBe(false)
    expect(await eventsOf('distintos', otherOrg)).toHaveLength(1)
  })

  it('falha ao gravar o evento desfaz tudo e a tentativa seguinte grava', async () => {
    const { events, diagnostics } = replica(a)
    const spy = jest.spyOn(events, 'recordEventInTransaction').mockRejectedValueOnce(new Error('disco cheio'))
    await expect(diagnostics.record(input('falha'))).rejects.toThrow('disco cheio')
    expect(await a.executionDiagnostic.count({ where: { orgId, actionId: 'falha' } })).toBe(0)
    await expect(diagnostics.record(input('falha'))).resolves.toBe(true)
    expect(await eventsOf('falha')).toHaveLength(1)
    spy.mockRestore()
  })

  it('a tabela fica do tamanho do que está parado agora: estado ocioso sai, o ativo e os eventos ficam', async () => {
    for (const id of ['ocioso', 'ativo', 'janela-longa']) await replica(a).diagnostics.record(input(id))
    await a.$executeRaw`UPDATE "ExecutionDiagnostic" SET "lastAt" = "lastAt" - interval '8 days', "nextRecordAt" = "nextRecordAt" - interval '8 days' WHERE "orgId" = ${orgId} AND "actionId" = 'ocioso'`
    // Política com janela maior que o prazo: ainda conta para o limite de tentativas.
    await a.$executeRaw`UPDATE "ExecutionDiagnostic" SET "lastAt" = "lastAt" - interval '8 days', "nextRecordAt" = "nextRecordAt" + interval '1 day' WHERE "orgId" = ${orgId} AND "actionId" = 'janela-longa'`
    const { diagnostics } = replica(b)
    expect(await diagnostics.pruneIdle()).toBeGreaterThanOrEqual(1)
    expect(await diagnostics.pruneIdle()).toBe(0)
    const left = await a.executionDiagnostic.findMany({ where: { orgId, actionId: { in: ['ocioso', 'ativo', 'janela-longa'] } }, select: { actionId: true } })
    expect(left.map((row) => row.actionId).sort()).toEqual(['ativo', 'janela-longa'])
    expect(await eventsOf('ocioso')).toHaveLength(1)
    await expect(replica(a).diagnostics.record(input('ocioso'))).resolves.toBe(true)
  })

  it('falhas repetidas alcançam o limite de tentativas, mesmo com uma réplica nova a cada vez', async () => {
    const failed = input('limite', { status: 'failed', reason: 'invalid_execution_context' })
    for (let i = 0; i < 10; i += 1) await replica(i % 2 ? a : b).diagnostics.record(failed)
    const { events } = replica(a)
    const failures = await events.countRecentFailures({ orgId, executionKey: failed.executionKey, withinMs: policy.throttleWindowMs })
    expect(failures).toBe(policy.maxRetries)
    // Outra executionKey tem as próprias linhas: uma não consome nem esconde as tentativas da outra.
    const other = { ...failed, executionKey: 'outra', payload: { ...failed.payload, executionKey: 'outra' } }
    await expect(replica(a).diagnostics.record(other)).resolves.toBe(true)
    expect(await events.countRecentFailures({ orgId, executionKey: 'outra', withinMs: policy.throttleWindowMs })).toBe(1)
  })
})
