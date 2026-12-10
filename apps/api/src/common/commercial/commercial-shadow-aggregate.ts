import type { CommercialEnforcementStage } from './commercial-entitlements'
import {
  SHADOW_ENFORCE_DENY_EVENT,
  SHADOW_LOG_EVENT,
  SHADOW_OVERFLOW_KEY,
  SHADOW_RESOLUTION_FAILED_EVENT,
  SHADOW_SUMMARY_EVENT,
  type ShadowModuleCounts,
  type ShadowSnapshot,
  type ShadowSummary,
  evaluateShadowAcceptance,
} from './commercial-shadow-recorder'
import { logEventFields } from './commercial-traffic-baseline'

/**
 * Lote N — relatório de aceite do modo sombra a partir dos **logs** (todas as réplicas, todos os reinícios).
 *
 * Por que não basta somar resumos: cada réplica e cada reinício geram uma instância nova (`instance`), o
 * resumo sai a cada `SHADOW_SUMMARY_EVERY` decisões e o `main.ts` não liga os ganchos de encerramento.
 * Regras, todas conservadoras (na dúvida o aceite reprova, nunca aprova):
 *
 * 1. **Último resumo por instância**, pelo maior `seq` (os contadores só crescem): linhas duplicadas na
 *    exportação não contam duas vezes, e resumos antigos da mesma instância não somam com o último.
 * 2. **Filtro de estágio e de build**: só entram resumos do estágio pedido (e do build pedido, se houver);
 *    resumos `mixed` nunca entram. Assim uma janela que atravessa um rollback (`shadow` → `off`) ou um
 *    deploy novo não mistura etapas.
 * 3. **Eventos individuais** (`would_deny`, `deny`, `resolution_failed`, um por linha) também são contados,
 *    e vale o **maior** valor entre eventos e resumos. Decisões entre o último resumo e um reinício
 *    aparecem nos eventos mesmo sem resumo final. Faltar decisão avaliada (só nos resumos) reduz o
 *    denominador: a taxa projetada sai maior, nunca menor.
 * 4. **Organizações afetadas**: conjuntos por réplica não se somam; vale o número de organizações
 *    distintas nos eventos (exato), ou o maior valor por instância quando não houver eventos.
 * 5. **Duração**: do primeiro `startedAt` ao último `at`, para o critério de 7 dias.
 * 6. **Por módulo (Lote O)**: soma do `byModule` do último resumo de cada instância. Resumos sem `byModule`
 *    (build anterior ao Lote O) contam em `summaries.withoutByModule`: a cobertura por módulo fica
 *    incompleta e o critério de cobertura da I-4 reprova.
 */
export type ShadowAggregateOptions = {
  stage: Exclude<CommercialEnforcementStage, 'off'>
  /** Prefixo do commit (7 caracteres, `RAILWAY_GIT_COMMIT_SHA`); omitido = qualquer build. */
  build?: string
  /** Duração mínima para o aceite (dias). Padrão: 7. */
  minDays?: number
}

type ShadowEventLine = { event: string; orgId?: string; instance?: string; stage?: string }

export type ShadowAggregate = {
  stage: ShadowAggregateOptions['stage']
  build: string | null
  instances: number
  summaries: { used: number; duplicatesOrOlder: number; otherStage: number; mixedStage: number; otherBuild: number; withoutByModule: number }
  events: { wouldDeny: number; denied: number; resolutionFailures: number; otherStage: number }
  totals: Omit<ShadowSnapshot, 'byKey'> & { overflow: boolean }
  /** Eventos acima dos resumos: houve decisões depois do último resumo de alguma instância. */
  summariesIncomplete: boolean
  firstStartedAt: string | null
  lastAt: string | null
  spanDays: number
  /** Critérios da etapa 1 (sombra global, só legado). */
  stage1: { accepted: boolean; failures: string[] }
  /** Critérios da etapa 2 (piloto), `SHADOW_ACCEPTANCE`. */
  pilot: { accepted: boolean; wouldDenyRate: number; failures: string[] }
}

const DAY_MS = 24 * 60 * 60 * 1000

function isSummary(line: unknown): line is ShadowSummary {
  return typeof line === 'object' && line !== null && (line as { event?: unknown }).event === SHADOW_SUMMARY_EVENT
}

function isEvent(line: unknown): line is ShadowEventLine {
  const event = typeof line === 'object' && line !== null ? (line as { event?: unknown }).event : undefined
  return event === SHADOW_LOG_EVENT || event === SHADOW_ENFORCE_DENY_EVENT || event === SHADOW_RESOLUTION_FAILED_EVENT
}

/** Critérios da etapa 1 (`NEXO_MODULAR_MODO_SOMBRA.md` §5): guarda ativa e registro de recusas vazio. */
export function evaluateShadowStage1(totals: ShadowAggregate['totals']) {
  const failures: string[] = []
  if (totals.protectedDecisions + totals.evaluated === 0) failures.push('guarda_sem_decisoes')
  if (totals.wouldDeny > 0) failures.push('recusa_projetada_na_etapa_1')
  if (totals.denied > 0) failures.push('recusa_real_no_modo_sombra')
  if (totals.resolutionFailures > 0) failures.push('falhas_de_resolucao')
  if (totals.overflow) failures.push('chaves_excedidas')
  return { accepted: failures.length === 0, failures }
}

export function aggregateShadowSummaries(lines: unknown[], options: ShadowAggregateOptions): ShadowAggregate {
  const minDays = options.minDays ?? 7
  const build = options.build ? options.build.slice(0, 7) : null
  const summaries = { used: 0, duplicatesOrOlder: 0, otherStage: 0, mixedStage: 0, otherBuild: 0, withoutByModule: 0 }
  const latest = new Map<string, ShadowSummary>()

  for (const line of lines) {
    if (!isSummary(line)) continue
    if (line.stage === 'mixed') { summaries.mixedStage += 1; continue }
    if (line.stage !== options.stage) { summaries.otherStage += 1; continue }
    if (build && line.build !== build) { summaries.otherBuild += 1; continue }
    const current = latest.get(line.instance)
    if (!current || line.seq > current.seq) {
      if (current) summaries.duplicatesOrOlder += 1
      latest.set(line.instance, line)
    } else {
      summaries.duplicatesOrOlder += 1
    }
  }
  summaries.used = latest.size

  const events = { wouldDeny: 0, denied: 0, resolutionFailures: 0, otherStage: 0 }
  const orgsFromEvents = new Set<string>()
  for (const line of lines) {
    if (!isEvent(line)) continue
    if (line.stage !== options.stage) { events.otherStage += 1; continue }
    // Com build pedido, só eventos de instâncias daquele build (todo evento crítico gera resumo na hora).
    if (build && (!line.instance || !latest.has(line.instance))) { events.otherStage += 1; continue }
    if (line.event === SHADOW_LOG_EVENT) events.wouldDeny += 1
    else if (line.event === SHADOW_ENFORCE_DENY_EVENT) events.denied += 1
    else events.resolutionFailures += 1
    if (line.event !== SHADOW_RESOLUTION_FAILED_EVENT && line.orgId) orgsFromEvents.add(line.orgId)
  }

  const used = [...latest.values()]
  const sum = (key: 'evaluated' | 'allowed' | 'wouldDeny' | 'denied' | 'resolutionFailures' | 'protectedDecisions') =>
    used.reduce((total, summary) => total + (Number(summary[key]) || 0), 0)
  const wouldDeny = Math.max(sum('wouldDeny'), events.wouldDeny)
  const denied = Math.max(sum('denied'), events.denied)
  const resolutionFailures = Math.max(sum('resolutionFailures'), events.resolutionFailures)
  const allowed = sum('allowed')
  const totals = {
    evaluated: Math.max(sum('evaluated'), allowed + wouldDeny + denied),
    allowed,
    wouldDeny,
    denied,
    resolutionFailures,
    organizationsWouldDeny: Math.max(orgsFromEvents.size, ...used.map((summary) => summary.organizationsWouldDeny || 0), 0),
    protectedDecisions: sum('protectedDecisions'),
    byModule: sumByModule(used),
    overflow: used.some((summary) => summary.overflow),
  }
  summaries.withoutByModule = used.filter((summary) => !isByModule(summary.byModule)).length
  const summariesIncomplete = events.wouldDeny > sum('wouldDeny') || events.denied > sum('denied') || events.resolutionFailures > sum('resolutionFailures')

  const started = used.map((summary) => Date.parse(summary.startedAt)).filter(Number.isFinite)
  const ended = used.map((summary) => Date.parse(summary.at)).filter(Number.isFinite)
  const firstStartedAt = started.length ? new Date(Math.min(...started)).toISOString() : null
  const lastAt = ended.length ? new Date(Math.max(...ended)).toISOString() : null
  const spanDays = firstStartedAt && lastAt ? (Date.parse(lastAt) - Date.parse(firstStartedAt)) / DAY_MS : 0

  const shared: string[] = []
  if (!used.length) shared.push('sem_resumos')
  if (summaries.mixedStage) shared.push('resumos_com_estagio_misto')
  if (spanDays < minDays) shared.push('duracao_insuficiente')

  const stage1 = evaluateShadowStage1(totals)
  const pilotBase = evaluateShadowAcceptance({ ...totals, byKey: totals.overflow ? { [SHADOW_OVERFLOW_KEY]: 1 } : {} })
  const stage1Failures = [...stage1.failures, ...shared]
  const pilotFailures = [...pilotBase.failures, ...shared]

  return {
    stage: options.stage,
    build,
    instances: used.length,
    summaries,
    events,
    totals,
    summariesIncomplete,
    firstStartedAt,
    lastAt,
    spanDays: Math.round(spanDays * 100) / 100,
    stage1: { accepted: stage1Failures.length === 0, failures: stage1Failures },
    pilot: { accepted: pilotFailures.length === 0, wouldDenyRate: pilotBase.wouldDenyRate, failures: pilotFailures },
  }
}

function isByModule(value: unknown): value is Record<string, Partial<ShadowModuleCounts>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Soma por área do último resumo de cada instância; só contagens inteiras e não negativas entram. */
function sumByModule(used: readonly ShadowSummary[]): Record<string, ShadowModuleCounts> {
  const totals: Record<string, ShadowModuleCounts> = {}
  for (const summary of used) {
    if (!isByModule(summary.byModule)) continue
    for (const [key, counts] of Object.entries(summary.byModule)) {
      const into = (totals[key] ??= { protected: 0, allowed: 0, wouldDeny: 0, denied: 0 })
      for (const outcome of ['protected', 'allowed', 'wouldDeny', 'denied'] as const) {
        const value = Number(counts?.[outcome])
        if (Number.isInteger(value) && value > 0) into[outcome] += value
      }
    }
  }
  return Object.fromEntries(Object.entries(totals).sort(([a], [b]) => a.localeCompare(b)))
}

/**
 * Lê uma exportação de logs: uma linha por registro, seja o JSON do evento puro, seja um objeto da Railway
 * com o evento em `message` (com ou sem o prefixo do Nest antes do `{`) ou em `attributes` (log
 * estruturado, `message` vazia; lista `{key,value}` ou objeto). Linhas que não são eventos do modo sombra
 * são ignoradas.
 */
export function parseShadowLogLines(text: string): unknown[] {
  const parsed: unknown[] = []
  for (const raw of text.split(/\r?\n/)) {
    // eslint-disable-next-line no-control-regex
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '').trim()
    if (!line.includes('commercial.')) continue
    const whole = tryJson(line)
    // Lote O (Codex #1347): `railway logs --json` pode trazer o evento como atributos (`message` vazia).
    const value = whole && typeof whole === 'object' && !Array.isArray(whole) ? logEventFields(whole as Record<string, unknown>) : embeddedJson(line)
    if (isSummary(value) || isEvent(value)) parsed.push(value)
  }
  return parsed
}

/** JSON do evento dentro de uma linha com prefixo (`[Nest] ... LOG [CommercialShadow] {...}`). */
function embeddedJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  return start >= 0 && end > start ? tryJson(text.slice(start, end + 1)) : null
}

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
