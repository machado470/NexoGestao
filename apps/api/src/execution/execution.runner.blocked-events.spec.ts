import { BLOCKED_EVENT_WINDOW_MS, ExecutionRunner, countedEventSpacingMs } from './execution.runner'

/**
 * Lote 6 — o executor reavalia a cada 10 s as ações paradas. Antes, cada ciclo gravava um evento
 * por ação: em produção, 5 cobranças geraram cerca de 1 milhão de linhas na Timeline.
 */
function build() {
  const recordEvent = jest.fn(async (..._args: any[]) => undefined)
  const config = { getBlockedRecentCooldownMs: () => 60_000 }
  const runner = new ExecutionRunner({} as any, {} as any, config as any, {} as any, { recordEvent } as any, {} as any, {} as any, {} as any) as any
  runner.logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn(), debug: jest.fn() }
  const block = (entityId = 'charge-1', reason = 'feature_not_in_plan', status = 'blocked', policy = { maxRetries: 3, throttleWindowMs: 30 * 60_000 }) =>
    runner.recordBlocked(
      { orgId: 'org-a', actionId: 'action-a', decisionId: 'decision-a', entityType: 'charge', entityId, priority: 'high', intent: 'i' },
      'exec-1', 'automatic', reason, status, { ruleId: 'decision-a' }, 'EXECUTION_BLOCKED', 'corr-1', policy)
  return { runner, recordEvent, block }
}

describe('ExecutionRunner: bloqueios repetidos na Timeline', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-17T10:00:00Z') }))
  afterEach(() => jest.useRealTimers())

  it('grava o primeiro na hora e só um por janela, com a quantidade repetida', async () => {
    const { runner, recordEvent, block } = build()
    for (let cycle = 0; cycle < 360; cycle += 1) {
      await block()
      jest.advanceTimersByTime(10_000)
    }
    expect(recordEvent).toHaveBeenCalledTimes(1)
    expect(runner.blockedReasonCounters.get('feature_not_in_plan')).toBe(360)
    jest.setSystemTime(Date.parse('2026-12-17T10:00:00Z') + BLOCKED_EVENT_WINDOW_MS)
    await block()
    expect(recordEvent).toHaveBeenCalledTimes(2)
    expect(recordEvent.mock.calls[1][1]).toMatchObject({ reasonCode: 'feature_not_in_plan', metadata: { repeatedSinceLastEvent: 359 } })
  })

  it('outra entidade, outro motivo ou outro estado é fato novo', async () => {
    const { recordEvent, block } = build()
    await block()
    await block('charge-2')
    await block('charge-1', 'mode_manual_explicit_configuration')
    await block('charge-1', 'feature_not_in_plan', 'requires_confirmation')
    expect(recordEvent).toHaveBeenCalledTimes(4)
  })

  it.each([
    [{ maxRetries: 3, throttleWindowMs: 30 * 60_000 }],
    [{ maxRetries: 1, throttleWindowMs: 10 * 60_000 }],
    [{ maxRetries: 20, throttleWindowMs: 30 * 60_000 }],
    [{ maxRetries: 5, throttleWindowMs: 24 * 60 * 60_000 }],
  ])('`throttled` grava menos sem nunca afrouxar o limite de tentativas (%j)', async (policy) => {
    const { recordEvent, block } = build()
    const start = Date.now()
    const written: number[] = []
    const cycles = Math.ceil((policy.throttleWindowMs * 3) / 10_000)
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      const before = recordEvent.mock.calls.length
      await block('charge-1', 'retry_limit_reached', 'throttled', policy)
      if (recordEvent.mock.calls.length > before) written.push(Date.now())
      // A mesma conta que `countRecentFailures` faz, com o banco deste teste.
      if (Date.now() - start >= policy.throttleWindowMs) {
        expect(written.filter(at => at >= Date.now() - policy.throttleWindowMs).length).toBeGreaterThanOrEqual(policy.maxRetries)
      }
      jest.advanceTimersByTime(10_000)
    }
    expect(written.length).toBeLessThan(cycles / 4)
  })

  it('janela curta demais para espaçar grava sempre', () => {
    expect(countedEventSpacingMs({ maxRetries: 3, throttleWindowMs: 60_000 })).toBe(0)
  })

  it('contexto inválido também não grava a cada ciclo', async () => {
    const { runner, recordEvent } = build()
    Object.assign(runner.config, {
      getExecutionMode: async () => 'automatic',
      getPolicyConfig: async () => ({ maxRetries: 3, throttleWindowMs: 30 * 60_000 }),
    })
    runner.validateCandidateContext = async () => ({ valid: false, reason: 'service_order_not_found_for_org' })
    runner.countOperationalStatus = jest.fn()
    const candidate = { orgId: 'org-a', actionId: 'a', decisionId: 'd', entityType: 'serviceOrder', entityId: 's', priority: 'high', intent: 'i' }
    for (let cycle = 0; cycle < 8640; cycle += 1) {
      await expect(runner.processCandidate(candidate)).resolves.toBe('failed')
      jest.advanceTimersByTime(10_000)
    }
    expect(recordEvent.mock.calls.length).toBeGreaterThan(48 * 3)
    expect(recordEvent.mock.calls.length).toBeLessThan(250)
  })

  it('se a gravação falha, o próximo ciclo tenta de novo', async () => {
    const { recordEvent, block } = build()
    recordEvent.mockRejectedValueOnce(new Error('db'))
    await expect(block()).rejects.toThrow('db')
    await block()
    expect(recordEvent).toHaveBeenCalledTimes(2)
  })
})
