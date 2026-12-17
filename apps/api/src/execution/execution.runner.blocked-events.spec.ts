import { BLOCKED_EVENT_WINDOW_MS, ExecutionRunner } from './execution.runner'

/**
 * Lote 6 — o executor reavalia a cada 10 s as ações paradas. Antes, cada ciclo gravava um evento
 * por ação: em produção, 5 cobranças geraram cerca de 1 milhão de linhas na Timeline.
 */
function build() {
  const recordEvent = jest.fn(async (..._args: any[]) => undefined)
  const config = { getBlockedRecentCooldownMs: () => 60_000 }
  const runner = new ExecutionRunner({} as any, {} as any, config as any, {} as any, { recordEvent } as any, {} as any, {} as any, {} as any) as any
  const block = (entityId = 'charge-1', reason = 'feature_not_in_plan', status = 'blocked') =>
    runner.recordBlocked(
      { orgId: 'org-a', actionId: 'action-a', decisionId: 'decision-a', entityType: 'charge', entityId, priority: 'high', intent: 'i' },
      'exec-1', 'automatic', reason, status, { ruleId: 'decision-a' })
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

  it('`throttled` continua gravado sempre: o limite de tentativas depende dessas linhas', async () => {
    const { recordEvent, block } = build()
    await block('charge-1', 'retry_limit_reached', 'throttled')
    await block('charge-1', 'retry_limit_reached', 'throttled')
    expect(recordEvent).toHaveBeenCalledTimes(2)
  })

  it('se a gravação falha, o próximo ciclo tenta de novo', async () => {
    const { recordEvent, block } = build()
    recordEvent.mockRejectedValueOnce(new Error('db'))
    await expect(block()).rejects.toThrow('db')
    await block()
    expect(recordEvent).toHaveBeenCalledTimes(2)
  })
})
