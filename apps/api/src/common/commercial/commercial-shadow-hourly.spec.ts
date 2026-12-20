import { commercialAccessDecision } from './commercial-access-decision'
import { getCommercialCatalog } from './commercial-catalog'
import { resolveEntitlements } from './commercial-entitlements'
import { evaluateI4Readiness } from './commercial-i4-readiness'
import { aggregateShadowSummaries } from './commercial-shadow-aggregate'
import { CommercialShadowRecorder, SHADOW_SUMMARY_EVERY, SHADOW_SUMMARY_INTERVAL_MS } from './commercial-shadow-recorder'
import { buildTrafficBaseline, type HttpRequestRecord } from './commercial-traffic-baseline'

/** Lote P, pré-condição 9: resumo da sombra por tempo (a cada hora, só se houve decisão). */
const HOUR = 3_600_000
const DAY = 24 * HOUR
const START = Date.parse('2026-12-01T12:00:00.000Z')
const catalog = getCommercialCatalog()
const legacy = (path: string) =>
  commercialAccessDecision({ method: 'GET', path, authenticated: true }, () => resolveEntitlements({
    catalog, planCode: 'FREE', planDisplayName: 'FREE', subscription: null, capabilities: {}, limits: {}, overrides: [],
    policy: { key: 'LEGACY_FULL_ACCESS', migrationKey: 'Lote P/teste', source: 'snapshot' },
  }), 'shadow')
const ROUTES: Record<string, string> = { gestao_servicos: '/service-orders', financeiro: '/finance/charges/stats', comercial_crm: '/service-quotes', estoque_produtos: '/commerce/products' }

function setup() {
  const recorder = new CommercialShadowRecorder()
  const lines: Array<Record<string, unknown>> = []
  jest.spyOn((recorder as unknown as { logger: { log: (l: string) => void } }).logger, 'log').mockImplementation((l: string) => void lines.push(JSON.parse(l)))
  const record = (module: string, n = 1) => {
    for (let i = 0; i < n; i += 1) recorder.record({ orgId: `org-${i}`, role: 'ADMIN', method: 'GET', path: ROUTES[module], decision: legacy(ROUTES[module]), stage: 'shadow' })
  }
  return { recorder, lines, record }
}

describe('Lote P: resumo da sombra por tempo', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(START)
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('intervalo de uma hora, fixo no código', () => {
    expect(SHADOW_SUMMARY_INTERVAL_MS).toBe(HOUR)
  })

  it('sem decisão registrada não liga relógio nem emite nada (em off o registrador nem é chamado)', () => {
    const { lines } = setup()
    expect(jest.getTimerCount()).toBe(0)
    jest.advanceTimersByTime(5 * HOUR)
    expect(lines).toEqual([])
  })

  it('emite resumo hourly a cada hora com decisões novas; hora sem decisão não emite', () => {
    const { lines, record } = setup()
    record('gestao_servicos', 10)
    expect(jest.getTimerCount()).toBe(1)
    jest.advanceTimersByTime(HOUR)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ event: 'commercial.shadow.summary', reason: 'hourly', seq: 1, protectedDecisions: 10, at: new Date(START + HOUR).toISOString() })
    expect(lines[0].byModule).toEqual({ gestao_servicos: { protected: 10, allowed: 0, wouldDeny: 0, denied: 0 } })
    jest.advanceTimersByTime(3 * HOUR)
    expect(lines).toHaveLength(1)
    record('financeiro', 2)
    jest.advanceTimersByTime(HOUR)
    expect(lines).toHaveLength(2)
    expect(lines[1]).toMatchObject({ reason: 'hourly', seq: 2, protectedDecisions: 12 })
    expect(jest.getTimerCount()).toBe(1)
  })

  it('não duplica relógio e convive com o resumo por contagem', () => {
    const { lines, record } = setup()
    record('gestao_servicos', SHADOW_SUMMARY_EVERY)
    expect(lines.map((line) => line.reason)).toEqual(['periodic'])
    expect(jest.getTimerCount()).toBe(1)
    jest.advanceTimersByTime(HOUR)
    expect(lines).toHaveLength(1)
  })

  it('encerramento desliga o relógio e emite o resumo final', () => {
    const { recorder, lines, record } = setup()
    record('comercial_crm', 3)
    recorder.onApplicationShutdown()
    expect(jest.getTimerCount()).toBe(0)
    expect(lines.map((line) => line.reason)).toEqual(['shutdown'])
    jest.advanceTimersByTime(2 * HOUR)
    expect(lines).toHaveLength(1)
  })

  it('regressão (Codex #1349): menos de 500 decisões na janela ainda dão resumos e passam em duração e cobertura', () => {
    const { lines, record } = setup()
    const http: HttpRequestRecord[] = []
    let decisions = 0
    // Tráfego de D0 a D7 (a última sessão depois de 7 × 24 h do início, como no §5.1 do Lote P).
    for (let day = 0; day <= 7; day += 1) {
      for (const module of Object.keys(ROUTES)) {
        const n = module === 'estoque_produtos' ? 8 : 15
        for (let i = 0; i < n; i += 1) http.push({ at: Date.now() + i * 1000, method: 'GET', path: ROUTES[module], status: 200, latencyMs: 20, authenticated: true })
        record(module, n)
        decisions += n
      }
      jest.advanceTimersByTime(DAY)
    }
    jest.advanceTimersByTime(HOUR)
    expect(decisions).toBeLessThan(SHADOW_SUMMARY_EVERY)
    expect(lines.length).toBeGreaterThanOrEqual(7)
    expect(lines.every((line) => line.reason === 'hourly')).toBe(true)

    const shadow = aggregateShadowSummaries(lines, { stage: 'shadow' })
    expect(shadow.spanDays).toBeGreaterThanOrEqual(7)
    expect(shadow.totals.protectedDecisions).toBe(decisions)
    const baseline = buildTrafficBaseline(Array.from({ length: 400 }, (_, i) => ({ at: START - 8 * DAY + i * 60_000, method: 'GET', path: '/service-orders', status: 200, latencyMs: 20, authenticated: true })))
    const result = evaluateI4Readiness({ shadow, candidate: buildTrafficBaseline(http), baseline })
    expect(result.failures).not.toEqual(expect.arrayContaining(['etapa_1']))
    expect(result.failures).not.toContain('duracao')
    expect(result.failures).not.toContain('resumos_com_modulo')
    expect(result.failures).not.toContain('cobertura_do_trafego')
    expect(result.failures).not.toContain('alcance_da_guarda')
    expect(result.failures).not.toContain('decisoes_protegidas')
  })
})
