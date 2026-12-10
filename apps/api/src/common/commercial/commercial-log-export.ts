import { createHash } from 'crypto'
import { parseShadowLogLines } from './commercial-shadow-aggregate'
import { toRecord } from './commercial-traffic-baseline'

/**
 * Lote O — exportação **segura** dos logs da API para o aceite da I-4.
 *
 * A Railway guarda os logs por 7 dias no plano da homologação (Hobby/Trial; 30 no Pro), a mesma duração
 * mínima da observação. Por isso os logs precisam ser exportados durante a janela, e o arquivo exportado
 * fica fora da Railway. Esta função reduz cada linha ao mínimo que os relatórios usam:
 *
 * - eventos do modo sombra (`commercial.shadow.*`, `commercial.enforce.deny`), com o `orgId` trocado por um
 *   pseudônimo (`org_` + 12 hexadecimais de SHA-256 com sal): o relatório só conta organizações distintas;
 * - `http_request` reduzido a `{event, timestamp, route, status, latencyMs, authenticated}`, com a rota
 *   normalizada (sem query, ids trocados por `:id`) e só um booleano de sessão; `orgId`, `userId`, `ip`,
 *   `userAgent`, `requestId` e `traceId` saem.
 *
 * Qualquer outra linha é descartada. Sem segredo: o sal é escolhido pelo proprietário na exportação (o
 * mesmo em todos os dias da janela, para a contagem de organizações distintas não dobrar).
 */
export type SanitizedLine =
  | { event: 'http_request'; timestamp: string | null; route: string; status: number; latencyMs: number; authenticated: boolean | null }
  | Record<string, unknown>

const SHADOW_KEEP = new Set(['event', 'instance', 'stage', 'build', 'startedAt', 'at', 'seq', 'reason', 'evaluated', 'allowed', 'wouldDeny', 'denied', 'resolutionFailures', 'organizationsWouldDeny', 'protectedDecisions', 'byModule', 'keys', 'overflow', 'wouldDenyRate', 'accepted', 'failures', 'role', 'route', 'area', 'missing', 'mode', 'error', 'orgId'])

export function pseudonymizeOrg(orgId: unknown, salt: string): string | undefined {
  if (typeof orgId !== 'string' || !orgId) return undefined
  return `org_${createHash('sha256').update(`${salt}:${orgId}`).digest('hex').slice(0, 12)}`
}

/** Uma linha exportada (texto) → linha segura (objeto) ou `null` para descartar. */
export function sanitizeLogLine(line: string, salt: string): SanitizedLine | null {
  if (!salt || salt.length < 8) throw new Error('sal ausente ou curto (mínimo 8 caracteres)')
  if (line.includes('http_request')) {
    let parsed: unknown = null
    try {
      parsed = JSON.parse(line)
    } catch {
      const start = line.indexOf('{')
      const end = line.lastIndexOf('}')
      if (start >= 0 && end > start) {
        try {
          parsed = JSON.parse(line.slice(start, end + 1))
        } catch {
          parsed = null
        }
      }
    }
    const record = toRecord(parsed)
    if (record) {
      return {
        event: 'http_request',
        timestamp: record.at === null ? null : new Date(record.at).toISOString(),
        route: `${record.method} ${record.path}`,
        status: record.status,
        latencyMs: record.latencyMs,
        // Só o fato de haver sessão (a guarda comercial ignora rotas públicas); nunca o usuário.
        authenticated: record.authenticated,
      }
    }
  }
  const [shadow] = parseShadowLogLines(line)
  if (!shadow || typeof shadow !== 'object') return null
  const kept: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(shadow as Record<string, unknown>)) {
    if (!SHADOW_KEEP.has(key)) continue
    kept[key] = key === 'orgId' ? pseudonymizeOrg(value, salt) : value
  }
  // A rota do evento do modo sombra já é o modelo (`GET /finance/charges/stats`); normaliza por garantia.
  if (typeof kept.route === 'string') {
    const space = kept.route.indexOf(' ')
    if (space > 0) kept.route = `${kept.route.slice(0, space)} ${normalizeShadowRoute(kept.route.slice(space + 1))}`
  }
  return kept
}

function normalizeShadowRoute(path: string): string {
  return path.split(/[?#]/)[0].split('/').map((segment) => (/^[0-9a-f-]{16,}$/i.test(segment) || /^[0-9]+$/.test(segment) ? ':id' : segment)).join('/')
}

export function sanitizeLogText(text: string, salt: string): { lines: SanitizedLine[]; read: number; kept: number } {
  const lines: SanitizedLine[] = []
  let read = 0
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw.trim()) continue
    read += 1
    const safe = sanitizeLogLine(raw, salt)
    if (safe) lines.push(safe)
  }
  return { lines, read, kept: lines.length }
}
