import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'
import { randomUUID } from 'crypto'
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
 *
 * Lote M (preparação da I-4): o instantâneo fica em memória, por réplica, e a porta do Prometheus não é
 * pública na Railway. Por isso o registrador também publica no log um **resumo agregado**
 * (`commercial.shadow.summary`) a cada `SHADOW_SUMMARY_EVERY` decisões, com um id da instância: o relatório
 * de aceite soma o último resumo de cada instância. Também no encerramento, mas só onde os ganchos de
 * encerramento do Nest estão ligados (`app.close()`; o `main.ts` não chama `enableShutdownHooks`): num
 * reinício, até `SHADOW_SUMMARY_EVERY - 1` decisões da instância podem ficar fora do relatório, o que não
 * muda a taxa de recusa projetada. Conta ainda as decisões de
 * organizações protegidas (legado ou política desconhecida), que provam a guarda ativa na etapa 1 do
 * roteiro, em que o registro de recusas deve ficar vazio. Em `off` nada disso acontece: a guarda e as
 * portas nem chamam o registrador.
 */
export const SHADOW_KEY_LIMIT = 1000
export const SHADOW_OVERFLOW_KEY = 'overflow'
export const SHADOW_LOG_EVENT = 'commercial.shadow.would_deny'
export const SHADOW_SUMMARY_EVENT = 'commercial.shadow.summary'
export const SHADOW_SUMMARY_EVERY = 500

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
  /** Decisões de organizações protegidas (legado, política desconhecida): nunca projetadas nem recusadas. */
  protectedDecisions: number
}

@Injectable()
export class CommercialShadowRecorder implements OnApplicationShutdown {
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
  private protectedDecisions = 0
  private readonly instanceId = randomUUID().slice(0, 8)

  record(input: ShadowRecordInput) {
    if (this.count(input)) this.maybeSummarize()
  }

  /** Conta a decisão; devolve se ela entra no resumo (avaliada ou protegida). */
  private count(input: ShadowRecordInput): boolean {
    const { decision } = input
    if (decision.mode === 'not_applicable') return false
    if (decision.mode === 'off') {
      if (decision.reason !== 'legacy_protected' && decision.reason !== 'unknown_policy') return false
      this.protectedDecisions += 1
      return true
    }
    this.evaluated += 1
    const role = input.role || 'UNKNOWN'
    const module = decision.missing[0] ?? decision.area ?? 'unknown'
    this.counter.add(1, { outcome: decision.outcome, module, role })
    if (decision.outcome === 'allow') {
      this.allowed += 1
      return true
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
    return true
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
      protectedDecisions: this.protectedDecisions,
    }
  }

  /** Resumo agregado no log (sem organização, rota ou papel): base do relatório de aceite entre réplicas. */
  summary() {
    const snapshot = this.snapshot()
    const { byKey, ...counts } = snapshot
    const acceptance = evaluateShadowAcceptance(snapshot)
    return {
      event: SHADOW_SUMMARY_EVENT,
      instance: this.instanceId,
      ...counts,
      keys: Object.keys(byKey).length,
      overflow: Boolean(byKey[SHADOW_OVERFLOW_KEY]),
      wouldDenyRate: acceptance.wouldDenyRate,
      accepted: acceptance.accepted,
      failures: acceptance.failures,
    }
  }

  /** Só com os ganchos de encerramento do Nest ligados (`app.close()`, testes); ver o comentário da classe. */
  onApplicationShutdown() {
    if (this.evaluated + this.protectedDecisions + this.resolutionFailures > 0) this.logger.log(JSON.stringify(this.summary()))
  }

  private maybeSummarize() {
    if ((this.evaluated + this.protectedDecisions) % SHADOW_SUMMARY_EVERY === 0) this.logger.log(JSON.stringify(this.summary()))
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
