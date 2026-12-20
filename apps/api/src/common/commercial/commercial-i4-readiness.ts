import type { ShadowAggregate } from './commercial-shadow-aggregate'
import type { LatencyStats, TrafficBaseline } from './commercial-traffic-baseline'

/**
 * Lote O — critérios **objetivos** de aceite da I-4 (etapa 1 do roteiro: estágio `shadow` global, todas as
 * organizações em `LEGACY_FULL_ACCESS`). Complementam os critérios da etapa 1 do Lote M/N
 * (`evaluateShadowStage1`: guarda ativa, registro vazio, zero falhas) com números verificáveis de tráfego,
 * duração, cobertura e latência. Ver `docs/product/NEXO_MODULAR_MODO_SOMBRA.md` §9.
 *
 * Entradas, todas da mesma janela exportada dos logs (`shadow-acceptance-report.mjs --criteria i4`):
 * - `shadow`: o agregado dos resumos do modo sombra (`aggregateShadowSummaries`), filtrado por estágio e build;
 * - `candidate`: a linha de base de tráfego da janela em `shadow` (`buildTrafficBaseline`);
 * - `baseline`: a linha de base gravada **antes** da I-4, com o estágio `off`, de duração comparável.
 *
 * Tudo é conservador: faltou dado, reprova. Nenhum critério aprova por ausência de medida.
 */
export const I4_ACCEPTANCE = {
  /** Duração mínima da observação em `shadow` (dias corridos, do primeiro resumo ao último). */
  minDays: 7,
  /** Dias distintos (UTC) com tráfego que passa pela guarda: o tráfego não pode vir de um único pico. */
  minActiveDays: 5,
  /** Decisões protegidas mínimas na janela (todas as organizações são legadas na etapa 1). */
  minProtectedDecisions: 300,
  /** Módulos que precisam ter decisões protegidas: os fluxos diários do produto. */
  requiredModules: ['gestao_servicos', 'financeiro', 'comercial_crm'] as readonly string[],
  /** Decisões protegidas mínimas em cada módulo obrigatório. */
  minDecisionsPerRequiredModule: 20,
  /** Módulos distintos com ao menos uma decisão protegida. */
  minModulesCovered: 4,
  /**
   * Toda área de módulo com tráfego relevante na janela (`minRequestsForCoverage` requisições bem-sucedidas no
   * log `http_request`) precisa aparecer no `byModule`: prova que a guarda alcançou aquele módulo.
   */
  minRequestsForCoverage: 10,
  /**
   * Decisões protegidas ÷ requisições bem-sucedidas (status < 400) a áreas de módulo, na mesma janela. As
   * portas assíncronas também geram decisões, então só há limite inferior: abaixo dele, a guarda deixou
   * requisições de módulo sem decisão.
   */
  minGuardReachRatio: 0.8,
  /** Amostra mínima de requisições a áreas de módulo, em cada lado, para comparar latência. */
  minLatencySamples: 200,
  /** Aumento máximo do p95 das rotas de módulo: o maior entre o absoluto e o relativo. */
  maxP95IncreaseMs: 25,
  maxP95IncreaseRatio: 0.2,
  /** Aumento máximo do p99 das rotas de módulo: o maior entre o absoluto e o relativo. */
  maxP99IncreaseMs: 50,
  maxP99IncreaseRatio: 0.3,
  /** Aumento máximo da taxa de respostas 5xx (pontos percentuais) em relação à linha de base. */
  max5xxRateIncrease: 0.005,
} as const

export type I4Criteria = typeof I4_ACCEPTANCE

export type I4Check = { id: string; ok: boolean; value: unknown; expected: string }

export type I4Readiness = { accepted: boolean; failures: string[]; checks: I4Check[] }

function allowedIncrease(base: number, absolute: number, ratio: number): number {
  return Math.max(absolute, base * ratio)
}

function errorRate(baseline: Pick<TrafficBaseline, 'status'>): number | null {
  const total = baseline.status['2xx'] + baseline.status['3xx'] + baseline.status['4xx'] + baseline.status['5xx']
  return total ? baseline.status['5xx'] / total : null
}

const NOT_GUARDED = new Set(['core', 'unclassified', 'health'])

/** Requisições bem-sucedidas a áreas de módulo (uma área ou todas). */
function successfulGuardedRequests(candidate: TrafficBaseline, area?: string): number {
  const counts = candidate.successByArea ?? {}
  if (area) return counts[area] ?? 0
  return Object.entries(counts).filter(([key]) => !NOT_GUARDED.has(key)).reduce((total, [, value]) => total + value, 0)
}

export function evaluateI4Readiness(
  input: { shadow: ShadowAggregate; candidate: TrafficBaseline | null; baseline: TrafficBaseline | null },
  criteria: I4Criteria = I4_ACCEPTANCE,
): I4Readiness {
  const { shadow, candidate, baseline } = input
  const checks: I4Check[] = []
  const add = (id: string, ok: boolean, value: unknown, expected: string) => checks.push({ id, ok, value, expected })
  const byModule = shadow.totals.byModule ?? {}

  // 1. Etapa 1 do Lote M/N (guarda ativa, registro vazio, zero falhas, sem estágio misto, 7 dias).
  add('etapa_1', shadow.stage1.accepted, shadow.stage1.failures, 'stage1.accepted (sem falhas)')
  add('estagio', shadow.stage === 'shadow', shadow.stage, 'shadow')

  // 2. Duração e distribuição do tráfego.
  add('duracao', shadow.spanDays >= criteria.minDays, shadow.spanDays, `>= ${criteria.minDays} dias`)
  const activeDays = candidate ? Object.values(candidate.perDay).filter((count) => count > 0).length : 0
  add('dias_com_trafego', activeDays >= criteria.minActiveDays, activeDays, `>= ${criteria.minActiveDays} dias com tráfego`)

  // 3. Tráfego mínimo.
  add('decisoes_protegidas', shadow.totals.protectedDecisions >= criteria.minProtectedDecisions, shadow.totals.protectedDecisions, `>= ${criteria.minProtectedDecisions}`)

  // 4. Cobertura por módulo (Lote O: `byModule`, sem identificador de organização).
  add('resumos_com_modulo', shadow.summaries.withoutByModule === 0 && shadow.instances > 0, shadow.summaries.withoutByModule, '0 resumos sem byModule (build do Lote O ou posterior)')
  for (const module of criteria.requiredModules) {
    const count = byModule[module]?.protected ?? 0
    add(`modulo_${module}`, count >= criteria.minDecisionsPerRequiredModule, count, `>= ${criteria.minDecisionsPerRequiredModule} decisões protegidas`)
  }
  const covered = Object.entries(byModule).filter(([key, counts]) => key !== 'other' && key !== 'unknown' && counts.protected > 0).map(([key]) => key)
  add('modulos_cobertos', covered.length >= criteria.minModulesCovered, covered.length, `>= ${criteria.minModulesCovered} módulos`)
  if (candidate) {
    const uncovered = Object.keys(candidate.byArea)
      .filter((area) => !NOT_GUARDED.has(area))
      .filter((area) => successfulGuardedRequests(candidate, area) >= criteria.minRequestsForCoverage && !((byModule[area]?.protected ?? 0) > 0))
    add('cobertura_do_trafego', uncovered.length === 0, uncovered, 'toda área de módulo com tráfego tem decisão protegida')
    const success = successfulGuardedRequests(candidate)
    const ratio = success ? shadow.totals.protectedDecisions / success : null
    add('alcance_da_guarda', ratio !== null && ratio >= criteria.minGuardReachRatio, ratio === null ? null : Math.round(ratio * 1000) / 1000, `>= ${criteria.minGuardReachRatio}`)
  } else {
    add('trafego_da_janela', false, null, 'linha de base da janela em shadow (logs http_request)')
  }

  // 5. Latência e erros, comparados com a linha de base gravada em `off`.
  if (!baseline || !candidate) {
    add('linha_de_base', false, baseline ? 'janela ausente' : 'linha de base ausente', 'linha de base em off e janela em shadow')
  } else {
    const samples = Math.min(baseline.guarded.count, candidate.guarded.count)
    add('amostra_de_latencia', samples >= criteria.minLatencySamples, { baseline: baseline.guarded.count, candidate: candidate.guarded.count }, `>= ${criteria.minLatencySamples} em cada lado`)
    latencyCheck(add, 'latencia_p95', baseline.guarded, candidate.guarded, 'p95', criteria.maxP95IncreaseMs, criteria.maxP95IncreaseRatio)
    latencyCheck(add, 'latencia_p99', baseline.guarded, candidate.guarded, 'p99', criteria.maxP99IncreaseMs, criteria.maxP99IncreaseRatio)
    const before = errorRate(baseline)
    const after = errorRate(candidate)
    add('erros_5xx', before !== null && after !== null && after - before <= criteria.max5xxRateIncrease, { baseline: before, candidate: after }, `aumento <= ${criteria.max5xxRateIncrease * 100} p.p.`)
  }

  const failures = checks.filter((check) => !check.ok).map((check) => check.id)
  return { accepted: failures.length === 0, failures, checks }
}

function latencyCheck(
  add: (id: string, ok: boolean, value: unknown, expected: string) => void,
  id: string,
  baseline: LatencyStats,
  candidate: LatencyStats,
  key: 'p95' | 'p99',
  absolute: number,
  ratio: number,
) {
  const before = baseline[key]
  const after = candidate[key]
  if (before === null || after === null) {
    add(id, false, { baseline: before, candidate: after }, 'percentil disponível nos dois lados')
    return
  }
  const limit = allowedIncrease(before, absolute, ratio)
  add(id, after - before <= limit, { baseline: before, candidate: after, increase: after - before }, `aumento <= ${Math.round(limit * 10) / 10} ms`)
}
