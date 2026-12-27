import { ExecutionRunner } from './execution.runner'
import { BLOCKED_EVENT_WINDOW_MS, countedEventSpacingMs, nextRepetition, type RepetitionState } from './execution.diagnostics'

/**
 * Lote 6 / TL-03 — o executor reavalia a cada 10 s as ações paradas. Antes, cada ciclo gravava um evento por ação:
 * em produção, 5 cobranças geraram mais de 1 milhão de linhas. Aqui, a regra pura; a persistência, a concorrência e
 * o reinício são provados em test/integration/execution-diagnostics-postgres.integration.spec.ts.
 */
const POLICY = { maxRetries: 3, throttleWindowMs: 30 * 60_000 }

/** Repete a mesma ocorrência a cada 10 s e devolve os instantes gravados. */
function simulate(cycles: number, counted: boolean, policy = POLICY) {
  const written: Array<{ at: number; repeated: number }> = []
  let state: RepetitionState | null = null
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    const now = cycle * 10_000
    const next = nextRepetition(state, now, 1, counted, policy)
    if (next.record) written.push({ at: now, repeated: next.repeated })
    state = next
  }
  return written
}

describe('Bloqueios repetidos na Timeline: regra', () => {
  it('grava o primeiro na hora e só um por janela, com a quantidade repetida', () => {
    expect(simulate(361, false)).toEqual([{ at: 0, repeated: 0 }, { at: BLOCKED_EVENT_WINDOW_MS, repeated: 359 }])
  })

  it('ação parada há dias passa a gravar a cada 12 h, e sempre há registro nas últimas 24 h', () => {
    const hour = 3_600_000
    const at = simulate(7 * 24 * 360, false).map((w) => w.at)
    expect(at.slice(0, 5)).toEqual([0, hour, 2 * hour, 3 * hour, 15 * hour])
    expect(at.length).toBeLessThanOrEqual(18)
    // Também quando a empresa só é reavaliada de hora em hora, com atraso.
    let state: RepetitionState | null = null
    let records = 0
    for (let i = 0; i < 7 * 24; i += 1) { const next = nextRepetition(state, i * (hour + 60_000), 1, false, POLICY); if (next.record) records += 1; state = next }
    expect(records).toBeLessThanOrEqual(18)
  })

  it('repetições somadas na memória entram na conta uma única vez', () => {
    const first = nextRepetition(null, 0, 1, false, POLICY)
    const flushed = nextRepetition(first, 300_000, 30, false, POLICY)
    expect(flushed).toMatchObject({ record: false, suppressed: 30 })
    expect(nextRepetition(flushed, BLOCKED_EVENT_WINDOW_MS, 5, false, POLICY)).toMatchObject({ record: true, repeated: 34, suppressed: 0 })
  })

  it.each([
    [{ maxRetries: 3, throttleWindowMs: 30 * 60_000 }],
    [{ maxRetries: 1, throttleWindowMs: 10 * 60_000 }],
    [{ maxRetries: 20, throttleWindowMs: 30 * 60_000 }],
    [{ maxRetries: 5, throttleWindowMs: 24 * 60 * 60_000 }],
  ])('`throttled` e `failed` gravam menos sem nunca afrouxar o limite de tentativas (%j)', (policy) => {
    const cycles = Math.ceil((policy.throttleWindowMs * 3) / 10_000)
    const written = simulate(cycles, true, policy).map((w) => w.at)
    for (let now = policy.throttleWindowMs; now < cycles * 10_000; now += 10_000) {
      // A mesma conta que `countRecentFailures` faz.
      expect(written.filter((at) => at <= now && at >= now - policy.throttleWindowMs).length).toBeGreaterThanOrEqual(policy.maxRetries)
    }
    expect(written.length).toBeLessThan(cycles / 4)
  })

  it('parou e voltou: a sequência inicial é gravada de novo', () => {
    let state: RepetitionState | null = null
    for (let i = 0; i < 4; i += 1) state = nextRepetition(state, i * 10_000, 1, true, POLICY)
    expect(state!.recorded).toBe(3)
    expect(nextRepetition(state, 5 * 60 * 60_000, 1, true, POLICY)).toMatchObject({ record: true, recorded: 1 })
  })

  it('janela curta demais para espaçar grava sempre', () => {
    expect(countedEventSpacingMs({ maxRetries: 3, throttleWindowMs: 60_000 })).toBe(0)
  })
})

describe('ExecutionRunner: o que chega ao registro de repetições', () => {
  const candidate = { orgId: 'org-a', actionId: 'a', decisionId: 'd', entityType: 'serviceOrder', entityId: 's', priority: 'high', intent: 'i' }
  function build(record: jest.Mock) {
    const config = { getBlockedRecentCooldownMs: () => 60_000, getExecutionMode: async () => 'manual', getPolicyConfig: async () => POLICY }
    const runner = new ExecutionRunner({} as any, {} as any, config as any, {} as any, {} as any, { increment: jest.fn() } as any, {} as any, {} as any, { record } as any) as any
    runner.logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn(), debug: jest.fn() }
    return runner
  }

  it('contexto inválido conta para o limite de tentativas e só vai para o log quando gravado', async () => {
    const record = jest.fn().mockResolvedValueOnce(true).mockResolvedValue(false)
    const runner = build(record)
    runner.validateCandidateContext = async () => ({ valid: false, reason: 'service_order_not_found_for_org' })
    for (let i = 0; i < 3; i += 1) await expect(runner.processCandidate(candidate)).resolves.toBe('failed')
    expect(record.mock.calls[0][0]).toMatchObject({ status: 'failed', reason: 'invalid_execution_context:service_order_not_found_for_org', payload: { eventType: 'EXECUTION_FAILED', status: 'failed' } })
    expect(runner.logger.error).toHaveBeenCalledTimes(1)
  })

  it('falha ao gravar o bloqueio não é escondida', async () => {
    const runner = build(jest.fn().mockRejectedValue(new Error('db')))
    runner.validateCandidateContext = async () => ({ valid: true, customerId: null })
    await expect(runner.processCandidate(candidate)).rejects.toThrow('db')
  })
})

describe('ExecutionRunner: políticas de envio automático', () => {
  it.each([
    ['action-send-whatsapp-payment-link', { allowWhatsAppAuto: false }, 'policy_whatsapp_automatic_disabled'],
    ['action-send-overdue-charge-reminder', { allowOverdueReminderAuto: false }, 'policy_overdue_reminder_automatic_disabled'],
  ])('%s não executa com a política desligada', async (actionId, policy, reason) => {
    const record = jest.fn().mockResolvedValue(true)
    const config = { getBlockedRecentCooldownMs: () => 60_000, getExecutionMode: async () => 'automatic', getPolicyConfig: async () => ({ ...POLICY, allowWhatsAppAuto: true, allowOverdueReminderAuto: true, ...policy }) }
    const runner = new ExecutionRunner({} as any, {} as any, config as any, {} as any, {} as any, { increment: jest.fn() } as any, {} as any, {} as any, { record } as any) as any
    runner.validateCandidateContext = async () => ({ valid: true, customerId: 'c' })
    await expect(runner.processCandidate({ orgId: 'o', actionId, decisionId: 'd', entityType: 'charge', entityId: 'e', priority: 'high', intent: 'i' })).resolves.toBe('blocked')
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ reason, status: 'blocked' }))
  })
})
