/**
 * §37 (AUD-35) — minimization of what leaves for external monitoring (Sentry). Privacy by design (AUD-05): an error
 * report needs the stack, route, status and request id — never credentials, request bodies, customer data or amounts.
 * Pure function used by `beforeSend`; the error itself (type, message, stack) is kept.
 */
const SECRET_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-auth-token', 'x-access-token',
  'stripe-signature', 'x-webhook-secret', 'x-hub-signature', 'x-hub-signature-256', 'x-signature', 'idempotency-key',
  'x-forwarded-for', 'x-real-ip',
])
/** Keys whose values are credentials, personal data or financial amounts (matched on the key name, case-insensitive). */
const SENSITIVE_KEY = /pass(word)?|secret|token|signature|api[-_]?key|authorization|cookie|session|cpf|cnpj|document|email|phone|whatsapp|address|cents$|amount|price|total|balance|card|iban|pix/i
const REDACTED = '[removido]'
/** URL parameters that carry free text typed by users (customer names in searches). */
const URL_FREE_TEXT = /^(search|q|query|name|term)$/i

/** A query vem do cliente: um "%" solto não pode derrubar quem só queria registrar a requisição. */
function decodeKey(key: string): string {
  try {
    return decodeURIComponent(key)
  } catch {
    return key
  }
}

/** "/x?token=abc&page=2" → "/x?token=[removido]&page=2": parameter names stay (useful for debugging), sensitive values go. */
export function sanitizeUrl(url: unknown): unknown {
  if (typeof url !== 'string' || !url.includes('?')) return url
  const [path, query] = url.split('?', 2)
  const params = query.split('&').map((pair) => {
    const [key] = pair.split('=', 1)
    return SENSITIVE_KEY.test(decodeKey(key)) || URL_FREE_TEXT.test(decodeKey(key)) || /^[0-9a-f-]{32,}$/i.test(pair.slice(key.length + 1)) ? `${key}=${REDACTED}` : pair
  })
  return `${path}?${params.join('&')}`
}

export function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return REDACTED
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeValue(v, depth + 1))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) =>
    [k, SENSITIVE_KEY.test(k) ? REDACTED : k === 'url' ? sanitizeUrl(v) : sanitizeValue(v, depth + 1)]))
}

type SentryLikeEvent = {
  request?: { headers?: Record<string, unknown>; cookies?: unknown; data?: unknown; query_string?: unknown; url?: string; env?: unknown }
  user?: Record<string, unknown>
  extra?: Record<string, unknown>
  contexts?: Record<string, unknown>
  breadcrumbs?: Array<{ data?: unknown; message?: string }>
  [key: string]: unknown
}

export function sanitizeSentryEvent<T extends SentryLikeEvent>(event: T): T {
  const out: SentryLikeEvent = { ...event }
  if (event.request) {
    const { cookies: _c, data: _d, env: _e, ...request } = event.request
    out.request = {
      ...request,
      ...(request.headers ? { headers: Object.fromEntries(Object.entries(request.headers).filter(([k]) => !SECRET_HEADERS.has(k.toLowerCase()))) } : {}),
      ...(request.url ? { url: sanitizeUrl(request.url) as string } : {}),
      ...(request.query_string !== undefined ? { query_string: typeof request.query_string === 'string' ? (sanitizeUrl(`?${request.query_string}`) as string).slice(1) : sanitizeValue(request.query_string) } : {}),
    }
  }
  // Identify the user by id and organization only (no e-mail, name or IP address).
  if (event.user) out.user = Object.fromEntries(Object.entries(event.user).filter(([k]) => k === 'id' || k === 'orgId'))
  if (event.extra) out.extra = sanitizeValue(event.extra) as Record<string, unknown>
  if (event.contexts) out.contexts = sanitizeValue(event.contexts) as Record<string, unknown>
  if (event.breadcrumbs) out.breadcrumbs = event.breadcrumbs.map((b) => ({ ...b, ...(b.data !== undefined ? { data: sanitizeValue(b.data) } : {}) }))
  return out as T
}
