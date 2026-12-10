import { commercialAccessDecision } from './commercial-access-decision'
import { getCommercialCatalog, type TraditionalPlanCode } from './commercial-catalog'
import { resolveEntitlements, type CommercialEnforcementStage } from './commercial-entitlements'
import { aggregateShadowSummaries, evaluateShadowStage1, parseShadowLogLines } from './commercial-shadow-aggregate'
import { CommercialShadowRecorder, SHADOW_MODULE_LIMIT, SHADOW_MODULE_OTHER, SHADOW_SUMMARY_EVERY } from './commercial-shadow-recorder'

/**
 * Lote N — reinícios e múltiplas réplicas não podem levar a uma conclusão errada no aceite do modo sombra.
 * Os registradores são reais; o "log" é a lista de linhas que eles emitem, como na exportação da Railway.
 */
const FINANCE = { method: 'GET', path: '/finance/charges/stats', authenticated: true }
const catalog = getCommercialCatalog()

function entitlements(plan: TraditionalPlanCode, policy: 'LEGACY_FULL_ACCESS' | 'MODULAR_ENFORCED') {
  return resolveEntitlements({
    catalog, planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides: [],
    policy: { key: policy, migrationKey: 'Lote N/teste', source: 'snapshot' },
  })
}

function harness() {
  const lines: unknown[] = []
  const replica = () => {
    const recorder = new CommercialShadowRecorder()
    const logger = (recorder as unknown as { logger: Record<'log' | 'warn' | 'error', (line: string) => void> }).logger
    for (const level of ['log', 'warn', 'error'] as const) jest.spyOn(logger, level).mockImplementation((line: string) => void lines.push(JSON.parse(line)))
    return recorder
  }
  return { lines, replica }
}

const legacy = (stage: CommercialEnforcementStage = 'shadow') => commercialAccessDecision(FINANCE, () => entitlements('FREE', 'LEGACY_FULL_ACCESS'), stage)
const wouldDeny = () => commercialAccessDecision(FINANCE, () => entitlements('FREE', 'MODULAR_ENFORCED'), 'shadow')
const allowed = () => commercialAccessDecision(FINANCE, () => entitlements('PRO', 'MODULAR_ENFORCED'), 'shadow')

function feed(recorder: CommercialShadowRecorder, orgId: string, decision: ReturnType<typeof legacy>, times: number, stage: CommercialEnforcementStage = 'shadow') {
  for (let i = 0; i < times; i += 1) recorder.record({ orgId, role: 'ADMIN', method: 'GET', path: FINANCE.path, decision, stage })
}

/** Desloca `startedAt` e `at` dos resumos para simular a janela de dias. */
function spanned(lines: unknown[], days: number) {
  const start = Date.parse('2026-12-01T00:00:00.000Z')
  return lines.map((line) => {
    const summary = line as { event?: string }
    if (summary.event !== 'commercial.shadow.summary') return line
    return { ...summary, startedAt: new Date(start).toISOString(), at: new Date(start + days * 86_400_000).toISOString() }
  })
}

describe('Lote N: agregação do modo sombra entre réplicas e reinícios', () => {
  it('etapa 1 (só legado), duas réplicas e um reinício, 7 dias: aceita; soma o último resumo de cada instância', () => {
    const { lines, replica } = harness()
    feed(replica(), 'a', legacy(), SHADOW_SUMMARY_EVERY * 2)
    feed(replica(), 'b', legacy(), SHADOW_SUMMARY_EVERY)
    const restarted = replica()
    feed(restarted, 'a', legacy(), SHADOW_SUMMARY_EVERY)
    const report = aggregateShadowSummaries(spanned(lines, 7), { stage: 'shadow' })
    expect(report.instances).toBe(3)
    expect(report.summaries).toMatchObject({ used: 3, duplicatesOrOlder: 1 })
    expect(report.totals).toMatchObject({ protectedDecisions: SHADOW_SUMMARY_EVERY * 4, evaluated: 0, wouldDeny: 0, resolutionFailures: 0 })
    expect(report.stage1).toEqual({ accepted: true, failures: [] })
    // Etapa 2 (piloto) reprova sem amostra, como esperado na etapa 1.
    expect(report.pilot.failures).toContain('amostra_insuficiente')
  })

  it('recusa projetada logo antes de um reinício (sem resumo periódico depois) nunca some do aceite', () => {
    const { lines, replica } = harness()
    const first = replica()
    feed(first, 'a', allowed(), SHADOW_SUMMARY_EVERY)
    feed(first, 'b', wouldDeny(), 30) // primeiro gera resumo crítico; os outros 29 só ficam nos eventos
    // reinício: nenhuma linha de encerramento (o main.ts não liga os ganchos)
    feed(replica(), 'a', allowed(), SHADOW_SUMMARY_EVERY)
    const naive = (lines.filter((l) => (l as { event: string }).event === 'commercial.shadow.summary') as Array<{ instance: string; seq: number; wouldDeny: number }>)
    const lastByInstance = new Map<string, { seq: number; wouldDeny: number }>()
    for (const s of naive) if ((lastByInstance.get(s.instance)?.seq ?? 0) < s.seq) lastByInstance.set(s.instance, s)
    expect([...lastByInstance.values()].reduce((t, s) => t + s.wouldDeny, 0)).toBe(1) // só os resumos: 1 de 30
    const report = aggregateShadowSummaries(spanned(lines, 8), { stage: 'shadow' })
    expect(report.totals.wouldDeny).toBe(30)
    expect(report.summariesIncomplete).toBe(true)
    expect(report.totals.evaluated).toBeGreaterThanOrEqual(report.totals.allowed + 30)
    expect(report.stage1.failures).toContain('recusa_projetada_na_etapa_1')
  })

  it('falha de resolução (exceção ou direitos ausentes) aparece mesmo se a instância reinicia em seguida', () => {
    const { lines, replica } = harness()
    const first = replica()
    feed(first, 'a', legacy(), 10)
    first.recordResolutionFailure({ orgId: 'a', method: 'GET', path: FINANCE.path, error: new Error('db'), stage: 'shadow' })
    feed(first, 'a', commercialAccessDecision(FINANCE, () => null, 'shadow'), 1)
    feed(replica(), 'a', legacy(), SHADOW_SUMMARY_EVERY)
    const report = aggregateShadowSummaries(spanned(lines, 7), { stage: 'shadow' })
    expect(report.totals.resolutionFailures).toBe(2)
    expect(report.stage1.accepted).toBe(false)
    expect(report.stage1.failures).toContain('falhas_de_resolucao')
  })

  it('linhas duplicadas na exportação não contam duas vezes; resumos antigos da instância não somam', () => {
    const { lines, replica } = harness()
    feed(replica(), 'a', legacy(), SHADOW_SUMMARY_EVERY * 3)
    const doubled = spanned([...lines, ...lines], 7)
    const report = aggregateShadowSummaries(doubled, { stage: 'shadow' })
    expect(report.totals.protectedDecisions).toBe(SHADOW_SUMMARY_EVERY * 3)
    expect(report.summaries.duplicatesOrOlder).toBe(5)
  })

  it('mesma organização em duas réplicas conta uma vez em organizationsWouldDeny', () => {
    const { lines, replica } = harness()
    feed(replica(), 'org-x', wouldDeny(), 3)
    feed(replica(), 'org-x', wouldDeny(), 3)
    feed(replica(), 'org-y', wouldDeny(), 1)
    expect(aggregateShadowSummaries(lines, { stage: 'shadow' }).totals.organizationsWouldDeny).toBe(2)
  })

  it('rollback para off e troca de build: estágio e build filtram; estágio misto reprova', () => {
    const { lines, replica } = harness()
    feed(replica(), 'a', legacy(), SHADOW_SUMMARY_EVERY) // sombra
    const other = lines.map((line) => ({ ...(line as object), stage: 'enforce' })) // outro estágio
    const report = aggregateShadowSummaries(spanned([...lines, ...other], 7), { stage: 'shadow' })
    expect(report.summaries).toMatchObject({ used: 1, otherStage: 1 })
    expect(report.stage1.accepted).toBe(true)
    const wrongBuild = aggregateShadowSummaries(spanned(lines, 7), { stage: 'shadow', build: '1234567' })
    expect(wrongBuild.summaries).toMatchObject({ used: 0, otherBuild: 1 })
    expect(wrongBuild.stage1.failures).toEqual(expect.arrayContaining(['guarda_sem_decisoes', 'sem_resumos']))
    const mixed = aggregateShadowSummaries(spanned([...lines, { ...(lines[0] as object), stage: 'mixed' }], 7), { stage: 'shadow' })
    expect(mixed.stage1.failures).toContain('resumos_com_estagio_misto')
  })

  it('duração mínima de 7 dias', () => {
    const { lines, replica } = harness()
    feed(replica(), 'a', legacy(), SHADOW_SUMMARY_EVERY)
    expect(aggregateShadowSummaries(spanned(lines, 6.9), { stage: 'shadow' }).stage1.failures).toEqual(['duracao_insuficiente'])
    expect(aggregateShadowSummaries(spanned(lines, 7), { stage: 'shadow' }).spanDays).toBe(7)
  })

  it('piloto: amostra suficiente e taxa baixa aceita; a taxa nunca sai menor que a real', () => {
    const { lines, replica } = harness()
    const r = replica()
    feed(r, 'a', allowed(), 1990)
    feed(r, 'b', wouldDeny(), 10)
    const report = aggregateShadowSummaries(spanned(lines, 7), { stage: 'shadow' })
    expect(report.pilot).toMatchObject({ accepted: true, failures: [] })
    // As mesmas 10 recusas projetadas reprovam a etapa 1 (só legado), em que o registro deve ficar vazio.
    expect(report.stage1.failures).toEqual(['recusa_projetada_na_etapa_1'])
    expect(report.pilot.wouldDenyRate).toBeGreaterThanOrEqual(10 / 2000)
  })

  it('etapa 1 avalia só os totais (guarda ativa e registro vazio)', () => {
    const base = { evaluated: 0, allowed: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0, organizationsWouldDeny: 0, protectedDecisions: 5, byModule: {}, overflow: false }
    expect(evaluateShadowStage1(base)).toEqual({ accepted: true, failures: [] })
    expect(evaluateShadowStage1({ ...base, protectedDecisions: 0 }).failures).toEqual(['guarda_sem_decisoes'])
    expect(evaluateShadowStage1({ ...base, denied: 1, overflow: true }).failures).toEqual(['recusa_real_no_modo_sombra', 'chaves_excedidas'])
  })
})

describe('Lote N: leitura da exportação de logs', () => {
  it('aceita JSON puro, objeto da Railway com message e linha do Nest com cores; ignora o resto', () => {
    const event = { event: 'commercial.shadow.would_deny', orgId: 'o', instance: 'abcd1234', stage: 'shadow' }
    const summary = { event: 'commercial.shadow.summary', instance: 'abcd1234', seq: 1, stage: 'shadow' }
    const text = [
      JSON.stringify(event),
      JSON.stringify({ message: JSON.stringify(summary), timestamp: '2026-12-09T00:00:00Z', severity: 'info' }),
      `\u001b[32m[Nest] 1  - \u001b[39m12/09/2026 \u001b[33m WARN\u001b[39m [CommercialShadow] ${JSON.stringify(event)}\u001b[39m`,
      '[Nest] 1 - LOG [RoutesResolver] nada aqui',
      JSON.stringify({ event: 'commercial.outro', x: 1 }),
      'commercial. {quebrado',
    ].join('\n')
    expect(parseShadowLogLines(text)).toEqual([event, summary, event])
  })
})

describe('Lote O: decisões por módulo (sem identificador de organização)', () => {
  const SERVICES = { method: 'GET', path: '/service-orders', authenticated: true }
  const legacyServices = () => commercialAccessDecision(SERVICES, () => entitlements('FREE', 'LEGACY_FULL_ACCESS'), 'shadow')

  it('conta protegidas, permitidas e recusas projetadas por área; o resumo não leva organização, rota nem papel', () => {
    const { lines, replica } = harness()
    const recorder = replica()
    feed(recorder, 'org-legado-1', legacy(), 3)
    for (let i = 0; i < 2; i += 1) recorder.record({ orgId: 'org-legado-2', role: 'STAFF', method: 'GET', path: SERVICES.path, decision: legacyServices(), stage: 'shadow' })
    feed(recorder, 'org-piloto', allowed(), 4)
    feed(recorder, 'org-piloto', wouldDeny(), 1)
    expect(recorder.snapshot().byModule).toEqual({
      financeiro: { protected: 3, allowed: 4, wouldDeny: 1, denied: 0 },
      gestao_servicos: { protected: 2, allowed: 0, wouldDeny: 0, denied: 0 },
    })
    const summary = recorder.summary()
    expect(summary.byModule).toEqual(recorder.snapshot().byModule)
    const text = JSON.stringify(lines.filter((line) => (line as { event: string }).event === 'commercial.shadow.summary').concat(summary))
    expect(text).not.toMatch(/org-|STAFF|ADMIN|\/service-orders|\/finance/)
  })

  it('agregador: soma o byModule do último resumo de cada instância; resumo sem byModule (build anterior) é sinalizado', () => {
    const { lines, replica } = harness()
    const a = replica()
    const b = replica()
    feed(a, 'o1', legacy(), SHADOW_SUMMARY_EVERY)
    feed(a, 'o1', legacy(), SHADOW_SUMMARY_EVERY)
    feed(b, 'o2', legacy(), SHADOW_SUMMARY_EVERY)
    const report = aggregateShadowSummaries(spanned(lines, 8), { stage: 'shadow' })
    expect(report.totals.byModule).toEqual({ financeiro: { protected: SHADOW_SUMMARY_EVERY * 3, allowed: 0, wouldDeny: 0, denied: 0 } })
    expect(report.summaries.withoutByModule).toBe(0)

    const old = spanned(lines, 8).map((line) => {
      const { byModule: _drop, ...rest } = line as Record<string, unknown>
      return rest
    })
    const legacyReport = aggregateShadowSummaries(old, { stage: 'shadow' })
    expect(legacyReport.summaries.withoutByModule).toBe(2)
    expect(legacyReport.totals.byModule).toEqual({})
  })

  it('agregador ignora contagens inválidas (negativas, frações, texto)', () => {
    const forged = [{ event: 'commercial.shadow.summary', instance: 'i1', stage: 'shadow', build: null, startedAt: '2026-12-01T00:00:00.000Z', at: '2026-12-09T00:00:00.000Z', seq: 1, reason: 'periodic',
      evaluated: 0, allowed: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0, organizationsWouldDeny: 0, protectedDecisions: 5, keys: 0, overflow: false,
      byModule: { financeiro: { protected: -3, allowed: 1.5, wouldDeny: 'x', denied: 2 } } }]
    expect(aggregateShadowSummaries(forged, { stage: 'shadow' }).totals.byModule).toEqual({ financeiro: { protected: 0, allowed: 0, wouldDeny: 0, denied: 2 } })
  })

  it('chaves limitadas: só ids de área; texto livre vira unknown e o excedente vai para other', () => {
    const recorder = harness().replica()
    const bump = (recorder as unknown as { bumpModule: (area: string, outcome: 'protected') => void }).bumpModule.bind(recorder)
    bump('Org Cliente 123', 'protected')
    bump('GET /finance/x', 'protected')
    for (let i = 0; i < SHADOW_MODULE_LIMIT + 5; i += 1) bump(`area_${i}`, 'protected')
    const byModule = recorder.snapshot().byModule
    expect(Object.keys(byModule)).toHaveLength(SHADOW_MODULE_LIMIT + 1)
    expect(byModule.unknown.protected).toBe(2)
    expect(byModule[SHADOW_MODULE_OTHER].protected).toBe(6)
  })
})

describe('Lote O (Codex #1347): eventos da sombra como log estruturado da Railway', () => {
  const summary = { event: 'commercial.shadow.summary', instance: 'abcd1234', stage: 'shadow', build: 'abc1234', startedAt: '2026-12-01T00:00:00.000Z', at: '2026-12-09T00:00:00.000Z', seq: 3, reason: 'periodic',
    evaluated: 0, allowed: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0, organizationsWouldDeny: 0, protectedDecisions: 7, keys: 0, overflow: false, byModule: { financeiro: { protected: 7, allowed: 0, wouldDeny: 0, denied: 0 } } }
  const event = { event: 'commercial.shadow.would_deny', orgId: 'o1', role: 'ADMIN', route: 'GET /finance/charges/stats', area: 'financeiro', missing: ['financeiro'], mode: 'shadow', instance: 'abcd1234', stage: 'shadow' }

  it('lê o evento em attributes (lista com valores em JSON, ou objeto) com message vazia', () => {
    const list = (value: Record<string, unknown>) => JSON.stringify({ timestamp: '2026-12-09T00:00:00Z', message: '', attributes: Object.entries(value).map(([key, v]) => ({ key, value: JSON.stringify(v) })) })
    const object = (value: Record<string, unknown>) => JSON.stringify({ timestamp: '2026-12-09T00:00:00Z', message: '', attributes: value })
    const flat = (value: Record<string, unknown>) => JSON.stringify({ timestamp: '2026-12-09T00:00:00Z', message: '', level: 'info', ...value })
    const text = [list(summary), object(event), flat(summary), list({ event: 'http_request', route: 'GET /v1/x' })].join('\n')
    expect(parseShadowLogLines(text)).toEqual([summary, event, expect.objectContaining(summary)])
    const report = aggregateShadowSummaries(parseShadowLogLines(list(summary)), { stage: 'shadow' })
    expect(report.totals).toMatchObject({ protectedDecisions: 7, byModule: { financeiro: { protected: 7 } } })
    expect(report.summaries.used).toBe(1)
  })
})

