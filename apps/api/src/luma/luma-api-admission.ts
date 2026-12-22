import { monitorEventLoopDelay } from 'node:perf_hooks'

/**
 * P2.6 — admissão firme da Luma na API (`LUMA_API_ADMISSION_ENABLED`, desligado por padrão).
 * Substitui o orçamento suave da P2.5 (B1), que sob sobrecarga deixava passar tudo após 1 s.
 *
 * - Limite FIRME de perguntas ativas por processo: a vaga é reservada de forma síncrona no `begin`,
 *   antes de qualquer espera; sem vaga, recusa (`api_pressure`) antes de contar a pergunta. Nada passa
 *   por tempo esgotado.
 * - Teto adaptativo entre `min` e `max` (max = teto global ÷ réplicas da API, para não multiplicar o
 *   limite entre réplicas), com histerese: entra em pressão só após 2 janelas seguidas ruins, sai só
 *   após 3 janelas seguidas boas; corta pela metade no máximo a cada 2 s; recupera +1 por janela.
 * - Sinais: atraso do event loop (P99 > 100 ms = critério oficial; saudável < 50 ms) e P95 das rotas
 *   essenciais (tudo que não é Luma) acima de 1,2× a linha de base aprendida com pouca Luma ativa.
 * - Liberação garantida: `finish` (sempre fora de qualquer limite), recusa do livro, expiração da
 *   concessão (varredura) e reinício do processo (contador em memória zera; o Redis expira o resto).
 */
export type LumaAdmissionOptions = {
  max: number
  min: number
  leaseMs: number
  loopCutMs: number
  loopOkMs: number
  essentialFactor: number
  essentialFallbackMs: number
}
export type LumaApiPressure = { inflight: number; waiting: number; limit: number; lagMs: number; pressured: boolean }
export type LumaWindow = { loopP99Ms: number; essentialP95Ms: number | null; now?: number }

const LUMA_PATH = /^\/v1\/luma\//

/** Rota da Luma ou leitura marcada pelo motor (`x-luma-traffic: 1`) não conta como essencial. */
export function isEssentialRequest(method: string, url: string, header: unknown): boolean {
  if (LUMA_PATH.test(url) || header === '1') return false
  return url.startsWith('/v1/') && method !== 'OPTIONS' && !url.startsWith('/v1/health')
}

export class LumaApiAdmission {
  private active = 0
  private readonly leases = new Map<string, number>()
  private pending = 0
  private limit: number
  private pressured = false
  private badWindows = 0
  private goodWindows = 0
  private lastCutAt = -Infinity
  private lagMs = 0
  private baselineMs: number | null = null
  private shed = 0
  private peakActive = 0

  constructor(readonly options: LumaAdmissionOptions) {
    this.limit = options.max
  }

  /** Reserva síncrona: false sem vaga. Quem reserva DEVE chamar `confirm` ou `cancel`. */
  tryReserve(): boolean {
    if (this.active + this.pending >= this.limit) {
      this.shed++
      return false
    }
    this.pending++
    return true
  }

  /** Concessão do livro confirmada: a vaga é da pergunta até o `finish` ou a expiração. */
  confirm(questionId: string, now = Date.now()) {
    this.pending = Math.max(0, this.pending - 1)
    if (this.leases.has(questionId)) return
    this.leases.set(questionId, now + this.options.leaseMs)
    this.active++
    this.peakActive = Math.max(this.peakActive, this.active)
  }

  /** Livro recusou ou falhou: a vaga reservada volta. */
  cancel() {
    this.pending = Math.max(0, this.pending - 1)
  }

  /** `finish`: libera a vaga da pergunta (idempotente; pergunta de outra réplica é ignorada). */
  release(questionId: string) {
    if (this.leases.delete(questionId)) this.active--
  }

  /** Concessões vencidas (BFF caiu, `finish` perdido) voltam sozinhas. */
  sweep(now = Date.now()) {
    for (const [id, until] of this.leases) if (until <= now) { this.leases.delete(id); this.active-- }
  }

  /** Uma janela de 1 s: histerese, corte limitado e recuperação controlada. */
  observe(window: LumaWindow) {
    const now = window.now ?? Date.now()
    this.lagMs = window.loopP99Ms
    const essential = window.essentialP95Ms
    const targetOf = (base: number | null) => base === null
      ? this.options.essentialFallbackMs
      : Math.max(base * this.options.essentialFactor, base + 20)
    // Linha de base só com pouca Luma ativa, loop saudável e latência dentro do alvo atual: uma
    // degradação nunca vira a nova referência.
    if (essential !== null && this.active <= 2 && window.loopP99Ms < this.options.loopOkMs && essential <= targetOf(this.baselineMs)) {
      this.baselineMs = this.baselineMs === null ? essential : this.baselineMs * 0.9 + essential * 0.1
    }
    const target = targetOf(this.baselineMs)
    const bad = window.loopP99Ms > this.options.loopCutMs || (essential !== null && essential > target)
    const good = window.loopP99Ms < this.options.loopOkMs && (essential === null || essential <= target)
    this.badWindows = bad ? this.badWindows + 1 : 0
    this.goodWindows = good ? this.goodWindows + 1 : 0
    if (!this.pressured && this.badWindows >= 2) this.pressured = true
    if (this.pressured && this.goodWindows >= 3) this.pressured = false
    if (this.pressured && bad && now - this.lastCutAt >= 2000) {
      this.limit = Math.max(this.options.min, Math.floor(this.limit / 2))
      this.lastCutAt = now
    } else if (!this.pressured && good && this.limit < this.options.max) {
      this.limit++
    }
    return this.limit
  }

  pressure(): LumaApiPressure {
    return { inflight: this.active, waiting: 0, limit: this.limit, lagMs: Math.round(this.lagMs), pressured: this.pressured }
  }

  stats() {
    return { ...this.pressure(), shed: this.shed, peakActive: this.peakActive, baselineMs: this.baselineMs === null ? null : Math.round(this.baselineMs) }
  }
}

function positiveInt(raw: string | undefined, fallback: number, max: number) {
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback
}

export function lumaAdmissionOptions(env: NodeJS.ProcessEnv): LumaAdmissionOptions {
  const global = positiveInt(env.LUMA_MAX_CONCURRENT_GLOBAL, 32, 500)
  const replicas = positiveInt(env.LUMA_API_REPLICAS, 1, 64)
  const max = Math.max(1, Math.floor(global / replicas))
  return {
    max,
    min: Math.min(max, 2),
    leaseMs: positiveInt(env.LUMA_LEASE_MS, 60_000, 600_000),
    loopCutMs: 100,
    loopOkMs: 50,
    essentialFactor: 1.2,
    essentialFallbackMs: positiveInt(env.LUMA_API_ESSENTIAL_P95_MS, 250, 5000),
  }
}

let shared: LumaApiAdmission | null = null
const samples: number[] = []
export const lumaApiAdmissionEnabled = () => process.env.LUMA_API_ADMISSION_ENABLED === 'true'

function p95(values: number[]) {
  if (!values.length) return null
  const sorted = values.splice(0).sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]
}

let multiReplicaWarned = false
/**
 * Com mais de uma réplica da API sem roteamento do `finish` para a réplica dona da vaga, a vaga só
 * voltaria pela expiração. Até haver liberação coordenada, a admissão se desliga sozinha (com aviso)
 * nesse cenário; o teto global no Redis continua valendo entre réplicas.
 */
export function lumaAdmissionAllowed(env: NodeJS.ProcessEnv): boolean {
  return positiveInt(env.LUMA_API_REPLICAS, 1, 64) === 1
}

/** Instância do processo; só existe com a opção ligada e uma réplica da API. */
export function lumaApiAdmission(): LumaApiAdmission | null {
  if (!lumaApiAdmissionEnabled()) return null
  if (!lumaAdmissionAllowed(process.env)) {
    if (!multiReplicaWarned) {
      multiReplicaWarned = true
      console.warn('[luma] LUMA_API_ADMISSION_ENABLED ignorada: LUMA_API_REPLICAS > 1 sem liberação coordenada entre réplicas')
    }
    return null
  }
  if (shared) return shared
  const admission = new LumaApiAdmission(lumaAdmissionOptions(process.env))
  const loop = monitorEventLoopDelay({ resolution: 20 })
  loop.enable()
  setInterval(() => {
    admission.sweep()
    admission.observe({ loopP99Ms: loop.percentile(99) / 1e6, essentialP95Ms: p95(samples) })
    loop.reset()
  }, 1000).unref()
  shared = admission
  return admission
}

/** Só mede a latência das rotas essenciais: não enfileira, não atrasa e não recusa nada. */
export function essentialLatencyMiddleware() {
  return (req: { method: string; url: string; headers: Record<string, unknown> }, res: { once: (event: string, fn: () => void) => void }, next: () => void) => {
    if (!isEssentialRequest(req.method, req.url, req.headers['x-luma-traffic'])) return next()
    const started = performance.now()
    res.once('finish', () => { if (samples.length < 8192) samples.push(performance.now() - started) })
    next()
  }
}
