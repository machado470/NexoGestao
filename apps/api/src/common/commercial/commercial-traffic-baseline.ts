import { classifyRoutePath } from './commercial-entitlements'

/**
 * Lote O — linha de base de latência e tráfego da API, a partir da infraestrutura que já existe: o log
 * `http_request` do `RequestLoggerMiddleware` (um por requisição, com `route`, `status` e `latencyMs`).
 *
 * Na Railway o log é JSON numa linha; a Railway o interpreta como log estruturado e os campos vão para
 * `attributes` (a `message` fica vazia). A leitura aceita os três formatos: o JSON puro, o objeto da
 * Railway com `attributes` (lista `{key,value}` com valores em JSON, ou objeto) e a linha com o JSON dentro
 * de `message`.
 *
 * **Privacidade:** a leitura descarta tudo que identifica alguém (`orgId`, `userId`, `ip`, `userAgent`,
 * `requestId`, `traceId`) e normaliza a rota (sem query, ids trocados por `:id`). A saída só tem contagens
 * e percentis por área comercial.
 *
 * A latência do log é a do processo (do middleware ao fim da resposta); a da borda (Railway,
 * `httpDurationMetrics`) inclui a rede e fica registrada à parte, no Plano Mestre.
 */
export type HttpRequestRecord = {
  /** Epoch em ms; `null` quando a linha não traz data. */
  at: number | null
  method: string
  /** Rota normalizada, sem o prefixo `/v1`, sem query e com `:id` no lugar de ids. */
  path: string
  status: number
  latencyMs: number
  /**
   * Requisição com sessão de usuário (`userId` no log). Só essas passam pela guarda comercial: rotas
   * `@Public()` (webhooks, links de clientes) são ignoradas por ela (Codex #1347). `null` = desconhecido
   * (log sem o campo); conta como autenticada, o lado conservador para a cobertura.
   */
  authenticated: boolean | null
}

export type LatencyStats = { count: number; p50: number | null; p95: number | null; p99: number | null; max: number | null }

export type TrafficBaseline = {
  /** Requisições lidas (inclui saúde e não classificadas). */
  requests: number
  firstAt: string | null
  lastAt: string | null
  spanDays: number
  /** Requisições por dia de calendário (UTC), sem as de saúde. */
  perDay: Record<string, number>
  status: { '2xx': number; '3xx': number; '4xx': number; '5xx': number }
  /** Verificações de saúde (`/health*`): separadas para não inflar o tráfego real. */
  health: LatencyStats
  /** Tráfego que não é de saúde. */
  overall: LatencyStats
  /** Por área comercial (`core`, ids de módulo) e `unclassified`. Só as áreas de módulo passam pela guarda. */
  byArea: Record<string, LatencyStats>
  /** Requisições que a guarda comercial avaliaria: área de módulo **e** sessão de usuário. */
  guarded: LatencyStats
  /** Requisições autenticadas e bem-sucedidas (status < 400) por área: as que chegam à guarda. */
  successByArea: Record<string, number>
  /** Requisições sem sessão de usuário (rotas públicas) a áreas de módulo: fora da guarda, só informativas. */
  publicByArea: Record<string, number>
}

const DAY_MS = 24 * 60 * 60 * 1000
const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]+|[0-9a-f]{16,}|c[a-z0-9]{20,})$/i
const HEALTH = /^\/health(?:\/|$)/

/** `/v1/service-orders/3f0c…?x=1` → `/service-orders/:id`. Nunca devolve id, query ou fragmento. */
export function normalizeRequestPath(raw: string): string {
  const path = String(raw ?? '').split(/[?#]/)[0].replace(/^\/v1(?=\/|$)/, '')
  const segments = path.split('/').filter(Boolean).map((segment) => (ID_SEGMENT.test(segment) ? ':id' : segment))
  return `/${segments.join('/')}`
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (!sorted.length) return null
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

export function latencyStats(values: readonly number[]): LatencyStats {
  const sorted = [...values].sort((a, b) => a - b)
  return { count: sorted.length, p50: percentile(sorted, 50), p95: percentile(sorted, 95), p99: percentile(sorted, 99), max: sorted.length ? sorted[sorted.length - 1] : null }
}

/** Área comercial da rota normalizada; `health` para a saúde, `unclassified` quando nenhuma regra casa. */
export function requestArea(path: string): string {
  if (HEALTH.test(path)) return 'health'
  return classifyRoutePath(path) ?? 'unclassified'
}

export function buildTrafficBaseline(records: readonly HttpRequestRecord[], range: { from?: number; to?: number } = {}): TrafficBaseline {
  const inRange = records.filter((record) => record.at === null || ((range.from === undefined || record.at >= range.from) && (range.to === undefined || record.at < range.to)))
  const status = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 }
  const perDay: Record<string, number> = {}
  const health: number[] = []
  const overall: number[] = []
  const guarded: number[] = []
  const byArea = new Map<string, number[]>()
  const successByArea: Record<string, number> = {}
  const publicByArea: Record<string, number> = {}
  let first: number | null = null
  let last: number | null = null
  for (const record of inRange) {
    const klass = `${Math.min(5, Math.max(2, Math.floor(record.status / 100)))}xx` as keyof typeof status
    status[klass] += 1
    // Sem espalhar o vetor em Math.min/max: exportações grandes estouram a pilha (Codex #1347).
    if (record.at !== null) {
      if (first === null || record.at < first) first = record.at
      if (last === null || record.at > last) last = record.at
    }
    const area = requestArea(record.path)
    if (area === 'health') {
      health.push(record.latencyMs)
      continue
    }
    overall.push(record.latencyMs)
    if (record.at !== null) {
      const day = new Date(record.at).toISOString().slice(0, 10)
      perDay[day] = (perDay[day] ?? 0) + 1
    }
    const list = byArea.get(area) ?? []
    list.push(record.latencyMs)
    byArea.set(area, list)
    const moduleArea = area !== 'core' && area !== 'unclassified'
    if (record.authenticated === false) {
      if (moduleArea) publicByArea[area] = (publicByArea[area] ?? 0) + 1
      continue
    }
    if (record.status < 400) successByArea[area] = (successByArea[area] ?? 0) + 1
    if (moduleArea) guarded.push(record.latencyMs)
  }
  return {
    requests: inRange.length,
    firstAt: first === null ? null : new Date(first).toISOString(),
    lastAt: last === null ? null : new Date(last).toISOString(),
    spanDays: first === null || last === null ? 0 : Math.round(((last - first) / DAY_MS) * 100) / 100,
    perDay: Object.fromEntries(Object.entries(perDay).sort(([a], [b]) => a.localeCompare(b))),
    status,
    health: latencyStats(health),
    overall: latencyStats(overall),
    byArea: Object.fromEntries([...byArea.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([area, values]) => [area, latencyStats(values)])),
    guarded: latencyStats(guarded),
    successByArea: Object.fromEntries(Object.entries(successByArea).sort(([a], [b]) => a.localeCompare(b))),
    publicByArea: Object.fromEntries(Object.entries(publicByArea).sort(([a], [b]) => a.localeCompare(b))),
  }
}

/** Lê uma exportação de logs (uma linha por registro) e devolve só as requisições, sem identificadores. */
export function parseHttpRequestLines(text: string): HttpRequestRecord[] {
  const records: HttpRequestRecord[] = []
  for (const raw of String(text).split(/\r?\n/)) {
    // eslint-disable-next-line no-control-regex
    const line = raw.replace(/\u001b\[[0-9;]*m/g, '').trim()
    if (!line.includes('http_request')) continue
    const record = toRecord(tryJson(line) ?? embeddedJson(line))
    if (record) records.push(record)
  }
  return records
}

/** Converte um registro de log (puro, Railway com `attributes` ou com `message`) em requisição. */
export function toRecord(value: unknown): HttpRequestRecord | null {
  if (!value || typeof value !== 'object') return null
  const outer = value as Record<string, unknown>
  const fields = logEventFields(outer)
  if (fields.event !== 'http_request') return null
  const route = typeof fields.route === 'string' ? fields.route : ''
  const space = route.indexOf(' ')
  if (space <= 0) return null
  const status = Number(fields.status)
  const latencyMs = Number(fields.latencyMs)
  if (!Number.isInteger(status) || status < 100 || status > 599 || !Number.isFinite(latencyMs) || latencyMs < 0) return null
  const stamp = typeof outer.timestamp === 'string' ? Date.parse(outer.timestamp) : NaN
  return { at: Number.isFinite(stamp) ? stamp : null, method: route.slice(0, space).toUpperCase(), path: normalizeRequestPath(route.slice(space + 1)), status, latencyMs, authenticated: authenticatedFrom(fields) }
}

/** `authenticated` da exportação segura; senão, presença de `userId` no log bruto; senão, desconhecido. */
function authenticatedFrom(fields: Record<string, unknown>): boolean | null {
  if (typeof fields.authenticated === 'boolean') return fields.authenticated
  if (!('userId' in fields)) return null
  const user = fields.userId
  return typeof user === 'string' ? user.length > 0 && user !== 'null' : user !== null && user !== undefined
}

/**
 * Campos do evento de um registro de log: do próprio objeto, de `attributes` (lista `{key,value}` com
 * valores em JSON, ou objeto) ou do JSON em `message` (com ou sem prefixo do Nest). Usado também pelo
 * leitor dos eventos do modo sombra (`parseShadowLogLines`).
 */
export function logEventFields(outer: Record<string, unknown>): Record<string, unknown> {
  if (outer.event !== undefined) return outer
  const attributes = outer.attributes
  if (Array.isArray(attributes)) {
    const fields: Record<string, unknown> = {}
    for (const entry of attributes) {
      if (!entry || typeof entry !== 'object') continue
      const { key, value } = entry as { key?: unknown; value?: unknown }
      if (typeof key !== 'string') continue
      // A Railway devolve cada valor como JSON (`"\"GET /v1/x\""`, `"200"`).
      fields[key] = typeof value === 'string' ? (tryJson(value) ?? value) : value
    }
    if (fields.event !== undefined) return fields
  } else if (attributes && typeof attributes === 'object' && (attributes as { event?: unknown }).event !== undefined) {
    return attributes as Record<string, unknown>
  }
  if (typeof outer.message === 'string') {
    const inner = tryJson(outer.message) ?? embeddedJson(outer.message)
    if (inner && typeof inner === 'object') return inner as Record<string, unknown>
  }
  return outer
}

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
