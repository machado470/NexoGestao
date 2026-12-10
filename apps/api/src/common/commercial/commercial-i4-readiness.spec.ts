import { commercialAccessDecision } from './commercial-access-decision'
import { getCommercialCatalog } from './commercial-catalog'
import { resolveEntitlements } from './commercial-entitlements'
import { I4_ACCEPTANCE, evaluateI4Readiness } from './commercial-i4-readiness'
import { pseudonymizeOrg, sanitizeLogLine, sanitizeLogText } from './commercial-log-export'
import { aggregateShadowSummaries, parseShadowLogLines } from './commercial-shadow-aggregate'
import { CommercialShadowRecorder } from './commercial-shadow-recorder'
import { buildTrafficBaseline, latencyStats, normalizeRequestPath, parseHttpRequestLines, requestArea, toRecord, type HttpRequestRecord } from './commercial-traffic-baseline'

/** Lote O — linha de base, exportação segura e critérios objetivos da I-4. */
const DAY = 86_400_000
const START = Date.parse('2026-12-01T00:00:00.000Z')
const ORG = '3f0c1a2b-1111-4222-8333-444455556666'
const USER = '9a9a9a9a-1111-4222-8333-444455556666'

const railwayLine = (route: string, status: number, latencyMs: number, at: number) =>
  JSON.stringify({
    timestamp: new Date(at).toISOString(),
    attributes: [
      { key: 'level', value: '"info"' },
      { key: 'event', value: '"http_request"' },
      { key: 'orgId', value: JSON.stringify(ORG) },
      { key: 'userId', value: JSON.stringify(USER) },
      { key: 'ip', value: '"203.0.113.7"' },
      { key: 'userAgent', value: '"Mozilla/5.0"' },
      { key: 'requestId', value: '"req-1"' },
      { key: 'route', value: JSON.stringify(route) },
      { key: 'status', value: String(status) },
      { key: 'latencyMs', value: String(latencyMs) },
    ],
  })

describe('Lote O: linha de base de tráfego (logs http_request)', () => {
  it('normaliza a rota: sem /v1, sem query, ids trocados por :id', () => {
    expect(normalizeRequestPath(`/v1/service-orders/${ORG}?token=abc#x`)).toBe('/service-orders/:id')
    expect(normalizeRequestPath('/v1/finance/charges/123/remind')).toBe('/finance/charges/:id/remind')
    expect(normalizeRequestPath('/v1/customers/clh3k2j4h5g6f7d8s9a0q1w2')).toBe('/customers/:id')
    expect(normalizeRequestPath('/v1/health/readiness')).toBe('/health/readiness')
    expect(requestArea('/health/readiness')).toBe('health')
    expect(requestArea('/finance/charges/stats')).toBe('financeiro')
    expect(requestArea('/customers')).toBe('core')
    expect(requestArea('/nao-existe')).toBe('unclassified')
  })

  it('lê os três formatos (JSON puro, Railway com attributes, linha do Nest) e descarta identificadores', () => {
    const text = [
      railwayLine(`GET /v1/finance/charges/${ORG}`, 200, 30, START),
      JSON.stringify({ event: 'http_request', orgId: ORG, userId: USER, ip: '203.0.113.7', route: 'GET /v1/customers?page=2', status: 200, latencyMs: 12 }),
      `[Nest] 1 - LOG ${JSON.stringify({ event: 'http_request', route: 'POST /v1/service-orders', status: 201, latencyMs: 40 })}`,
      'linha qualquer sem evento',
      JSON.stringify({ event: 'http_request', route: 'GET /v1/x', status: 'abc', latencyMs: 1 }),
    ].join('\n')
    const records = parseHttpRequestLines(text)
    expect(records).toEqual([
      { at: START, method: 'GET', path: '/finance/charges/:id', status: 200, latencyMs: 30, authenticated: true },
      { at: null, method: 'GET', path: '/customers', status: 200, latencyMs: 12, authenticated: true },
      { at: null, method: 'POST', path: '/service-orders', status: 201, latencyMs: 40, authenticated: null },
    ])
    expect(JSON.stringify(records)).not.toMatch(/3f0c1a2b|9a9a9a9a|203\.0\.113|Mozilla/)
    expect(toRecord({ event: 'outro' })).toBeNull()
  })

  it('percentis, saúde separada, áreas, sucessos por área e janela', () => {
    expect(latencyStats([5, 1, 3, 2, 4])).toEqual({ count: 5, p50: 3, p95: 5, p99: 5, max: 5 })
    expect(latencyStats([])).toEqual({ count: 0, p50: null, p95: null, p99: null, max: null })
    const records: HttpRequestRecord[] = [
      { at: START, method: 'GET', path: '/health/readiness', status: 200, latencyMs: 10, authenticated: null },
      { at: START + 1000, method: 'GET', path: '/finance/charges/stats', status: 200, latencyMs: 20, authenticated: true },
      { at: START + DAY, method: 'GET', path: '/finance/charges/stats', status: 401, latencyMs: 2, authenticated: null },
      { at: START + DAY, method: 'GET', path: '/customers', status: 500, latencyMs: 90, authenticated: true },
      { at: START + 3 * DAY, method: 'GET', path: '/service-orders', status: 200, latencyMs: 30, authenticated: true },
    ]
    const baseline = buildTrafficBaseline(records)
    expect(baseline).toMatchObject({
      requests: 5,
      spanDays: 3,
      perDay: { '2026-12-01': 1, '2026-12-02': 2, '2026-12-04': 1 },
      status: { '2xx': 3, '3xx': 0, '4xx': 1, '5xx': 1 },
      health: { count: 1 },
      overall: { count: 4 },
      guarded: { count: 3, p50: 20, max: 30 },
      successByArea: { financeiro: 1, gestao_servicos: 1 },
    })
    expect(Object.keys(baseline.byArea)).toEqual(['core', 'financeiro', 'gestao_servicos'])
    expect(buildTrafficBaseline(records, { from: START + DAY, to: START + 2 * DAY }).requests).toBe(2)
  })

  it('Codex #1347: rota pública (sem userId) não conta como tráfego da guarda; vai para publicByArea', () => {
    const webhook = JSON.stringify({ event: 'http_request', userId: null, orgId: null, route: 'POST /v1/whatsapp/webhooks/meta', status: 200, latencyMs: 5 })
    const [record] = parseHttpRequestLines(webhook)
    expect(record.authenticated).toBe(false)
    expect(requestArea(record.path)).not.toBe('core')
    const baseline = buildTrafficBaseline([record, { ...record, authenticated: true }])
    expect(baseline.guarded.count).toBe(1)
    expect(baseline.publicByArea).toEqual({ [requestArea(record.path)]: 1 })
    expect(Object.values(baseline.successByArea).reduce((a, b) => a + b, 0)).toBe(1)
    expect(toRecord({ event: 'http_request', route: 'GET /x', status: 200, latencyMs: 1, userId: '' })?.authenticated).toBe(false)
    expect(toRecord({ event: 'http_request', route: 'GET /x', status: 200, latencyMs: 1, authenticated: true })?.authenticated).toBe(true)
  })

  it('Codex #1347: exportação grande (150 mil registros) não estoura a pilha e mantém a janela', () => {
    const many: HttpRequestRecord[] = Array.from({ length: 150_000 }, (_, i) => ({ at: START + (i % 1000) * 1000, method: 'GET', path: '/service-orders', status: 200, latencyMs: 10, authenticated: true }))
    const baseline = buildTrafficBaseline(many)
    expect(baseline.requests).toBe(150_000)
    expect(baseline.firstAt).toBe(new Date(START).toISOString())
    expect(baseline.lastAt).toBe(new Date(START + 999_000).toISOString())
  })
})

describe('Lote O: exportação segura dos logs', () => {
  const SALT = 'sal-de-teste-123'

  it('http_request vira só {event, timestamp, route normalizada, status, latencyMs}', () => {
    expect(sanitizeLogLine(railwayLine(`GET /v1/service-orders/${ORG}?q=1`, 200, 33, START), SALT)).toEqual({
      event: 'http_request', timestamp: new Date(START).toISOString(), route: 'GET /service-orders/:id', status: 200, latencyMs: 33, authenticated: true,
    })
  })

  it('evento do modo sombra: organização pseudonimizada (estável com o mesmo sal), rota modelo; o resto descartado', () => {
    const line = JSON.stringify({ event: 'commercial.shadow.would_deny', orgId: ORG, role: 'ADMIN', route: 'GET /finance/charges/stats', area: 'financeiro', missing: ['financeiro'], mode: 'shadow', instance: 'abcd1234', stage: 'shadow', email: 'x@y.z' })
    const safe = sanitizeLogLine(`[Nest] 1 - WARN [CommercialShadow] ${line}`, SALT) as Record<string, unknown>
    expect(safe.orgId).toBe(pseudonymizeOrg(ORG, SALT))
    expect(safe.orgId).toMatch(/^org_[0-9a-f]{12}$/)
    expect(pseudonymizeOrg(ORG, 'outro-sal-123')).not.toBe(safe.orgId)
    expect(safe).not.toHaveProperty('email')
    expect(JSON.stringify(safe)).not.toContain(ORG)
    // O agregador segue lendo a linha segura.
    expect(parseShadowLogLines(JSON.stringify(safe))).toHaveLength(1)
  })

  it('Codex #1347: resumo da sombra vindo em attributes (message vazia) é mantido na exportação', () => {
    const summary = { event: 'commercial.shadow.summary', instance: 'abcd1234', stage: 'shadow', seq: 2, protectedDecisions: 4, byModule: { financeiro: { protected: 4, allowed: 0, wouldDeny: 0, denied: 0 } } }
    const line = JSON.stringify({ timestamp: new Date(START).toISOString(), message: '', attributes: Object.entries(summary).map(([key, value]) => ({ key, value: JSON.stringify(value) })) })
    expect(sanitizeLogLine(line, SALT)).toEqual(summary)
  })

  it('descarta qualquer outra linha e exige sal', () => {
    const text = ['[Nest] 1 - LOG [ExecutionRunner] {"event":"execution_runner_cycle","orgId":"x"}', '', 'Starting Container', railwayLine('GET /v1/customers', 200, 5, START)].join('\n')
    expect(sanitizeLogText(text, SALT)).toMatchObject({ read: 3, kept: 1 })
    expect(() => sanitizeLogLine('x', '')).toThrow(/sal/)
    expect(() => sanitizeLogLine('x', 'curto')).toThrow(/sal/)
  })
})

describe('Lote O: critérios objetivos da I-4', () => {
  const catalog = getCommercialCatalog()
  const legacy = (path: string) =>
    commercialAccessDecision({ method: 'GET', path, authenticated: true }, () => resolveEntitlements({
      catalog, planCode: 'FREE', planDisplayName: 'FREE', subscription: null, capabilities: {}, limits: {}, overrides: [],
      policy: { key: 'LEGACY_FULL_ACCESS', migrationKey: 'Lote O/teste', source: 'snapshot' },
    }), 'shadow')
  const ROUTES: Record<string, string> = { gestao_servicos: '/service-orders', financeiro: '/finance/charges/stats', comercial_crm: '/service-quotes', estoque_produtos: '/commerce/products' }

  /** Janela sintética: `days` dias, `perDay` requisições por módulo, latência `latency(i)`; resumos reais do registrador. */
  function window(options: { days?: number; perDay?: number; modules?: string[]; latency?: (i: number) => number; skipRecorder?: string[]; extraHttp?: HttpRequestRecord[] } = {}) {
    const { days = 8, perDay = 15, modules = Object.keys(ROUTES), latency = () => 20, skipRecorder = [], extraHttp = [] } = options
    const lines: unknown[] = []
    const http: HttpRequestRecord[] = []
    const recorder = new CommercialShadowRecorder()
    jest.spyOn((recorder as unknown as { logger: { log: (l: string) => void } }).logger, 'log').mockImplementation((l: string) => void lines.push(JSON.parse(l)))
    let i = 0
    for (let day = 0; day < days; day += 1) {
      for (const module of modules) {
        for (let n = 0; n < perDay; n += 1) {
          http.push({ at: START + day * DAY + n * 1000, method: 'GET', path: ROUTES[module], status: 200, latencyMs: latency(i++), authenticated: true })
          if (!skipRecorder.includes(module)) recorder.record({ orgId: `org-${n}`, role: 'ADMIN', method: 'GET', path: ROUTES[module], decision: legacy(ROUTES[module]), stage: 'shadow' })
        }
      }
    }
    const summary = { ...recorder.summary(), startedAt: new Date(START).toISOString(), at: new Date(START + days * DAY).toISOString() }
    return { shadow: aggregateShadowSummaries([...lines, summary], { stage: 'shadow' }), candidate: buildTrafficBaseline([...http, ...extraHttp]) }
  }
  const baseline = (latency = 20) => buildTrafficBaseline(Array.from({ length: 400 }, (_, i) => ({ at: START - 8 * DAY + i * 60_000, method: 'GET', path: '/service-orders', status: 200, latencyMs: latency, authenticated: true })))

  it('janela completa (8 dias, 4 módulos, latência igual) é aceita', () => {
    const { shadow, candidate } = window()
    const result = evaluateI4Readiness({ shadow, candidate, baseline: baseline() })
    expect(result.failures).toEqual([])
    expect(result.accepted).toBe(true)
  })

  it('tráfego insuficiente, poucos dias ou módulo obrigatório ausente reprovam', () => {
    const low = window({ perDay: 2 })
    expect(evaluateI4Readiness({ ...low, baseline: baseline() }).failures).toEqual(expect.arrayContaining(['decisoes_protegidas', 'modulo_comercial_crm', 'amostra_de_latencia']))
    const short = window({ days: 4, perDay: 30 })
    expect(evaluateI4Readiness({ ...short, baseline: baseline() }).failures).toEqual(expect.arrayContaining(['duracao', 'dias_com_trafego', 'etapa_1']))
    const noCrm = window({ modules: ['gestao_servicos', 'financeiro', 'estoque_produtos'], perDay: 20 })
    expect(evaluateI4Readiness({ ...noCrm, baseline: baseline() }).failures).toEqual(expect.arrayContaining(['modulo_comercial_crm', 'modulos_cobertos']))
  })

  it('tráfego de módulo sem decisão da guarda reprova a cobertura e o alcance', () => {
    const { shadow, candidate } = window({ skipRecorder: ['estoque_produtos', 'comercial_crm'] })
    const failures = evaluateI4Readiness({ shadow, candidate, baseline: baseline() }).failures
    expect(failures).toEqual(expect.arrayContaining(['cobertura_do_trafego', 'alcance_da_guarda']))
  })

  it('Codex #1347: tráfego de webhook público (área de módulo, sem sessão) não reprova cobertura nem alcance', () => {
    const webhooks: HttpRequestRecord[] = Array.from({ length: 600 }, (_, i) => ({ at: START + i * 60_000, method: 'POST', path: '/whatsapp/webhooks/:id', status: 200, latencyMs: 5, authenticated: false }))
    const { shadow, candidate } = window({ extraHttp: webhooks })
    expect(Object.values(candidate.publicByArea)).toEqual([600])
    expect(evaluateI4Readiness({ shadow, candidate, baseline: baseline() }).failures).toEqual([])
  })

  it('latência: p95 acima do limite (o maior entre 25 ms e 20%) reprova; dentro do limite aceita', () => {
    const slow = window({ latency: (i) => (i % 10 === 0 ? 200 : 20) })
    expect(evaluateI4Readiness({ ...slow, baseline: baseline() }).failures).toEqual(expect.arrayContaining(['latencia_p95', 'latencia_p99']))
    const fine = window({ latency: () => 40 })
    expect(evaluateI4Readiness({ ...fine, baseline: baseline(20) }).failures).toEqual([])
    const borderline = window({ latency: () => 46 })
    expect(evaluateI4Readiness({ ...borderline, baseline: baseline(20) }).failures).toEqual(['latencia_p95'])
  })

  it('erros 5xx acima da linha de base, linha de base ausente ou resumos sem byModule reprovam', () => {
    const { shadow, candidate } = window()
    const errors = { ...candidate, status: { ...candidate.status, '5xx': 20 } }
    expect(evaluateI4Readiness({ shadow, candidate: errors, baseline: baseline() }).failures).toContain('erros_5xx')
    expect(evaluateI4Readiness({ shadow, candidate, baseline: null }).failures).toContain('linha_de_base')
    expect(evaluateI4Readiness({ shadow, candidate: null, baseline: baseline() }).failures).toEqual(expect.arrayContaining(['trafego_da_janela', 'linha_de_base']))
    const old = { ...shadow, summaries: { ...shadow.summaries, withoutByModule: 1 } }
    expect(evaluateI4Readiness({ shadow: old, candidate, baseline: baseline() }).failures).toContain('resumos_com_modulo')
  })

  it('qualquer recusa projetada ou falha de resolução na etapa 1 reprova (critério do Lote N preservado)', () => {
    const { shadow, candidate } = window()
    const dirty = aggregateShadowSummaries([{ event: 'commercial.shadow.resolution_failed', orgId: 'o', stage: 'shadow', instance: 'x' }], { stage: 'shadow' })
    const merged = { ...shadow, stage1: dirty.stage1 }
    expect(evaluateI4Readiness({ shadow: merged, candidate, baseline: baseline() }).failures).toContain('etapa_1')
  })

  it('números dos critérios ficam fixos no código (mudar exige revisão)', () => {
    expect(I4_ACCEPTANCE).toMatchObject({
      minDays: 7, minActiveDays: 5, minProtectedDecisions: 300, minDecisionsPerRequiredModule: 20, minModulesCovered: 4,
      minRequestsForCoverage: 10, minGuardReachRatio: 0.8, minLatencySamples: 200, maxP95IncreaseMs: 25, maxP95IncreaseRatio: 0.2,
      maxP99IncreaseMs: 50, maxP99IncreaseRatio: 0.3, max5xxRateIncrease: 0.005,
    })
    expect(I4_ACCEPTANCE.requiredModules).toEqual(['gestao_servicos', 'financeiro', 'comercial_crm'])
  })
})
