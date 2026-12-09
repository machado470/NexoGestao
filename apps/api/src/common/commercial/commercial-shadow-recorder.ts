import { Injectable, Logger } from '@nestjs/common'
import { metrics } from '@opentelemetry/api'
import type { CommercialAccessDecision } from './commercial-access-decision'

/**
 * MOD-03b — registro do modo sombra. Cada decisão que **recusaria** (`would_deny`) vira:
 *
 * 1. um evento de log estruturado `commercial.shadow.would_deny` (sem dados pessoais: organização,
 *    papel, rota-modelo, módulos ausentes);
 * 2. um contador OTEL `nexo_commercial_shadow_decisions_total{outcome,module,role}` (cardinalidade
 *    limitada: 12 módulos × papéis × 3 resultados; a rota fica só no log e no instantâneo local);
 * 3. um contador local por módulo/rota/papel, limitado a `SHADOW_KEY_LIMIT` chaves, lido por
 *    `snapshot()` para o relatório de aceite do modo sombra.
 *
 * Também conta `allow` e `deny` de rotas de módulo, para a taxa de recusa projetada
 * (would_deny ÷ decisões avaliadas). Rotas fora da guarda não são contadas.
 */
export const SHADOW_KEY_LIMIT = 1000
export const SHADOW_OVERFLOW_KEY = 'overflow'
export const SHADOW_LOG_EVENT = 'commercial.shadow.would_deny'

export type ShadowRecordInput = {
  orgId: string
  role: string | null | undefined
  method: string
  path: string
  decision: CommercialAccessDecision
}

export type ShadowSnapshot = {
  evaluated: number
  allowed: number
  wouldDeny: number
  denied: number
  resolutionFailures: number
  byKey: Record<string, number>
  organizationsWouldDeny: number
}

@Injectable()
export class CommercialShadowRecorder {
  private readonly logger = new Logger('CommercialShadow')
  private readonly counter = metrics.getMeter('nexogestao.commercial').createCounter('nexo_commercial_shadow_decisions_total', {
    description: 'Decisões da guarda comercial por módulo (modo sombra/aplicação), agregadas pelo leitor OTEL.',
    unit: '{decision}',
  })
  private evaluated = 0
  private allowed = 0
  private wouldDeny = 0
  private denied = 0
  private resolutionFailures = 0
  private readonly byKey = new Map<string, number>()
  private readonly orgsWouldDeny = new Set<string>()

  record(input: ShadowRecordInput) {
    const { decision } = input
    if (decision.mode === 'not_applicable' || decision.mode === 'off') return
    this.evaluated += 1
    const role = input.role || 'UNKNOWN'
    const module = decision.missing[0] ?? decision.area ?? 'unknown'
    this.counter.add(1, { outcome: decision.outcome, module, role })
    if (decision.outcome === 'allow') {
      this.allowed += 1
      return
    }
    if (decision.outcome === 'deny') this.denied += 1
    else this.wouldDeny += 1
    if (this.orgsWouldDeny.size < SHADOW_KEY_LIMIT) this.orgsWouldDeny.add(input.orgId)
    this.bump(`${decision.outcome}|${module}|${input.method.toUpperCase()} ${input.path}|${role}`)
    this.logger.warn(
      JSON.stringify({
        event: decision.outcome === 'deny' ? 'commercial.enforce.deny' : SHADOW_LOG_EVENT,
        orgId: input.orgId,
        role,
        route: `${input.method.toUpperCase()} ${input.path}`,
        area: decision.area,
        missing: decision.missing,
        mode: decision.mode,
      }),
    )
  }

  /** Falha ao resolver direitos: a requisição segue (falha segura) e a falha é contada. */
  recordResolutionFailure(input: { orgId: string; method: string; path: string; error: unknown }) {
    this.resolutionFailures += 1
    this.counter.add(1, { outcome: 'resolution_failed', module: 'unknown', role: 'UNKNOWN' })
    const name = input.error instanceof Error ? input.error.name : typeof input.error
    this.logger.error(JSON.stringify({ event: 'commercial.shadow.resolution_failed', orgId: input.orgId, route: `${input.method.toUpperCase()} ${input.path}`, error: name }))
  }

  snapshot(): ShadowSnapshot {
    return {
      evaluated: this.evaluated,
      allowed: this.allowed,
      wouldDeny: this.wouldDeny,
      denied: this.denied,
      resolutionFailures: this.resolutionFailures,
      byKey: Object.fromEntries([...this.byKey.entries()].sort(([a], [b]) => a.localeCompare(b))),
      organizationsWouldDeny: this.orgsWouldDeny.size,
    }
  }

  private bump(key: string) {
    const target = this.byKey.has(key) || this.byKey.size < SHADOW_KEY_LIMIT ? key : SHADOW_OVERFLOW_KEY
    this.byKey.set(target, (this.byKey.get(target) ?? 0) + 1)
  }
}

/**
 * Critérios de aceite do modo sombra (D-AC), avaliados sobre o instantâneo. Ver
 * `docs/product/NEXO_MODULAR_MODO_SOMBRA.md`. Puro, para o relatório e os testes.
 */
export const SHADOW_ACCEPTANCE = {
  /** Amostra mínima de decisões avaliadas antes de qualquer conclusão. */
  minEvaluated: 1000,
  /** Taxa máxima de recusa projetada sobre decisões avaliadas. */
  maxWouldDenyRate: 0.02,
  /** Nenhuma falha de resolução tolerada. */
  maxResolutionFailures: 0,
  /** Nenhuma recusa real durante o modo sombra. */
  maxDenied: 0,
} as const

export function evaluateShadowAcceptance(snapshot: ShadowSnapshot, criteria = SHADOW_ACCEPTANCE) {
  const rate = snapshot.evaluated ? snapshot.wouldDeny / snapshot.evaluated : 0
  const failures: string[] = []
  if (snapshot.evaluated < criteria.minEvaluated) failures.push('amostra_insuficiente')
  if (rate > criteria.maxWouldDenyRate) failures.push('taxa_de_recusa_projetada_alta')
  if (snapshot.resolutionFailures > criteria.maxResolutionFailures) failures.push('falhas_de_resolucao')
  if (snapshot.denied > criteria.maxDenied) failures.push('recusa_real_no_modo_sombra')
  if (snapshot.byKey[SHADOW_OVERFLOW_KEY]) failures.push('chaves_excedidas')
  return { accepted: failures.length === 0, wouldDenyRate: rate, failures }
}
