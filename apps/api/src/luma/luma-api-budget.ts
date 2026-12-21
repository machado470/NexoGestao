import { monitorEventLoopDelay } from 'node:perf_hooks'

/**
 * P2.5-B — orçamento de concorrência da Luma dentro da API (`LUMA_API_BUDGET_ENABLED`, desligado).
 *
 * Objetivo: o tráfego da Luma nunca disputa sem limite a CPU com painel, financeiro, agenda, estoque
 * e O.S. Essas rotas NÃO passam por aqui e nunca esperam atrás da Luma.
 *
 * Classes:
 * - `admission` (POST /v1/luma/usage/native/begin): recusada logo, antes de consumir cota, quando há
 *   pressão real (event loop atrasado ou fila de trabalho além do teto). Decisão no controller.
 * - `work` (POST /v1/luma/usage/native/reads e leituras marcadas `x-luma-traffic: 1` pelo BFF):
 *   esperam vaga até `queueMs` e então seguem mesmo assim. Nunca são recusadas: a proteção é atraso,
 *   não falha, para não abrir novo modo de erro depois da admissão.
 * - finish, cancelamento e limpeza de contexto: fora do orçamento, sempre passam (liberam reservas).
 *
 * Forjar `x-luma-traffic` só coloca a própria requisição numa fila mais restrita: efeito inofensivo.
 */
export type LumaApiBudgetOptions = { maxInFlight: number; queueMs: number; lagCutMs: number; maxWaiting: number }
export type LumaApiPressure = { inflight: number; waiting: number; limit: number; lagMs: number }

const BYPASS = /^\/v1\/luma\/usage\/native\/(finish|context\/clear|context\/clear-session)(\?|$)/
const WORK_PATH = /^\/v1\/luma\/usage\/native\/reads(\?|$)/

export function lumaTrafficClass(method: string, url: string, header: unknown): 'work' | 'none' {
  if (BYPASS.test(url)) return 'none'
  if (method === 'POST' && WORK_PATH.test(url)) return 'work'
  if (method === 'GET' && header === '1' && url.startsWith('/v1/')) return 'work'
  return 'none'
}

export class LumaApiBudget {
  private inflight = 0
  private readonly queue: Array<() => void> = []
  private lagMs = 0
  private shed = 0

  constructor(private readonly options: LumaApiBudgetOptions) {}

  /** Atraso do event loop (P99 da última janela), alimentado pelo monitor. */
  setLag(ms: number) {
    this.lagMs = ms
  }

  pressure(): LumaApiPressure {
    return { inflight: this.inflight, waiting: this.queue.length, limit: this.options.maxInFlight, lagMs: Math.round(this.lagMs) }
  }

  /**
   * Admissão nova é recusada só com pressão real: event loop atrasado ou fila de trabalho maior que o
   * próprio teto. Teto ocupado sem fila não é pressão (P2.5, 1ª rodada: recusava a 33% de CPU).
   * O teto de trabalho continua valendo: o excedente espera, e o painel não disputa com ele.
   */
  shouldShedAdmission() {
    const shed = this.queue.length > this.options.maxInFlight || this.lagMs > this.options.lagCutMs
    if (shed) this.shed++
    return shed
  }

  shedCount() {
    return this.shed
  }

  /** Espera vaga até `queueMs`; depois segue de qualquer forma. Devolve a função de liberação.
   * A vaga é tomada de forma síncrona quando a fila anda, para a liberação nunca admitir a mais. */
  acquire(): Promise<() => void> {
    if (this.inflight < this.options.maxInFlight && this.queue.length === 0) return Promise.resolve(this.take())
    if (this.queue.length >= this.options.maxWaiting) return Promise.resolve(this.take())
    return new Promise(resolve => {
      let done = false
      const go = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        const index = this.queue.indexOf(go)
        if (index >= 0) this.queue.splice(index, 1)
        resolve(this.take())
      }
      const timer = setTimeout(go, this.options.queueMs)
      this.queue.push(go)
    })
  }

  private take() {
    this.inflight++
    let released = false
    return () => {
      if (released) return
      released = true
      this.inflight--
      while (this.queue.length && this.inflight < this.options.maxInFlight) this.queue[0]()
    }
  }

  /** Middleware Express: conta e enfileira só a classe `work`; o resto passa direto. */
  middleware() {
    return (req: { method: string; url: string; headers: Record<string, unknown> }, res: { once: (event: string, fn: () => void) => void }, next: () => void) => {
      if (lumaTrafficClass(req.method, req.url, req.headers['x-luma-traffic']) !== 'work') return next()
      // Desconexão durante a espera: a vaga obtida volta na hora e a requisição já fechada não segue.
      let closed = false
      res.once('close', () => { closed = true })
      void this.acquire().then(release => {
        if (closed) return release()
        res.once('finish', release)
        res.once('close', release)
        next()
      })
    }
  }
}

function positiveInt(raw: string | undefined, fallback: number, max: number) {
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback
}

export function lumaApiBudgetOptions(env: NodeJS.ProcessEnv): LumaApiBudgetOptions {
  return {
    maxInFlight: positiveInt(env.LUMA_API_MAX_INFLIGHT, 8, 64),
    queueMs: positiveInt(env.LUMA_API_QUEUE_MS, 1000, 5000),
    lagCutMs: positiveInt(env.LUMA_API_LAG_CUT_MS, 60, 1000),
    maxWaiting: 512,
  }
}

let shared: LumaApiBudget | null = null
export const lumaApiBudgetEnabled = () => process.env.LUMA_API_BUDGET_ENABLED === 'true'

/** Instância do processo; só existe com a opção ligada. */
export function lumaApiBudget(): LumaApiBudget | null {
  if (!lumaApiBudgetEnabled()) return null
  if (shared) return shared
  const budget = new LumaApiBudget(lumaApiBudgetOptions(process.env))
  const loop = monitorEventLoopDelay({ resolution: 20 })
  loop.enable()
  setInterval(() => {
    budget.setLag(loop.percentile(99) / 1e6)
    loop.reset()
  }, 1000).unref()
  shared = budget
  return budget
}
