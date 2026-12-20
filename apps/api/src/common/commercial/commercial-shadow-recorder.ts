import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common'
import { randomUUID } from 'crypto'
import { metrics } from '@opentelemetry/api'
import type { CommercialAccessDecision } from './commercial-access-decision'
import { COMMERCIAL_ENFORCEMENT_STAGE, type CommercialEnforcementStage } from './commercial-entitlements'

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
 * encerramento do Nest estão ligados (`app.close()`; o `main.ts` não chama `enableShutdownHooks`). Conta
 * ainda as decisões de organizações protegidas (legado ou política desconhecida), que provam a guarda ativa
 * na etapa 1 do roteiro, em que o registro de recusas deve ficar vazio. Em `off` nada disso acontece: a
 * guarda e as portas nem chamam o registrador.
 *
 * Lote N (validação final antes da I-4):
 * - `resolution_unavailable` (direitos ausentes sem exceção) conta como **falha de resolução**, igual à
 *   exceção: antes era descartada em silêncio e o aceite podia aprovar sem ver a falha.
 * - Reinícios e réplicas: o resumo leva `stage`, `build`, `startedAt`, `at` e `seq` (crescente por
 *   instância), e é emitido **na hora** no primeiro evento crítico de cada tipo (primeira falha, primeira
 *   recusa real, primeira recusa projetada, primeiro estouro de chaves). Assim o último resumo de uma
 *   instância nunca esconde um evento crítico, mesmo que ela reinicie logo depois. Decisões entre o último
 *   resumo e um reinício ainda podem faltar no resumo; por isso o agregador
 *   (`aggregateShadowSummaries`) também conta os eventos individuais (`would_deny`, `deny`,
 *   `resolution_failed`, um por linha de log) e usa o maior valor. Faltar decisão avaliada só reduz o
 *   denominador: a taxa sai **maior**, nunca menor (conclusão conservadora).
 *
 * Lote O (prontidão da I-4): `byModule` conta as decisões **por área comercial** (o módulo da rota ou da
 * porta assíncrona): protegidas, permitidas, recusas projetadas e reais. As chaves são só ids de área do
 * catálogo (no máximo `SHADOW_MODULE_LIMIT`, o excedente vai para `other`); nunca organização, rota ou papel.
 * Entra no instantâneo, no resumo agregado e no contador OTEL (`outcome=protected`). É a base dos critérios
 * de cobertura da I-4 (`commercial-i4-readiness.ts`).
 *
 * Lote P (pré-condição 9 da janela da I-4): com pouco tráfego (menos de `SHADOW_SUMMARY_EVERY` decisões na
 * janela) o resumo por contagem pode nunca sair, e o de encerramento não sai num redeploy. Por isso há também
 * um resumo **por tempo** (`reason: 'hourly'`), a cada `SHADOW_SUMMARY_INTERVAL_MS`, só se houve decisão
 * desde o último resumo. O relógio só é ligado na primeira decisão registrada (em `off` o registrador nem é
 * chamado, então não há relógio), não segura o processo (`unref`) e é desligado no encerramento.
 */
export const SHADOW_KEY_LIMIT = 1000
export const SHADOW_OVERFLOW_KEY = 'overflow'
export const SHADOW_LOG_EVENT = 'commercial.shadow.would_deny'
export const SHADOW_SUMMARY_EVENT = 'commercial.shadow.summary'
export const SHADOW_SUMMARY_EVERY = 500
/** Lote P: resumo por tempo, se houve decisão desde o último resumo. */
export const SHADOW_SUMMARY_INTERVAL_MS = 60 * 60 * 1000
/** Áreas distintas no `byModule`; o catálogo tem 13 (Core e 12 módulos). Excedente em `other`. */
export const SHADOW_MODULE_LIMIT = 32
export const SHADOW_MODULE_OTHER = 'other'
export const SHADOW_MODULE_UNKNOWN = 'unknown'

/** Decisões de uma área comercial. Só contagens: sem organização, rota ou papel. */
export type ShadowModuleCounts = { protected: number; allowed: number; wouldDeny: number; denied: number }

export type ShadowRecordInput = {
  orgId: string
  role: string | null | undefined
  method: string
  path: string
  decision: CommercialAccessDecision
  /** Estágio de quem chamou (guarda HTTP ou porta assíncrona); vai no resumo para não misturar etapas. */
  stage?: CommercialEnforcementStage
}

export const SHADOW_RESOLUTION_FAILED_EVENT = 'commercial.shadow.resolution_failed'
export const SHADOW_ENFORCE_DENY_EVENT = 'commercial.enforce.deny'

export type ShadowSummaryReason = 'periodic' | 'hourly' | 'critical' | 'shutdown'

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
  /** Lote O: decisões por área comercial (ids do catálogo), ordenadas. */
  byModule: Record<string, ShadowModuleCounts>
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
  private readonly byModule = new Map<string, ShadowModuleCounts>()
  private readonly instanceId = randomUUID().slice(0, 8)
  private readonly startedAt = new Date().toISOString()
  private readonly build = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? null
  private readonly stages = new Set<CommercialEnforcementStage>()
  private readonly criticalSeen = new Set<string>()
  private seq = 0
  /** Decisões e falhas contadas desde o último resumo emitido (qualquer motivo). */
  private sinceSummary = 0
  /** Relógio do resumo por tempo; ligado na primeira decisão contada. */
  private hourly: ReturnType<typeof setInterval> | null = null

  record(input: ShadowRecordInput) {
    if (input.stage) this.stages.add(input.stage)
    if (!this.count(input)) return
    this.sinceSummary += 1
    this.startHourly()
    if (this.flushCritical()) return
    this.maybeSummarize()
  }

  /** Conta a decisão; devolve se ela entra no resumo (avaliada ou protegida). */
  private count(input: ShadowRecordInput): boolean {
    const { decision } = input
    if (decision.mode === 'not_applicable') return false
    if (decision.mode === 'off') {
      if (decision.reason === 'resolution_unavailable') {
        this.countResolutionFailure({ orgId: input.orgId, method: input.method, path: input.path, error: 'unavailable', stage: input.stage })
        return true
      }
      if (decision.reason !== 'legacy_protected' && decision.reason !== 'unknown_policy') return false
      this.protectedDecisions += 1
      this.bumpModule(decision.area, 'protected')
      this.counter.add(1, { outcome: 'protected', module: this.moduleKey(decision.area), role: input.role || 'UNKNOWN' })
      return true
    }
    this.evaluated += 1
    const role = input.role || 'UNKNOWN'
    const module = decision.missing[0] ?? decision.area ?? 'unknown'
    this.counter.add(1, { outcome: decision.outcome, module, role })
    if (decision.outcome === 'allow') {
      this.allowed += 1
      this.bumpModule(decision.area, 'allowed')
      return true
    }
    if (decision.outcome === 'deny') {
      this.denied += 1
      this.bumpModule(decision.area, 'denied')
    } else {
      this.wouldDeny += 1
      this.bumpModule(decision.area, 'wouldDeny')
    }
    if (this.orgsWouldDeny.size < SHADOW_KEY_LIMIT) this.orgsWouldDeny.add(input.orgId)
    this.bump(`${decision.outcome}|${module}|${input.method.toUpperCase()} ${input.path}|${role}`)
    this.logger.warn(
      JSON.stringify({
        event: decision.outcome === 'deny' ? SHADOW_ENFORCE_DENY_EVENT : SHADOW_LOG_EVENT,
        orgId: input.orgId,
        role,
        route: `${input.method.toUpperCase()} ${input.path}`,
        area: decision.area,
        missing: decision.missing,
        mode: decision.mode,
        instance: this.instanceId,
        stage: input.stage,
      }),
    )
    return true
  }

  /** Falha ao resolver direitos: a requisição segue (falha segura) e a falha é contada. */
  recordResolutionFailure(input: { orgId: string; method: string; path: string; error: unknown; stage?: CommercialEnforcementStage }) {
    if (input.stage) this.stages.add(input.stage)
    const name = input.error instanceof Error ? input.error.name : typeof input.error
    this.countResolutionFailure({ ...input, error: name })
    this.sinceSummary += 1
    this.startHourly()
    if (!this.flushCritical()) this.maybeSummarize()
  }

  /** Exceção ao resolver (`error` = nome do erro) ou direitos ausentes (`error` = `unavailable`). */
  private countResolutionFailure(input: { orgId: string; method: string; path: string; error: string; stage?: CommercialEnforcementStage }) {
    this.resolutionFailures += 1
    this.counter.add(1, { outcome: 'resolution_failed', module: 'unknown', role: 'UNKNOWN' })
    this.logger.error(JSON.stringify({ event: SHADOW_RESOLUTION_FAILED_EVENT, orgId: input.orgId, route: `${input.method.toUpperCase()} ${input.path}`, error: input.error, instance: this.instanceId, stage: input.stage }))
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
      byModule: Object.fromEntries([...this.byModule.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, counts]) => [key, { ...counts }])),
    }
  }

  /** Resumo agregado no log (sem organização, rota ou papel): base do relatório de aceite entre réplicas. */
  summary(reason: ShadowSummaryReason = 'periodic'): ShadowSummary {
    const snapshot = this.snapshot()
    const { byKey, ...counts } = snapshot
    const acceptance = evaluateShadowAcceptance(snapshot)
    this.seq += 1
    return {
      event: SHADOW_SUMMARY_EVENT,
      instance: this.instanceId,
      stage: this.stageLabel(),
      build: this.build,
      startedAt: this.startedAt,
      at: new Date().toISOString(),
      seq: this.seq,
      reason,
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
    this.stopHourly()
    if (this.evaluated + this.protectedDecisions + this.resolutionFailures > 0) this.emit('shutdown')
  }

  private stageLabel(): CommercialEnforcementStage | 'mixed' {
    if (this.stages.size > 1) return 'mixed'
    return [...this.stages][0] ?? COMMERCIAL_ENFORCEMENT_STAGE
  }

  private emit(reason: ShadowSummaryReason) {
    this.sinceSummary = 0
    this.logger.log(JSON.stringify(this.summary(reason)))
  }

  /** Primeiro evento crítico de cada tipo: resumo imediato, para o último resumo nunca o esconder. */
  private flushCritical(): boolean {
    const critical: Array<[string, boolean]> = [
      ['resolution', this.resolutionFailures > 0],
      ['deny', this.denied > 0],
      ['would_deny', this.wouldDeny > 0],
      ['overflow', this.byKey.has(SHADOW_OVERFLOW_KEY)],
    ]
    const fresh = critical.filter(([kind, hit]) => hit && !this.criticalSeen.has(kind))
    if (!fresh.length) return false
    for (const [kind] of fresh) this.criticalSeen.add(kind)
    this.emit('critical')
    return true
  }

  /** Lote P: liga o resumo por tempo uma vez; não segura o processo. */
  private startHourly() {
    if (this.hourly) return
    this.hourly = setInterval(() => this.hourlyTick(), SHADOW_SUMMARY_INTERVAL_MS)
    this.hourly.unref?.()
  }

  /** Resumo por tempo só se houve decisão ou falha desde o último resumo (de qualquer motivo). */
  private hourlyTick() {
    if (this.sinceSummary > 0) this.emit('hourly')
  }

  private stopHourly() {
    if (!this.hourly) return
    clearInterval(this.hourly)
    this.hourly = null
  }

  private maybeSummarize() {
    if (this.sinceSummary >= SHADOW_SUMMARY_EVERY) this.emit('periodic')
  }

  /** Id de área do catálogo; nunca texto livre (organização, rota, papel). */
  private moduleKey(area: string | null | undefined): string {
    const key = typeof area === 'string' && /^[a-z][a-z0-9_]{0,40}$/.test(area) ? area : SHADOW_MODULE_UNKNOWN
    return this.byModule.has(key) || this.byModule.size < SHADOW_MODULE_LIMIT ? key : SHADOW_MODULE_OTHER
  }

  private bumpModule(area: string | null | undefined, outcome: keyof ShadowModuleCounts) {
    const key = this.moduleKey(area)
    const counts = this.byModule.get(key) ?? { protected: 0, allowed: 0, wouldDeny: 0, denied: 0 }
    counts[outcome] += 1
    this.byModule.set(key, counts)
  }

  private bump(key: string) {
    const target = this.byKey.has(key) || this.byKey.size < SHADOW_KEY_LIMIT ? key : SHADOW_OVERFLOW_KEY
    this.byKey.set(target, (this.byKey.get(target) ?? 0) + 1)
  }
}

export type ShadowSummary = Omit<ShadowSnapshot, 'byKey'> & {
  event: typeof SHADOW_SUMMARY_EVENT
  instance: string
  stage: CommercialEnforcementStage | 'mixed'
  build: string | null
  startedAt: string
  at: string
  seq: number
  reason: ShadowSummaryReason
  keys: number
  overflow: boolean
  wouldDenyRate: number
  accepted: boolean
  failures: string[]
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
