import { createHash, randomUUID } from 'crypto'
import { Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common'
import type IORedis from 'ioredis'
import { THROTTLE_REDIS_CLIENT_OPTIONS } from '../common/throttling/redis-throttler.storage'
import { isLumaTester, readLumaTestMode, type LumaTestMode } from './luma-test-mode'

/**
 * Livro de uso da Luma (Plano Mestre §15, L1-B).
 *
 * - A API é a autoridade dos limites: empresa e usuário vêm da sessão, nunca do corpo.
 * - Perguntas por usuário por dia e tokens por empresa por mês. Antes de CADA chamada ao provedor
 *   o BFF reserva aqui o teto de tokens daquela chamada; a reserva é atômica e conta contra o teto
 *   mensal na hora, então chamadas simultâneas não passam do limite (P2 do Codex na #1396).
 *   O acerto só soma o que passou da reserva: nada é devolvido.
 * - Toda reserva de tokens precisa do bilhete da pergunta (`questionId`), do mesmo usuário e da mesma
 *   empresa, válido por 15 minutos, com no máximo 2 chamadas e `LUMA_MAX_TOKENS_PER_QUESTION` tokens.
 *   Assim, quem chamar a rota direto não esgota o teto mensal da empresa sem gastar perguntas do
 *   próprio limite diário (auditoria de fechamento da L1-B).
 * - `LUMA_USAGE_STORAGE=redis`: contadores no Redis que já atende às filas e ao rate limit
 *   (`REDIS_URL`), numa conexão duplicada com opções de falha rápida, scripts Lua atômicos e TTL
 *   medido pelo Redis. Chaves com hash: nenhum id de empresa ou usuário em texto no Redis.
 * - Falha fechada: Redis fora do ar, ou modo `memory` em produção, responde 503 e a Luma não chama
 *   o provedor. O modo `memory` (padrão) serve a desenvolvimento e testes, por processo.
 * - Dia e mês em UTC.
 * - L1-C (motor nativo, sem modelo): o livro passa a contar perguntas por usuário e por empresa,
 *   leituras por pergunta e por empresa, e a concorrência (1 pergunta por usuário, N por empresa) com
 *   concessão que expira sozinha. As rotas de tokens ficam DESATIVADAS no controlador (410), sem
 *   exclusão; os métodos de tokens abaixo continuam só para os testes da L1-B e reativação futura
 *   por decisão do proprietário.
 */
export type LumaUsageStorageMode = 'memory' | 'redis'

export type LumaUsageConfig = {
  mode: LumaUsageStorageMode
  production: boolean
  maxQuestionsPerUserPerDay: number
  maxTokensPerOrganizationPerMonth: number
  /** Maior reserva aceita para uma chamada (entrada estimada + teto de saída). */
  maxTokensPerCall: number
  /** Soma das reservas de uma pergunta (planejamento + redação). */
  maxTokensPerQuestion: number
  /** L1-C (motor nativo): perguntas por empresa por dia. */
  maxQuestionsPerOrganizationPerDay: number
  /** L1-C: leituras na API por pergunta (pior caso do catálogo: 8). */
  maxReadsPerQuestion: number
  /** L1-C: leituras na API por empresa por dia. */
  maxReadsPerOrganizationPerDay: number
  /** L1-C: perguntas simultâneas por empresa (por usuário é sempre 1). */
  maxConcurrentPerOrganization: number
  /** L1-D1.1: perguntas simultâneas em toda a plataforma, somando as réplicas (Resource Guardian). */
  maxConcurrentGlobal: number
  /** L1-D1.1: fração de `maxmemory` do Redis acima da qual o contexto de conversa deixa de ser gravado. */
  maxRedisMemoryRatio: number
  /** L1-C: validade da concessão de concorrência (expira sozinha se o BFF cair). */
  questionLeaseMs: number
  ingressEnabled?: boolean
  keyPrefix: string
}

const positiveInt = (raw: string | undefined, fallback: number, max: number) => {
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback
}

export function readLumaUsageConfig(env: NodeJS.ProcessEnv = process.env): LumaUsageConfig {
  const rawMode = (env.LUMA_USAGE_STORAGE ?? '').trim().toLowerCase()
  if (rawMode && rawMode !== 'redis' && rawMode !== 'memory') {
    throw new Error('LUMA_USAGE_STORAGE must be "redis" or "memory"')
  }
  const nodeEnv = (env.NODE_ENV ?? 'development').trim() || 'development'
  return {
    mode: (rawMode || 'memory') as LumaUsageStorageMode,
    production: nodeEnv === 'production',
    maxQuestionsPerUserPerDay: positiveInt(env.LUMA_MAX_QUESTIONS_PER_USER_PER_DAY, 30, 500),
    maxTokensPerOrganizationPerMonth: positiveInt(env.LUMA_MAX_TOKENS_PER_ORG_PER_MONTH, 200_000, 50_000_000),
    maxTokensPerCall: positiveInt(env.LUMA_MAX_TOKENS_PER_CALL, 8_000, 32_000),
    maxTokensPerQuestion: positiveInt(env.LUMA_MAX_TOKENS_PER_QUESTION, 12_000, 64_000),
    maxQuestionsPerOrganizationPerDay: positiveInt(env.LUMA_MAX_QUESTIONS_PER_ORG_PER_DAY, 600, 50_000),
    maxReadsPerQuestion: positiveInt(env.LUMA_MAX_READS_PER_QUESTION, 8, 20),
    maxReadsPerOrganizationPerDay: positiveInt(env.LUMA_MAX_READS_PER_ORG_PER_DAY, 5_000, 500_000),
    maxConcurrentPerOrganization: positiveInt(env.LUMA_MAX_CONCURRENT_PER_ORG, 4, 50),
    maxConcurrentGlobal: positiveInt(env.LUMA_MAX_CONCURRENT_GLOBAL, 32, 500),
    maxRedisMemoryRatio: Math.min(0.99, Math.max(0.5, Number(env.LUMA_MAX_REDIS_MEMORY_RATIO) || 0.9)),
    ingressEnabled: env.LUMA_INGRESS_ENABLED === 'true',
    questionLeaseMs: positiveInt(env.LUMA_QUESTION_LEASE_MS, 30_000, 120_000),
    keyPrefix: `nexogestao:${nodeEnv}:luma:v1:`,
  }
}

export const LUMA_USAGE_UNAVAILABLE_MESSAGE = 'Controle de uso da Luma indisponível.'

export class LumaUsageUnavailableException extends ServiceUnavailableException {
  constructor() {
    super(LUMA_USAGE_UNAVAILABLE_MESSAGE)
  }
}

export type QuestionReservation = { granted: true; questionId: string } | { granted: false; reason: 'user_daily_limit' }
export type NativeBegin =
  | { granted: true; questionId: string; context?: string | null; lab?: true }
  | { granted: false; reason: 'user_daily_limit' | 'organization_daily_limit' | 'busy_user' | 'busy_organization' | 'busy_global' | 'ingress_cancelled' }
export type NativeReads = { granted: true } | { granted: false; reason: 'question_reads' | 'organization_daily_reads' | 'question_invalid' }
export type TokenReservation =
  | { granted: true; reservationId: string }
  | { granted: false; reason: 'organization_monthly_limit' | 'question_budget' | 'question_invalid' }

/** Chamadas ao provedor por pergunta: planejamento e redação. */
export const LUMA_MAX_CALLS_PER_QUESTION = 2

const DAY_MS = 86_400_000
const QUESTION_TTL_MS = 2 * DAY_MS
const TOKENS_TTL_MS = 40 * DAY_MS
const RESERVATION_TTL_MS = 15 * 60_000
const TICKET_TTL_MS = 15 * 60_000

/** KEYS[1] contador do dia, KEYS[2] bilhete da pergunta. ARGV: limite, ttl do dia, ttl do bilhete. */
const QUESTION_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return {0, used} end
used = redis.call('INCR', KEYS[1])
if used == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
redis.call('HSET', KEYS[2], 'calls', 0, 'tokens', 0)
redis.call('PEXPIRE', KEYS[2], ARGV[3])
return {1, used}
`

/**
 * KEYS[1] tokens do mês, KEYS[2] reserva, KEYS[3] bilhete da pergunta.
 * ARGV: teto do mês, estimativa, ttl do mês, ttl da reserva, chamadas por pergunta, tokens por pergunta, id da pergunta.
 * Retorna {1, total} reservado, {0, total} teto do mês, {-1, 0} bilhete inválido, {-2, 0} pergunta esgotada.
 */
const RESERVE_SCRIPT = `
if redis.call('EXISTS', KEYS[3]) == 0 then return {-1, 0} end
local estimate = tonumber(ARGV[2])
local calls = tonumber(redis.call('HGET', KEYS[3], 'calls') or '0')
local spent = tonumber(redis.call('HGET', KEYS[3], 'tokens') or '0')
if calls >= tonumber(ARGV[5]) or spent + estimate > tonumber(ARGV[6]) then return {-2, 0} end
local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used + estimate > tonumber(ARGV[1]) then return {0, used} end
used = redis.call('INCRBY', KEYS[1], estimate)
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end
redis.call('SET', KEYS[2], estimate .. '|' .. ARGV[7], 'PX', ARGV[4])
redis.call('HINCRBY', KEYS[3], 'calls', 1)
redis.call('HINCRBY', KEYS[3], 'tokens', estimate)
return {1, used}
`

/**
 * Acerto de uso único. KEYS[1] tokens do mês, KEYS[2] reserva, KEYS[3] bilhete da pergunta.
 * ARGV: tokens informados, ttl do mês, tokens por pergunta, id da pergunta.
 * O excedente só entra até o teto por pergunta (P1 do Codex na #1402): como o valor informado vem
 * de uma rota que qualquer sessão alcança, ele nunca passa do que a pergunta poderia gastar.
 * Reserva de outra pergunta, ou já acertada, não muda nada.
 */
const SETTLE_SCRIPT = `
local value = redis.call('GET', KEYS[2])
if not value then return {0, 0} end
local sep = string.find(value, '|', 1, true)
if not sep then return {0, 0} end
local reserved = tonumber(string.sub(value, 1, sep - 1))
if string.sub(value, sep + 1) ~= ARGV[4] then return {0, 0} end
redis.call('DEL', KEYS[2])
local extra = tonumber(ARGV[1]) - reserved
if extra <= 0 or redis.call('EXISTS', KEYS[3]) == 0 then return {1, 0} end
local room = tonumber(ARGV[3]) - tonumber(redis.call('HGET', KEYS[3], 'tokens') or '0')
if room <= 0 then return {1, 0} end
if extra > room then extra = room end
redis.call('INCRBY', KEYS[1], extra)
if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
redis.call('HINCRBY', KEYS[3], 'tokens', extra)
return {1, extra}
`

/**
 * L1-C — início de uma pergunta do motor nativo, atômico.
 * KEYS: [1] perguntas do usuário no dia, [2] perguntas da empresa no dia, [3] trava do usuário,
 *       [4] perguntas em andamento da empresa (ZSET: membro = pergunta, nota = vencimento), [5] bilhete,
 *       [6] vínculo, [7] contextos da sessão, [8] barreira temporária da fila.
 * ARGV: [1] limite usuário/dia, [2] limite empresa/dia, [3] ttl do dia, [4] concessão (ms), [5] agora (ms),
 *       [6] simultâneas por empresa, [7] id da pergunta, [8] conversa, [9] sessão, [10] validade do contexto, [11] passou pela fila.
 * Retorna {1, 0, contexto} concedida, {-3} usuário ocupado, {-4} empresa ocupada, {0} limite do usuário, {-1} limite da empresa.
 * O relógio é o do Redis (TIME) quando disponível; ARGV[5] só serve de reserva.
 */
const NATIVE_BEGIN_SCRIPT = `
-- Uma limpeza em outra réplica durante a espera impede o vínculo e o consumo de cota.
if ARGV[11] == '1' and redis.call('EXISTS', KEYS[8]) == 1 then return {-5, 0} end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
if redis.call('EXISTS', KEYS[3]) == 1 then return {-3, 0} end
redis.call('ZREMRANGEBYSCORE', KEYS[4], '-inf', now)
if redis.call('ZCARD', KEYS[4]) >= tonumber(ARGV[6]) then return {-4, 0} end
local userUsed = tonumber(redis.call('GET', KEYS[1]) or '0')
if userUsed >= tonumber(ARGV[1]) then return {0, userUsed} end
local orgUsed = tonumber(redis.call('GET', KEYS[2]) or '0')
if orgUsed >= tonumber(ARGV[2]) then return {-1, orgUsed} end
-- Mesmo slot da empresa. Ler antes das escritas evita conceder se o HASH estiver inválido.
local context = ''
if ARGV[8] ~= '' then
  local value = redis.call('HGET', KEYS[7], ARGV[8])
  if value then
    local ts, body = string.match(value, '^c(%d+)|(.*)$')
    if ts and now - tonumber(ts) <= tonumber(ARGV[10]) then context = body end
  end
end
if redis.call('INCR', KEYS[1]) == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end
if redis.call('INCR', KEYS[2]) == 1 then redis.call('PEXPIRE', KEYS[2], ARGV[3]) end
redis.call('SET', KEYS[3], ARGV[7], 'PX', ARGV[4])
redis.call('ZADD', KEYS[4], now + tonumber(ARGV[4]), ARGV[7])
redis.call('PEXPIRE', KEYS[4], ARGV[4])
redis.call('HSET', KEYS[5], 'reads', 0)
redis.call('PEXPIRE', KEYS[5], ARGV[4])
-- L1-D1.1: vínculo pergunta→conversa criado junto da admissão (P2 do Codex na #1407): uma limpeza
-- que chegue depois o desfaz, e nada a recria.
if ARGV[8] ~= '' then redis.call('SET', KEYS[6], ARGV[7] .. '|' .. ARGV[9] .. '|' .. ARGV[8], 'PX', ARGV[4]) end
return {1, 0, context}
`

/**
 * L1-D1.1 — vaga global (todas as empresas e réplicas). Chave própria, fora do hash tag da empresa.
 * KEYS: [1] ZSET global. ARGV: [1] máximo, [2] concessão (ms), [3] pergunta. Retorna {1} ou {0, em uso}.
 * A vaga vence sozinha com a concessão; o fim da pergunta a devolve antes.
 */
const GLOBAL_ACQUIRE_SCRIPT = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
local used = redis.call('ZCARD', KEYS[1])
if used >= tonumber(ARGV[1]) then return {0, used} end
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return {1, used + 1}
`

/**
 * L1-C — reserva de leituras de uma pergunta, antes de ler.
 * KEYS: [1] bilhete, [2] leituras da empresa no dia. ARGV: [1] quantidade, [2] por pergunta, [3] empresa/dia, [4] ttl do dia.
 * Retorna {1} concedida, {-1} bilhete inválido/vencido, {-2} teto da pergunta, {0} teto da empresa.
 */
const NATIVE_READS_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 0 then return {-1, 0} end
local count = tonumber(ARGV[1])
local reads = tonumber(redis.call('HGET', KEYS[1], 'reads') or '0')
if reads + count > tonumber(ARGV[2]) then return {-2, reads} end
local used = tonumber(redis.call('GET', KEYS[2]) or '0')
if used + count > tonumber(ARGV[3]) then return {0, used} end
redis.call('HINCRBY', KEYS[1], 'reads', count)
if redis.call('INCRBY', KEYS[2], count) == count then redis.call('PEXPIRE', KEYS[2], ARGV[4]) end
return {1, used + count}
`

/**
 * L1-C — fim da pergunta: libera a trava (só se for desta pergunta), sai das perguntas em andamento e
 * apaga o bilhete. KEYS: [1] trava do usuário, [2] ZSET da empresa, [3] bilhete, [4] vínculo. ARGV: [1] id da pergunta.
 */
const NATIVE_FINISH_SCRIPT = `
local bound = redis.call('GET', KEYS[4])
if bound and string.sub(bound, 1, string.len(ARGV[1]) + 1) == (ARGV[1] .. '|') then redis.call('DEL', KEYS[4]) end
local released = 0
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]); released = 1 end
redis.call('ZREM', KEYS[2], ARGV[1])
redis.call('DEL', KEYS[3])
return {1, released}
`

/**
 * L1-D1 — fim da pergunta que também guarda o contexto da conversa, atômico.
 * KEYS: [1] trava, [2] ZSET da empresa, [3] bilhete, [4] contextos da sessão (HASH: conversa → valor),
 *       [5] vínculo da pergunta em andamento com a sua conversa ("pergunta|conversa").
 * ARGV: [1] pergunta, [2] conversa, [3] contexto, [4] validade (ms), [5] máximo de conversas por sessão,
 *       [6] sessão. Vínculo: "pergunta|sessão|conversa".
 * Valores: "c<ms>|<contexto>"; cada entrada vence sozinha em 15 minutos desde a sua gravação, e as
 * vencidas saem antes de contar o limite. Só guarda se o bilhete ainda existia (pergunta viva, do
 * mesmo usuário) E o vínculo com a conversa continua de pé: limpar a conversa ou sair do app desfaz o
 * vínculo, então uma resposta atrasada não recria nada — sem marcas acumuladas (L1-D1.1).
 * Retorna {liberada, guardado}.
 */
const NATIVE_FINISH_SAVE_SCRIPT = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local released = 0
if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('DEL', KEYS[1]); released = 1 end
redis.call('ZREM', KEYS[2], ARGV[1])
local live = redis.call('EXISTS', KEYS[3])
redis.call('DEL', KEYS[3])
local bound = redis.call('GET', KEYS[5]) == (ARGV[1] .. '|' .. ARGV[6] .. '|' .. ARGV[2])
if bound then redis.call('DEL', KEYS[5]) end
if live == 0 or not bound then return {released, 0} end
local all = redis.call('HGETALL', KEYS[4])
local count = 0
for i = 1, #all, 2 do
  local field, value = all[i], all[i + 1]
  local ts = tonumber(string.match(value, '^c(%d+)|'))
  if not ts or now - ts > tonumber(ARGV[4]) then
    redis.call('HDEL', KEYS[4], field)
  elseif field ~= ARGV[2] then
    count = count + 1
  end
end
if count >= tonumber(ARGV[5]) then return {released, 0} end
redis.call('HSET', KEYS[4], ARGV[2], 'c' .. now .. '|' .. ARGV[3])
redis.call('PEXPIRE', KEYS[4], ARGV[4])
return {released, 1}
`

/**
 * L1-D1.1 — "Limpar conversa": apaga o contexto da conversa e desfaz o vínculo da pergunta em andamento
 * com ela. Uma única barreira curta por sessão cobre esperas ainda sem vínculo.
 * KEYS: [1] contextos da sessão, [2] vínculo, [3] barreira. ARGV: [1] conversa, [2] sessão, [3] TTL da barreira.
 */
const CONTEXT_CLEAR_SCRIPT = `
if tonumber(ARGV[3]) > 0 then redis.call('SET', KEYS[3], '1', 'PX', ARGV[3]) end
redis.call('HDEL', KEYS[1], ARGV[1])
local bound = redis.call('GET', KEYS[2])
if bound then
  local session, conversation = string.match(bound, '^[^|]*|([^|]*)|(.*)$')
  if session == ARGV[2] and conversation == ARGV[1] then redis.call('DEL', KEYS[2]) end
end
return {1, 1}
`

/**
 * L1-D1.1 — saída do app: apaga as conversas da sessão e só o vínculo da pergunta DESTA sessão
 * (P2 do Codex na #1407: outra sessão do mesmo usuário segue intacta).
 * KEYS: [1] contextos da sessão, [2] vínculo, [3] barreira. ARGV: [1] sessão, [2] TTL da barreira.
 */
const CONTEXT_CLEAR_SESSION_SCRIPT = `
if tonumber(ARGV[2]) > 0 then redis.call('SET', KEYS[3], '1', 'PX', ARGV[2]) end
redis.call('DEL', KEYS[1])
local bound = redis.call('GET', KEYS[2])
if bound and string.match(bound, '^[^|]*|([^|]*)|') == ARGV[1] then redis.call('DEL', KEYS[2]) end
return {1, 1}
`

export const LUMA_USAGE_REDIS_CLIENT_OPTIONS = { ...THROTTLE_REDIS_CLIENT_OPTIONS, connectionName: 'nexogestao-luma-usage' } as const

type LumaRedisClient = Pick<IORedis, 'defineCommand' | 'status' | 'connect' | 'quit' | 'disconnect' | 'on' | 'once' | 'removeListener'> & {
  lumaQuestion?: (key: string, ticketKey: string, limit: number, ttlMs: number, ticketTtlMs: number) => Promise<unknown>
  lumaReserve?: (
    tokensKey: string, reservationKey: string, ticketKey: string,
    cap: number, estimate: number, ttlMs: number, reservationTtlMs: number, maxCalls: number, maxPerQuestion: number, questionId: string,
  ) => Promise<unknown>
  lumaSettle?: (tokensKey: string, reservationKey: string, ticketKey: string, actual: number, ttlMs: number, maxPerQuestion: number, questionId: string) => Promise<unknown>
  lumaNativeBegin?: (
    userDay: string, orgDay: string, lock: string, inflight: string, ticket: string, binding: string, contexts: string, fence: string,
    userLimit: number, orgLimit: number, dayTtlMs: number, leaseMs: number, nowMs: number, orgConcurrency: number, questionId: string, conversationId: string, session: string, ttlMs: number, queued: number,
  ) => Promise<unknown>
  lumaNativeReads?: (ticket: string, orgReads: string, count: number, perQuestion: number, perOrgDay: number, dayTtlMs: number) => Promise<unknown>
  lumaNativeFinish?: (lock: string, inflight: string, ticket: string, binding: string, questionId: string) => Promise<unknown>
  lumaNativeFinishSave?: (lock: string, inflight: string, ticket: string, contexts: string, binding: string, questionId: string, conversationId: string, context: string, ttlMs: number, maxConversations: number, session: string) => Promise<unknown>
  lumaContextClear?: (contexts: string, binding: string, fence: string, conversationId: string, session: string, ttl: number) => Promise<unknown>
  lumaContextClearSession?: (contexts: string, binding: string, fence: string, session: string, ttl: number) => Promise<unknown>
  lumaGlobalAcquire?: (global: string, max: number, leaseMs: number, questionId: string) => Promise<unknown>
  zrem?: (key: string, member: string) => Promise<number>
  zcard?: (key: string) => Promise<number>
  info?: (section: string) => Promise<string>
  scan?: (cursor: string, ...args: Array<string | number>) => Promise<[string, string[]]>
  del?: (...keys: string[]) => Promise<number>
}

/**
 * L1-D1 — memória de conversa da Luma. A API guarda só um texto opaco do BFF (estrutura dos três
 * últimos turnos, sem pergunta, resposta, valores ou permissões), por empresa, usuário, sessão (hash
 * do token) e conversa (id aleatório da tela). Expira 15 minutos depois da última pergunta.
 */
// Cobre fila (3 s), /me e o início assinado. Não guarda texto, ID de conversa ou credencial.
const INGRESS_FENCE_MS = 30_000
export const LUMA_CONTEXT_TTL_MS = 15 * 60 * 1000
/** L1-D1.1: monitor a cada minuto; resumo a cada 15 voltas (15 minutos). */
export const LUMA_MONITOR_INTERVAL_MS = 60_000
export const LUMA_SUMMARY_EVERY_TICKS = 15
export const LUMA_CONTEXT_MAX_BYTES = 2048
export const LUMA_CONTEXT_MAX_CONVERSATIONS = 8
export const LUMA_CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Só ASCII imprimível (o BFF serializa ids do catálogo); nada além disso é aceito. */
export const LUMA_CONTEXT_VALUE = /^[\x20-\x7e]{1,2048}$/
const SESSION_DIGEST = /^[0-9a-f]{32}$/

export type LumaConversationRef = { session: string; conversationId: string }

/** Sessão = hash do token da sessão (o token nunca é guardado). */
export const lumaSessionDigest = (token: string) => createHash('sha256').update(`luma-session:${token}`).digest('hex').slice(0, 32)

const validConversation = (ref: LumaConversationRef | null | undefined): ref is LumaConversationRef =>
  Boolean(ref && SESSION_DIGEST.test(ref.session) && LUMA_CONVERSATION_ID.test(ref.conversationId))

const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)
const RESERVATION_ID = /^(\d{4}-\d{2})\.([0-9a-f-]{36})$/
const QUESTION_ID = /^(\d{4}-\d{2}-\d{2})\.([0-9a-f-]{36})$/

function pair(reply: unknown): [number, number] {
  if (!Array.isArray(reply) || reply.length !== 2) throw new Error('unexpected luma usage reply')
  const values = reply.map((v) => Number(v))
  if (!values.every(Number.isFinite)) throw new Error('unexpected luma usage reply')
  return [values[0], values[1]]
}

export class LumaUsageStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('LumaUsageStore')
  private readonly client: LumaRedisClient | null
  private readonly memory = new Map<string, { value: number; expiresAt: number }>()
  private readonly tickets = new Map<string, { calls: number; tokens: number; expiresAt: number }>()
  private readonly reservationQuestion = new Map<string, string>()
  private readonly locks = new Map<string, { questionId: string; expiresAt: number }>()
  private readonly inflight = new Map<string, Map<string, number>>()
  private readonly nativeTickets = new Map<string, { reads: number; expiresAt: number }>()
  /** Modo memória: sessão → conversa → { instante, contexto }; vínculo pergunta→conversa por usuário. */
  private readonly contexts = new Map<string, Map<string, { at: number; value: string }>>()
  private readonly bindings = new Map<string, { questionId: string; conversationId: string; session: string; expiresAt: number }>()
  /** L1-D1.1: vagas globais no modo memória (um processo). */
  private readonly globalInflight = new Map<string, number>()
  /** §15.9: Laboratório no modo memória. */
  private readonly labMemory = new Map<string, unknown>()
  /** L1-D1.1: contadores agregados do resumo periódico (sem ids em claro). */
  private counters = new Map<string, number>()
  private orgQuestionsWindow = new Map<string, number>()
  /** L1-D1.1: Redis perto do limite de memória: o contexto de conversa deixa de ser gravado. */
  private contextSavesPaused = false
  private redisMemoryRatio: number | null = null
  private summaryTimer?: NodeJS.Timeout
  private ticks = 0
  private initialization?: Promise<void>
  private destroyed = false
  private connectTimeoutMs: number

  /** §15.9: modo de teste da homologação (cota de testadores, reset e Laboratório), com trava de produção. */
  readonly testMode: LumaTestMode

  constructor(readonly config: LumaUsageConfig, client?: LumaRedisClient | null, options: { connectTimeoutMs?: number; testMode?: LumaTestMode } = {}) {
    this.connectTimeoutMs = options.connectTimeoutMs ?? 3_000
    this.testMode = options.testMode ?? readLumaTestMode()
    this.client = config.mode === 'redis' ? client ?? null : null
    if (config.mode === 'redis' && !this.client) throw new Error('LUMA_USAGE_STORAGE=redis requires a Redis connection (REDIS_URL)')
    if (this.client) {
      this.client.defineCommand('lumaQuestion', { numberOfKeys: 2, lua: QUESTION_SCRIPT })
      this.client.defineCommand('lumaReserve', { numberOfKeys: 3, lua: RESERVE_SCRIPT })
      this.client.defineCommand('lumaSettle', { numberOfKeys: 3, lua: SETTLE_SCRIPT })
      this.client.defineCommand('lumaNativeBegin', { numberOfKeys: 8, lua: NATIVE_BEGIN_SCRIPT })
      this.client.defineCommand('lumaNativeReads', { numberOfKeys: 2, lua: NATIVE_READS_SCRIPT })
      this.client.defineCommand('lumaNativeFinish', { numberOfKeys: 4, lua: NATIVE_FINISH_SCRIPT })
      this.client.defineCommand('lumaNativeFinishSave', { numberOfKeys: 5, lua: NATIVE_FINISH_SAVE_SCRIPT })
      this.client.defineCommand('lumaContextClear', { numberOfKeys: 3, lua: CONTEXT_CLEAR_SCRIPT })
      this.client.defineCommand('lumaContextClearSession', { numberOfKeys: 3, lua: CONTEXT_CLEAR_SESSION_SCRIPT })
      this.client.defineCommand('lumaGlobalAcquire', { numberOfKeys: 1, lua: GLOBAL_ACQUIRE_SCRIPT })
      this.client.on('error', () => undefined)
    }
  }

  /** Duplica a conexão das filas (mesmo REDIS_URL), como o rate limit (C7.1). */
  static fromEnvironment(queueConnection?: IORedis | null, env: NodeJS.ProcessEnv = process.env) {
    const config = readLumaUsageConfig(env)
    const client = config.mode === 'redis' && queueConnection
      ? (queueConnection.duplicate(LUMA_USAGE_REDIS_CLIENT_OPTIONS) as unknown as LumaRedisClient)
      : null
    const testMode = readLumaTestMode(env)
    const store = new LumaUsageStore(config, client, { testMode })
    // Modo de teste: registra o estado (e o motivo, se ignorado) no boot, sem ids nem segredos.
    if ((env.LUMA_TEST_MODE ?? '').trim()) {
      new Logger('LumaTestMode')[testMode.enabled ? 'log' : 'warn'](`Modo de teste da Luma: ${testMode.reason}`)
    }
    return store
  }

  onModuleInit(): Promise<void> {
    // L1-D1.1: monitor a cada minuto (memória do Redis) e resumo a cada 15 minutos.
    if (!this.summaryTimer && process.env.NODE_ENV !== 'test') {
      this.summaryTimer = setInterval(() => void this.monitorTick(), LUMA_MONITOR_INTERVAL_MS)
      this.summaryTimer.unref?.()
    }
    if (!this.client) return Promise.resolve()
    this.initialization ??= this.connectBounded()
    return this.initialization
  }

  private count(name: string, by = 1) {
    this.counters.set(name, (this.counters.get(name) ?? 0) + by)
  }

  /** L1-D1.1: uma volta do monitor. Falhas aqui nunca afetam perguntas. */
  async monitorTick(): Promise<void> {
    this.ticks += 1
    try {
      await this.checkRedisMemory()
      if (this.ticks % LUMA_SUMMARY_EVERY_TICKS === 0) await this.logSummary()
    } catch {
      // monitor é melhor esforço
    }
  }

  /** Lê `INFO memory` e pausa a gravação de contexto perto do `maxmemory` (sem limite: nunca pausa). */
  async checkRedisMemory(): Promise<void> {
    if (!this.client?.info || this.client.status !== 'ready') return
    const info = await this.client.info('memory')
    const used = Number(/used_memory:(\d+)/.exec(info)?.[1])
    const max = Number(/maxmemory:(\d+)/.exec(info)?.[1])
    this.redisMemoryRatio = max > 0 && Number.isFinite(used) ? used / max : null
    const paused = this.redisMemoryRatio !== null && this.redisMemoryRatio > this.config.maxRedisMemoryRatio
    if (paused !== this.contextSavesPaused) {
      this.contextSavesPaused = paused
      this.logger.warn(paused ? 'Luma: Redis perto do limite de memória; contexto de conversa pausado' : 'Luma: memória do Redis normalizada; contexto de conversa retomado')
    }
  }

  /**
   * Resumo `luma_usage_summary`: contadores da janela, vagas globais em uso, cardinalidade das chaves da
   * Luma por tipo (SCAN limitado) e consumo por empresa só agregado (quantas empresas, maior volume).
   */
  async logSummary(): Promise<Record<string, unknown>> {
    const perOrg = [...this.orgQuestionsWindow.values()]
    const summary: Record<string, unknown> = {
      event: 'luma_usage_summary',
      mode: this.config.mode,
      counters: Object.fromEntries(this.counters),
      organizationsActive: perOrg.length,
      maxQuestionsPerOrganization: perOrg.length ? Math.max(...perOrg) : 0,
      globalInflight: await this.globalInflightNow().catch(() => null),
      contextSavesPaused: this.contextSavesPaused,
      redisMemoryRatio: this.redisMemoryRatio === null ? null : Math.round(this.redisMemoryRatio * 1000) / 1000,
      keys: await this.keyCardinality().catch(() => null),
    }
    this.counters = new Map()
    this.orgQuestionsWindow = new Map()
    this.logger.log(summary)
    return summary
  }

  private async globalInflightNow(): Promise<number> {
    if (this.client?.zcard) return this.client.zcard(this.globalKey())
    const t = Date.now()
    for (const [id, until] of this.globalInflight) if (until <= t) this.globalInflight.delete(id)
    return this.globalInflight.size
  }

  /** Contagem limitada das chaves da Luma por tipo (até 20 voltas de SCAN de 500). */
  async keyCardinality(): Promise<{ byType: Record<string, number>; complete: boolean } | null> {
    if (!this.client?.scan) return null
    const byType: Record<string, number> = {}
    let cursor = '0'
    let rounds = 0
    do {
      const [next, batch] = await this.client.scan(cursor, 'MATCH', `${this.config.keyPrefix}*`, 'COUNT', 500)
      for (const key of batch) {
        const type = key.slice(this.config.keyPrefix.length).split(':')[0] || '?'
        byType[type] = (byType[type] ?? 0) + 1
      }
      cursor = next
      rounds += 1
    } while (cursor !== '0' && rounds < 20)
    return { byType, complete: cursor === '0' }
  }

  private globalKey() {
    return `${this.config.keyPrefix}gi:{luma-global}`
  }

  /** L1-D1.1: devolve a vaga global da pergunta (melhor esforço: ela vence sozinha com a concessão). */
  private async releaseGlobal(questionId: string): Promise<void> {
    if (this.client?.zrem) {
      await this.redis(() => this.client!.zrem!(this.globalKey(), questionId)).catch(() => undefined)
      return
    }
    this.globalInflight.delete(questionId)
  }

  private async connectBounded() {
    const client = this.client
    if (!client) return
    this.logger.log('Livro de uso da Luma compartilhado via Redis (falha fechada)')
    let timer: NodeJS.Timeout | undefined
    let onReady: (() => void) | undefined
    await Promise.race([
      new Promise<void>((resolve) => { onReady = resolve; client.once('ready', resolve) }),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, this.connectTimeoutMs); timer.unref?.() }),
      client.connect().then(() => new Promise<never>(() => undefined), () => undefined),
    ])
    if (timer) clearTimeout(timer)
    if (onReady) client.removeListener('ready', onReady)
  }

  async onModuleDestroy() {
    if (this.summaryTimer) clearInterval(this.summaryTimer)
    if (!this.client || this.destroyed) return
    this.destroyed = true
    if (this.client.status === 'ready') {
      try {
        await this.client.quit()
        return
      } catch {
        // segue para disconnect
      }
    }
    this.client.disconnect()
  }

  /** Nomes das chaves (exportados para testes e operação). Mesmo hash tag por empresa. */
  keys(orgId: string, userId: string | null, now: Date) {
    const org = digest(`org:${orgId}`)
    const user = digest(`user:${userId ?? ''}`)
    const day = now.toISOString().slice(0, 10)
    const month = now.toISOString().slice(0, 7)
    return {
      day,
      question: `${this.config.keyPrefix}q:{${org}}:${user}:${day}`,
      /** Bilhete da pergunta: só o mesmo usuário da mesma empresa o encontra. */
      ticket: (questionId: string) => `${this.config.keyPrefix}qt:{${org}}:${user}:${questionId}`,
      tokens: (m = month) => `${this.config.keyPrefix}t:{${org}}:${m}`,
      reservation: (m: string, id: string) => `${this.config.keyPrefix}r:{${org}}:${m}:${id}`,
      month,
      /** L1-C: perguntas da empresa no dia, trava do usuário, perguntas em andamento, bilhete e leituras do dia. */
      orgQuestions: `${this.config.keyPrefix}oq:{${org}}:${day}`,
      userLock: `${this.config.keyPrefix}lk:{${org}}:${user}`,
      inflight: `${this.config.keyPrefix}if:{${org}}`,
      nativeTicket: (questionId: string) => `${this.config.keyPrefix}nt:{${org}}:${user}:${questionId}`,
      orgReads: `${this.config.keyPrefix}rd:{${org}}:${day}`,
      /** L1-D1: contextos de conversa da sessão (HASH conversa → contexto). */
      fence: (session: string) => `${this.config.keyPrefix}iq:{${org}}:${user}:${session}`,
      contexts: (session: string) => `${this.config.keyPrefix}cx:{${org}}:${user}:${session}`,
      /** §15.9: crédito de cota do dia (reset administrativo de testador); o consumo real fica em `question`. */
      quotaCredit: `${this.config.keyPrefix}qc:{${org}}:${user}:${day}`,
      /** L1-D1.1: vínculo da pergunta em andamento (uma por usuário) com a sua conversa. */
      binding: `${this.config.keyPrefix}cb:{${org}}:${user}`,
    }
  }

  private assertAvailable() {
    // Em produção, contadores por processo não são limite: falha fechada.
    if (this.config.mode === 'memory' && this.config.production) throw new LumaUsageUnavailableException()
    if (this.client && (this.destroyed || this.client.status !== 'ready')) throw new LumaUsageUnavailableException()
  }

  private async redis<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch {
      throw new LumaUsageUnavailableException()
    }
  }

  async reserveQuestion(orgId: string, userId: string, now = new Date()): Promise<QuestionReservation> {
    this.assertAvailable()
    const keys = this.keys(orgId, userId, now)
    const questionId = `${now.toISOString().slice(0, 10)}.${randomUUID()}`
    const ticketKey = keys.ticket(questionId)
    const limit = this.config.maxQuestionsPerUserPerDay
    const ok = this.client
      ? (await this.redis(async () => pair(await this.client!.lumaQuestion!(keys.question, ticketKey, limit, QUESTION_TTL_MS, TICKET_TTL_MS))))[0] === 1
      : this.memoryQuestion(keys.question, ticketKey, limit, now)
    return ok ? { granted: true, questionId } : { granted: false, reason: 'user_daily_limit' }
  }

  async reserveTokens(orgId: string, userId: string, questionId: string, estimate: number, now = new Date()): Promise<TokenReservation> {
    this.assertAvailable()
    if (!QUESTION_ID.test(questionId)) return { granted: false, reason: 'question_invalid' }
    const keys = this.keys(orgId, userId, now)
    const id = randomUUID()
    const cap = this.config.maxTokensPerOrganizationPerMonth
    const perQuestion = this.config.maxTokensPerQuestion
    const tokensKey = keys.tokens()
    const reservationKey = keys.reservation(keys.month, id)
    const ticketKey = keys.ticket(questionId)
    const code = this.client
      ? (await this.redis(async () => pair(await this.client!.lumaReserve!(
          tokensKey, reservationKey, ticketKey, cap, estimate, TOKENS_TTL_MS, RESERVATION_TTL_MS, LUMA_MAX_CALLS_PER_QUESTION, perQuestion, questionId,
        ))))[0]
      : this.memoryReserve(tokensKey, reservationKey, ticketKey, cap, estimate, perQuestion, questionId, now)
    if (code === 1) return { granted: true, reservationId: `${keys.month}.${id}` }
    if (code === -1) return { granted: false, reason: 'question_invalid' }
    if (code === -2) return { granted: false, reason: 'question_budget' }
    return { granted: false, reason: 'organization_monthly_limit' }
  }

  /**
   * Acerto de uso único. Reserva desconhecida, vencida, de outra empresa ou de outra pergunta: nada
   * acontece. O excedente nunca passa do teto por pergunta (P1 do Codex na #1402).
   */
  async settleTokens(orgId: string, userId: string, questionId: string, reservationId: string, actualTokens: number, now = new Date()): Promise<{ settled: boolean }> {
    this.assertAvailable()
    const match = RESERVATION_ID.exec(reservationId)
    if (!match || !QUESTION_ID.test(questionId)) return { settled: false }
    const [, month, id] = match
    const keys = this.keys(orgId, userId, now)
    const tokensKey = keys.tokens(month)
    const reservationKey = keys.reservation(month, id)
    const ticketKey = keys.ticket(questionId)
    const perQuestion = this.config.maxTokensPerQuestion
    if (this.client) {
      const [settled] = await this.redis(async () => pair(await this.client!.lumaSettle!(tokensKey, reservationKey, ticketKey, actualTokens, TOKENS_TTL_MS, perQuestion, questionId)))
      return { settled: settled === 1 }
    }
    return { settled: this.memorySettle(tokensKey, reservationKey, ticketKey, actualTokens, perQuestion, questionId, now) }
  }

  /**
   * L1-C — começa uma pergunta do motor nativo: conta no dia (usuário e empresa) e abre a concessão
   * de concorrência (uma por usuário, `maxConcurrentPerOrganization` por empresa). Atômico no Redis;
   * a concessão expira sozinha (`questionLeaseMs`) se o BFF não encerrar a pergunta.
   */
  async nativeBegin(orgId: string, userId: string, now = new Date(), conversation?: LumaConversationRef | null, queued = false): Promise<NativeBegin> {
    this.assertAvailable()
    if (queued && (!this.config.ingressEnabled || !this.client || !validConversation(conversation))) {
      return { granted: false, reason: 'ingress_cancelled' }
    }
    const keys = this.keys(orgId, userId, now)
    const questionId = `${now.toISOString().slice(0, 10)}.${randomUUID()}`
    const c = this.config
    // L1-D1.1: vaga global primeiro (somando réplicas); sem vaga, nada é contado nem travado.
    const global = this.client
      ? (await this.redis(async () => pair(await this.client!.lumaGlobalAcquire!(this.globalKey(), c.maxConcurrentGlobal, c.questionLeaseMs, questionId))))[0]
      : this.memoryGlobalAcquire(questionId, now)
    if (global !== 1) {
      this.count('begin.busy_global')
      return { granted: false, reason: 'busy_global' }
    }
    let admission: { code: number; context: string | null }
    let limits: Awaited<ReturnType<LumaUsageStore['effectiveLimits']>> | null = null
    try {
      // Sem testador, nada é aguardado antes da admissão: limpar a conversa logo depois do pedido não
      // pode passar na frente do vínculo (P2 do Codex na #1407).
      limits = isLumaTester(this.testMode, orgId, userId) ? await this.effectiveLimits(orgId, userId, now) : this.baseLimits()
      admission = await this.nativeBeginOrg(keys, questionId, now, validConversation(conversation) ? conversation : null, limits, queued)
    } catch (error) {
      await this.releaseGlobal(questionId)
      throw error
    }
    const { code, context } = admission
    if (code !== 1) await this.releaseGlobal(questionId)
    if (code === -5) {
      this.count('begin.ingress_cancelled')
      return { granted: false, reason: 'ingress_cancelled' }
    }
    this.count(code === 1 ? 'begin.granted' : `begin.${code === -3 ? 'busy_user' : code === -4 ? 'busy_organization' : code === -1 ? 'organization_daily_limit' : 'user_daily_limit'}`)
    if (code === 1) {
      const org = keys.inflight
      if (this.orgQuestionsWindow.has(org) || this.orgQuestionsWindow.size < 10_000) this.orgQuestionsWindow.set(org, (this.orgQuestionsWindow.get(org) ?? 0) + 1)
    }
    if (code === 1) {
      // §15.9: testador no modo de teste: o BFF registra a pergunta no Laboratório.
      const lab = limits?.tester ? { lab: true as const } : {}
      if (conversation === undefined) return { granted: true, questionId, ...lab }
      return { granted: true, questionId, context, ...lab }
    }
    if (code === -3) return { granted: false, reason: 'busy_user' }
    if (code === -4) return { granted: false, reason: 'busy_organization' }
    if (code === -1) return { granted: false, reason: 'organization_daily_limit' }
    return { granted: false, reason: 'user_daily_limit' }
  }

  private async nativeBeginOrg(
    keys: ReturnType<LumaUsageStore['keys']>, questionId: string, now: Date, conversation: LumaConversationRef | null,
    limits: { userLimit: number; orgLimit: number }, queued: boolean,
  ): Promise<{ code: number; context: string | null }> {
    const c = this.config
    if (this.client) {
      return this.redis(async () => {
        const reply = await this.client!.lumaNativeBegin!(
          keys.question, keys.orgQuestions, keys.userLock, keys.inflight, keys.nativeTicket(questionId), keys.binding,
          conversation ? keys.contexts(conversation.session) : keys.binding,
          conversation ? keys.fence(conversation.session) : keys.binding,
          limits.userLimit, limits.orgLimit, QUESTION_TTL_MS, c.questionLeaseMs, now.getTime(), c.maxConcurrentPerOrganization, questionId,
          conversation?.conversationId ?? '', conversation?.session ?? '', LUMA_CONTEXT_TTL_MS, queued ? 1 : 0,
        )
        if (!Array.isArray(reply) || reply.length !== (reply[0] === 1 ? 3 : 2)) throw new Error('unexpected luma admission')
        const [code] = pair(reply.slice(0, 2))
        const value = reply[2]
        return { code, context: conversation && typeof value === 'string' && LUMA_CONTEXT_VALUE.test(value) ? value : null }
      })
    }
    const code = this.memoryNativeBegin(keys, questionId, now, limits)
    if (code === 1 && conversation) {
      this.bindings.set(keys.binding, { questionId, conversationId: conversation.conversationId, session: conversation.session, expiresAt: now.getTime() + c.questionLeaseMs })
    }
    const entry = code === 1 && conversation ? this.contexts.get(keys.contexts(conversation.session))?.get(conversation.conversationId) : null
    return { code, context: entry && now.getTime() - entry.at <= LUMA_CONTEXT_TTL_MS ? entry.value : null }
  }

  private memoryGlobalAcquire(questionId: string, now: Date): number {
    const t = now.getTime()
    for (const [id, until] of this.globalInflight) if (until <= t) this.globalInflight.delete(id)
    if (this.globalInflight.size >= this.config.maxConcurrentGlobal) return 0
    this.globalInflight.set(questionId, t + this.config.questionLeaseMs)
    return 1
  }

  /** L1-C — reserva leituras da pergunta antes de ler (teto por pergunta e por empresa no dia). */
  /**
   * §15.9 — limites efetivos da pergunta: testador autorizado (modo de teste ligado) usa a cota de
   * teste mais o crédito de resets do dia; a empresa de teste não esbarra no teto diário da empresa
   * nem das leituras. Concorrência e Resource Guardian não mudam.
   */
  private baseLimits() {
    const c = this.config
    return { tester: false, userLimit: c.maxQuestionsPerUserPerDay, orgLimit: c.maxQuestionsPerOrganizationPerDay, orgReads: c.maxReadsPerOrganizationPerDay, credit: 0 }
  }

  private async effectiveLimits(orgId: string, userId: string, now: Date) {
    const c = this.config
    const tester = isLumaTester(this.testMode, orgId, userId)
    if (!tester) return this.baseLimits()
    const credit = await this.readCount(this.keys(orgId, userId, now).quotaCredit, now)
    const quota = this.testMode.testerDailyQuota
    return {
      tester,
      userLimit: quota + credit,
      orgLimit: Math.max(c.maxQuestionsPerOrganizationPerDay, quota * 10),
      orgReads: Math.max(c.maxReadsPerOrganizationPerDay, quota * c.maxReadsPerQuestion * 10),
      credit,
    }
  }

  private async readCount(key: string, now: Date): Promise<number> {
    if (this.client) {
      const raw = await this.redis(() => (this.client as unknown as { get: (k: string) => Promise<string | null> }).get(key))
      const n = Number(raw)
      return Number.isFinite(n) && n > 0 ? n : 0
    }
    return this.memoryGet(key, now)
  }

  /** §15.9 — consumo e saldo do dia do usuário (consumo real preservado; o reset só dá crédito). */
  async nativeUsageStatus(orgId: string, userId: string, now = new Date()) {
    this.assertAvailable()
    const keys = this.keys(orgId, userId, now)
    const limits = await this.effectiveLimits(orgId, userId, now)
    const consumed = await this.readCount(keys.question, now)
    const quota = limits.tester ? this.testMode.testerDailyQuota : this.config.maxQuestionsPerUserPerDay
    const usedToday = Math.max(0, consumed - limits.credit)
    const renewsAt = new Date(`${keys.day}T00:00:00.000Z`)
    renewsAt.setUTCDate(renewsAt.getUTCDate() + 1)
    return {
      testMode: this.testMode.enabled,
      tester: limits.tester,
      quota,
      consumed,
      resetCredit: limits.credit,
      remaining: Math.max(0, quota - usedToday),
      renewsAt: renewsAt.toISOString(),
    }
  }

  /**
   * §15.9 — reset administrativo da cota de um testador (só com o modo de teste ligado). Não apaga o
   * consumo: grava um crédito igual ao consumido no dia, de modo que o saldo volta à cota inteira e o
   * histórico real continua contado. Quem chama audita (AuditService).
   */
  async resetTesterQuota(orgId: string, targetUserId: string, now = new Date()) {
    this.assertAvailable()
    if (!this.testMode.enabled) return { reset: false as const, reason: 'test_mode_off' as const }
    if (!isLumaTester(this.testMode, orgId, targetUserId)) return { reset: false as const, reason: 'not_a_tester' as const }
    const keys = this.keys(orgId, targetUserId, now)
    const consumed = await this.readCount(keys.question, now)
    const before = await this.readCount(keys.quotaCredit, now)
    if (this.client) {
      const client = this.client as unknown as { set: (k: string, v: string, mode: string, ms: number) => Promise<unknown> }
      await this.redis(() => client.set(keys.quotaCredit, String(consumed), 'PX', QUESTION_TTL_MS))
    } else {
      this.memorySet(keys.quotaCredit, consumed, QUESTION_TTL_MS, now)
    }
    this.count('quota.reset')
    return { reset: true as const, consumed, creditBefore: before, creditAfter: consumed, quota: this.testMode.testerDailyQuota }
  }

  // ───────────────────────── §15.9 Laboratório Luma ─────────────────────────

  private labKeys(orgId: string) {
    const org = digest(`org:${orgId}`)
    return {
      list: `${this.config.keyPrefix}lab:{${org}}`,
      record: (id: string) => `${this.config.keyPrefix}labr:{${org}}:${id}`,
    }
  }

  /**
   * Guarda um registro de teste (só testador, só com o modo de teste). Retenção limitada (dias) e teto
   * por empresa; tudo separado por empresa (hash tag) e sem ids em texto nas chaves.
   */
  async labAppend(orgId: string, userId: string, record: LumaLabRecordInput, now = new Date()): Promise<{ stored: boolean; id?: string }> {
    this.assertAvailable()
    if (!isLumaTester(this.testMode, orgId, userId)) return { stored: false }
    const id = randomUUID()
    const value: LumaLabRecord = { ...record, id, at: now.toISOString(), user: labOwner(userId) }
    const ttl = this.testMode.labRetentionDays * DAY_MS
    const max = this.testMode.labMaxRecordsPerOrganization
    const k = this.labKeys(orgId)
    if (this.client) {
      const c = this.client as unknown as LabRedis
      await this.redis(async () => {
        await c.set(k.record(id), JSON.stringify(value), 'PX', ttl)
        await c.lpush(k.list, id)
        // O teto vale para os registros, não só para o índice (P2 do Codex na #1408): os ids que
        // saem da lista têm o registro apagado junto.
        const evicted = await c.lrange(k.list, max, -1)
        await c.ltrim(k.list, 0, max - 1)
        if (evicted.length) await c.del(...evicted.map((old) => k.record(old)))
        await c.pexpire(k.list, ttl)
      })
    } else {
      const list = (this.labMemory.get(k.list) as string[] | undefined) ?? []
      list.unshift(id)
      for (const old of list.splice(max)) this.labMemory.delete(k.record(old))
      this.labMemory.set(k.list, list)
      this.labMemory.set(k.record(id), { value, expiresAt: now.getTime() + ttl })
    }
    this.count('lab.stored')
    return { stored: true, id }
  }

  /**
   * Registros da empresa. Com `ownerUserId`, só os dessa pessoa (P1 do Codex na #1408): quem não é
   * ADMIN não vê respostas de outro papel (por exemplo, valores financeiros de um ADMIN).
   */
  async labList(orgId: string, limit = 100, now = new Date(), ownerUserId?: string): Promise<LumaLabRecord[]> {
    const all = await this.labListAll(orgId, ownerUserId ? this.testMode.labMaxRecordsPerOrganization : limit, now)
    if (!ownerUserId) return all
    const owner = labOwner(ownerUserId)
    return all.filter((r) => r.user === owner).slice(0, Math.max(1, limit))
  }

  private async labListAll(orgId: string, limit: number, now: Date): Promise<LumaLabRecord[]> {
    this.assertAvailable()
    if (!this.testMode.enabled) return []
    const k = this.labKeys(orgId)
    const n = Math.max(1, Math.min(limit, this.testMode.labMaxRecordsPerOrganization))
    if (this.client) {
      const c = this.client as unknown as LabRedis
      const ids = await this.redis(() => c.lrange(k.list, 0, n - 1))
      if (!ids.length) return []
      const raws = await this.redis(() => c.mget(...ids.map((id) => k.record(id))))
      return raws.flatMap((raw) => {
        try {
          return raw ? [JSON.parse(raw) as LumaLabRecord] : []
        } catch {
          return []
        }
      })
    }
    const ids = (this.labMemory.get(k.list) as string[] | undefined) ?? []
    return ids.slice(0, n).flatMap((id) => {
      const entry = this.labMemory.get(k.record(id)) as { value: LumaLabRecord; expiresAt: number } | undefined
      return entry && entry.expiresAt > now.getTime() ? [entry.value] : []
    })
  }

  /** Feedback humano (correto, incorreto, incompleto, ambíguo) e classificação do erro. Não muda regra nenhuma. */
  async labFeedback(orgId: string, userId: string, id: string, feedback: LumaLabFeedbackInput, now = new Date(), ownOnly = false): Promise<LumaLabRecord | null> {
    this.assertAvailable()
    if (!this.testMode.enabled || !LAB_ID.test(id)) return null
    const k = this.labKeys(orgId)
    const fb = { ...feedback, at: now.toISOString(), by: labOwner(userId) }
    if (this.client) {
      const c = this.client as unknown as LabRedis
      const raw = await this.redis(() => c.get(k.record(id)))
      if (!raw) return null
      const current = JSON.parse(raw) as LumaLabRecord
      if (ownOnly && current.user !== labOwner(userId)) return null
      const record = { ...current, feedback: fb }
      // XX: só atualiza se o registro ainda existe — expirado ou evictado entre o GET e o SET não é
      // recriado sem validade (P2 do Codex na #1408).
      const updated = await this.redis(() => c.set(k.record(id), JSON.stringify(record), 'XX', 'KEEPTTL'))
      if (updated !== 'OK') return null
      this.count('lab.feedback')
      return record
    }
    const entry = this.labMemory.get(k.record(id)) as { value: LumaLabRecord; expiresAt: number } | undefined
    if (!entry || entry.expiresAt <= now.getTime()) return null
    if (ownOnly && entry.value.user !== labOwner(userId)) return null
    entry.value = { ...entry.value, feedback: fb }
    this.count('lab.feedback')
    return entry.value
  }

  /** Indicadores do Laboratório: precisão (feedback), cobertura, latência e consumo, por versão do motor. */
  async labMetrics(orgId: string, now = new Date(), ownerUserId?: string) {
    const records = await this.labList(orgId, this.testMode.labMaxRecordsPerOrganization, now, ownerUserId)
    return labMetricsOf(records)
  }

  async nativeReads(orgId: string, userId: string, questionId: string, count: number, now = new Date()): Promise<NativeReads> {
    this.assertAvailable()
    if (!QUESTION_ID.test(questionId)) return { granted: false, reason: 'question_invalid' }
    const keys = this.keys(orgId, userId, now)
    const c = this.config
    const { orgReads } = isLumaTester(this.testMode, orgId, userId) ? await this.effectiveLimits(orgId, userId, now) : this.baseLimits()
    const code = this.client
      ? (await this.redis(async () => pair(await this.client!.lumaNativeReads!(keys.nativeTicket(questionId), keys.orgReads, count, c.maxReadsPerQuestion, orgReads, QUESTION_TTL_MS))))[0]
      : this.memoryNativeReads(keys, questionId, count, now, orgReads)
    if (code === 1) return { granted: true }
    if (code === -1) return { granted: false, reason: 'question_invalid' }
    if (code === -2) return { granted: false, reason: 'question_reads' }
    return { granted: false, reason: 'organization_daily_reads' }
  }

  /** L1-C — encerra a pergunta e libera a concorrência. Pergunta de outro usuário ou já encerrada: nada muda. */
  async nativeFinish(
    orgId: string, userId: string, questionId: string, now = new Date(),
    save?: { conversation: LumaConversationRef | null; context: string } | null,
  ): Promise<{ finished: boolean; saved?: boolean }> {
    const result = await this.nativeFinishQuestion(orgId, userId, questionId, now, save)
    // L1-D1.1: a vaga global volta assim que a pergunta (do próprio usuário) é encerrada; senão, vence
    // sozinha com a concessão.
    if (result.finished) await this.releaseGlobal(questionId)
    return result
  }

  private async nativeFinishQuestion(
    orgId: string, userId: string, questionId: string, now: Date,
    save?: { conversation: LumaConversationRef | null; context: string } | null,
  ): Promise<{ finished: boolean; saved?: boolean }> {
    this.assertAvailable()
    if (!QUESTION_ID.test(questionId)) return save ? { finished: false, saved: false } : { finished: false }
    const keys = this.keys(orgId, userId, now)
    if (save && this.contextSavesPaused) {
      // Redis perto do limite de memória: encerra a pergunta sem gravar o contexto.
      this.count('context.save_paused')
      const { finished } = await this.nativeFinishQuestion(orgId, userId, questionId, now)
      return { finished, saved: false }
    }
    if (save) {
      // Contexto inválido ou sem conversa: só encerra a pergunta.
      if (!validConversation(save.conversation) || !LUMA_CONTEXT_VALUE.test(save.context)) {
        const { finished } = await this.nativeFinishQuestion(orgId, userId, questionId, now)
        return { finished, saved: false }
      }
      const { session, conversationId } = save.conversation
      if (this.client) {
        const [released, saved] = await this.redis(async () => pair(await this.client!.lumaNativeFinishSave!(
          keys.userLock, keys.inflight, keys.nativeTicket(questionId), keys.contexts(session), keys.binding,
          questionId, conversationId, save.context, LUMA_CONTEXT_TTL_MS, LUMA_CONTEXT_MAX_CONVERSATIONS, session,
        )))
        this.count(saved === 1 ? 'context.saved' : 'context.not_saved')
        return { finished: released === 1, saved: saved === 1 }
      }
      const live = this.nativeTickets.has(keys.nativeTicket(questionId)) && (this.nativeTickets.get(keys.nativeTicket(questionId))?.expiresAt ?? 0) > now.getTime()
      const binding = this.bindings.get(keys.binding)
      const bound = Boolean(binding && binding.questionId === questionId && binding.conversationId === conversationId && binding.session === session && binding.expiresAt > now.getTime())
      if (binding?.questionId === questionId) this.bindings.delete(keys.binding)
      const finished = this.memoryNativeFinish(keys, questionId)
      return { finished, saved: live && bound && this.memorySaveContext(keys.contexts(session), conversationId, save.context, now) }
    }
    if (this.client) {
      const [, released] = await this.redis(async () => pair(await this.client!.lumaNativeFinish!(keys.userLock, keys.inflight, keys.nativeTicket(questionId), keys.binding, questionId)))
      return { finished: released === 1 }
    }
    if (this.bindings.get(keys.binding)?.questionId === questionId) this.bindings.delete(keys.binding)
    return { finished: this.memoryNativeFinish(keys, questionId) }
  }

  /**
   * L1-D1 — "Limpar conversa": apaga o contexto e desfaz o vínculo da pergunta em andamento com essa
   * conversa, de modo que a resposta atrasada não o recria. L1-D1.1: sem marcas que se acumulam.
   */
  async clearConversation(orgId: string, userId: string, conversation: LumaConversationRef, now = new Date()): Promise<{ cleared: boolean }> {
    this.assertAvailable()
    if (!validConversation(conversation)) return { cleared: false }
    const keys = this.keys(orgId, userId, now)
    const key = keys.contexts(conversation.session)
    if (this.client) {
      await this.redis(async () => pair(await this.client!.lumaContextClear!(key, keys.binding, keys.fence(conversation.session),
        conversation.conversationId, conversation.session, this.config.ingressEnabled ? INGRESS_FENCE_MS : 0)))
      return { cleared: true }
    }
    const fields = this.contexts.get(key)
    fields?.delete(conversation.conversationId)
    if (fields && !fields.size) this.contexts.delete(key)
    const bound = this.bindings.get(keys.binding)
    if (bound?.conversationId === conversation.conversationId && bound.session === conversation.session) this.bindings.delete(keys.binding)
    return { cleared: true }
  }

  /** L1-D1 — saída do app: apaga todas as conversas da sessão. */
  async clearSession(orgId: string, userId: string, session: string, now = new Date()): Promise<{ cleared: boolean }> {
    this.assertAvailable()
    if (!SESSION_DIGEST.test(session)) return { cleared: false }
    const keys = this.keys(orgId, userId, now)
    const key = keys.contexts(session)
    if (this.client) {
      // Apaga as conversas e o vínculo da pergunta em andamento desta sessão (resposta atrasada não recria).
      await this.redis(async () => pair(await this.client!.lumaContextClearSession!(key, keys.binding, keys.fence(session),
        session, this.config.ingressEnabled ? INGRESS_FENCE_MS : 0)))
      return { cleared: true }
    }
    this.contexts.delete(key)
    if (this.bindings.get(keys.binding)?.session === session) this.bindings.delete(keys.binding)
    return { cleared: true }
  }

  /** Mesmas regras do script do Redis: vencidos saem antes de contar o limite de conversas. */
  private memorySaveContext(key: string, conversationId: string, context: string, now: Date) {
    const t = now.getTime()
    let fields = this.contexts.get(key)
    if (!fields) {
      fields = new Map()
      this.contexts.set(key, fields)
    }
    let count = 0
    for (const [field, entry] of fields) {
      if (t - entry.at > LUMA_CONTEXT_TTL_MS) fields.delete(field)
      else if (field !== conversationId) count += 1
    }
    if (count >= LUMA_CONTEXT_MAX_CONVERSATIONS) return false
    fields.set(conversationId, { at: t, value: context })
    // Modo memória (dev/teste): sessões vencidas saem quando o mapa cresce.
    if (this.contexts.size > 10_000) {
      for (const [k, f] of this.contexts) {
        for (const [field, entry] of f) if (t - entry.at > LUMA_CONTEXT_TTL_MS) f.delete(field)
        if (!f.size) this.contexts.delete(k)
      }
    }
    return true
  }

  private memoryNativeBegin(keys: ReturnType<LumaUsageStore['keys']>, questionId: string, now: Date, limits: { userLimit: number; orgLimit: number }) {
    const t = now.getTime()
    const lock = this.locks.get(keys.userLock)
    if (lock && lock.expiresAt > t) return -3
    const inflight = this.inflight.get(keys.inflight) ?? new Map<string, number>()
    for (const [id, until] of inflight) if (until <= t) inflight.delete(id)
    if (inflight.size >= this.config.maxConcurrentPerOrganization) return -4
    const userUsed = this.memoryGet(keys.question, now)
    if (userUsed >= limits.userLimit) return 0
    const orgUsed = this.memoryGet(keys.orgQuestions, now)
    if (orgUsed >= limits.orgLimit) return -1
    this.memorySet(keys.question, userUsed + 1, QUESTION_TTL_MS, now)
    this.memorySet(keys.orgQuestions, orgUsed + 1, QUESTION_TTL_MS, now)
    const until = t + this.config.questionLeaseMs
    this.locks.set(keys.userLock, { questionId, expiresAt: until })
    inflight.set(questionId, until)
    this.inflight.set(keys.inflight, inflight)
    this.nativeTickets.set(keys.nativeTicket(questionId), { reads: 0, expiresAt: until })
    return 1
  }

  private memoryNativeReads(keys: ReturnType<LumaUsageStore['keys']>, questionId: string, count: number, now: Date, orgReadsLimit = this.config.maxReadsPerOrganizationPerDay) {
    const ticket = this.nativeTickets.get(keys.nativeTicket(questionId))
    if (!ticket || ticket.expiresAt <= now.getTime()) return -1
    if (ticket.reads + count > this.config.maxReadsPerQuestion) return -2
    const used = this.memoryGet(keys.orgReads, now)
    if (used + count > orgReadsLimit) return 0
    ticket.reads += count
    this.memorySet(keys.orgReads, used + count, QUESTION_TTL_MS, now)
    return 1
  }

  private memoryNativeFinish(keys: ReturnType<LumaUsageStore['keys']>, questionId: string) {
    let released = false
    if (this.locks.get(keys.userLock)?.questionId === questionId) {
      this.locks.delete(keys.userLock)
      released = true
    }
    this.inflight.get(keys.inflight)?.delete(questionId)
    this.nativeTickets.delete(keys.nativeTicket(questionId))
    return released
  }

  /** Tokens contados no mês (testes e operação). */
  async tokensThisMonth(orgId: string, now = new Date()): Promise<number> {
    const key = this.keys(orgId, null, now).tokens()
    if (this.client) return this.redis(async () => Number((await (this.client as unknown as IORedis).get(key)) ?? 0))
    return this.memoryGet(key, now)
  }

  private memoryGet(key: string, now: Date) {
    const entry = this.memory.get(key)
    if (!entry || entry.expiresAt <= now.getTime()) {
      this.memory.delete(key)
      return 0
    }
    return entry.value
  }

  private memorySet(key: string, value: number, ttlMs: number, now: Date) {
    const existing = this.memory.get(key)
    const expiresAt = existing && existing.expiresAt > now.getTime() ? existing.expiresAt : now.getTime() + ttlMs
    this.memory.set(key, { value, expiresAt })
  }

  private memoryQuestion(key: string, ticketKey: string, limit: number, now: Date) {
    const used = this.memoryGet(key, now)
    if (used >= limit) return false
    this.memorySet(key, used + 1, QUESTION_TTL_MS, now)
    this.tickets.set(ticketKey, { calls: 0, tokens: 0, expiresAt: now.getTime() + TICKET_TTL_MS })
    return true
  }

  private memoryReserve(tokensKey: string, reservationKey: string, ticketKey: string, cap: number, estimate: number, perQuestion: number, questionId: string, now: Date) {
    const ticket = this.tickets.get(ticketKey)
    if (!ticket || ticket.expiresAt <= now.getTime()) return -1
    if (ticket.calls >= LUMA_MAX_CALLS_PER_QUESTION || ticket.tokens + estimate > perQuestion) return -2
    const used = this.memoryGet(tokensKey, now)
    if (used + estimate > cap) return 0
    this.memorySet(tokensKey, used + estimate, TOKENS_TTL_MS, now)
    this.memory.set(reservationKey, { value: estimate, expiresAt: now.getTime() + RESERVATION_TTL_MS })
    this.reservationQuestion.set(reservationKey, questionId)
    ticket.calls += 1
    ticket.tokens += estimate
    return 1
  }

  private memorySettle(tokensKey: string, reservationKey: string, ticketKey: string, actual: number, perQuestion: number, questionId: string, now: Date) {
    const reserved = this.memory.get(reservationKey)
    if (!reserved || reserved.expiresAt <= now.getTime() || this.reservationQuestion.get(reservationKey) !== questionId) return false
    this.memory.delete(reservationKey)
    this.reservationQuestion.delete(reservationKey)
    const ticket = this.tickets.get(ticketKey)
    let extra = actual - reserved.value
    if (extra <= 0 || !ticket || ticket.expiresAt <= now.getTime()) return true
    extra = Math.min(extra, perQuestion - ticket.tokens)
    if (extra <= 0) return true
    this.memorySet(tokensKey, this.memoryGet(tokensKey, now) + extra, TOKENS_TTL_MS, now)
    ticket.tokens += extra
    return true
  }
}

// ───────────────────────── §15.9 Laboratório: tipos e indicadores ─────────────────────────

const LAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type LabRedis = {
  get: (k: string) => Promise<string | null>
  set: (k: string, v: string, ...args: Array<string | number>) => Promise<unknown>
  lpush: (k: string, v: string) => Promise<number>
  ltrim: (k: string, a: number, b: number) => Promise<unknown>
  pexpire: (k: string, ms: number) => Promise<number>
  lrange: (k: string, a: number, b: number) => Promise<string[]>
  mget: (...k: string[]) => Promise<Array<string | null>>
  del: (...k: string[]) => Promise<number>
}

/** Dono de um registro do Laboratório (digest curto; o id do usuário não é guardado). */
const labOwner = (userId: string) => digest(`user:${userId}`).slice(0, 12)

export const LUMA_LAB_VERDICTS = ['correct', 'incorrect', 'incomplete', 'ambiguous'] as const
export const LUMA_LAB_ERROR_CLASSES = ['interpretacao', 'periodo', 'indicador', 'permissao', 'fonte', 'resposta', 'esclarecimento', 'fora_escopo', 'desempenho', 'outro'] as const

export type LumaLabRecordInput = {
  question: string
  role: string
  status: string
  text: string
  plan: string | null
  capabilities: string[]
  periods: string[]
  sources: string[]
  context: string | null
  verification: string | null
  readsReserved: number
  readsUsed: number
  latencyMs: number
  interpretMs: number
  brain: string
  lexicon: string
  admission?: string | null
}
export type LumaLabFeedbackInput = { verdict: (typeof LUMA_LAB_VERDICTS)[number]; errorClass?: (typeof LUMA_LAB_ERROR_CLASSES)[number]; note?: string }
export type LumaLabRecord = LumaLabRecordInput & { id: string; at: string; user: string; feedback?: LumaLabFeedbackInput & { at: string; by: string } }

const percentile = (values: number[], p: number) => {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}

export function labMetricsOf(records: LumaLabRecord[]) {
  const summarize = (rs: LumaLabRecord[]) => {
    const judged = rs.filter((r) => r.feedback)
    const correct = judged.filter((r) => r.feedback?.verdict === 'correct').length
    const answered = rs.filter((r) => r.status === 'answered' && r.sources.length).length
    const outOfCapability = rs.filter((r) => r.plan === 'out_of_scope' || r.plan === 'unsupported_period' || r.plan === 'unsupported_filter').length
    const errors: Record<string, number> = {}
    for (const r of judged) if (r.feedback?.errorClass) errors[r.feedback.errorClass] = (errors[r.feedback.errorClass] ?? 0) + 1
    return {
      questions: rs.length,
      judged: judged.length,
      precision: judged.length ? Math.round((correct / judged.length) * 1000) / 10 : null,
      verdicts: Object.fromEntries(LUMA_LAB_VERDICTS.map((v) => [v, judged.filter((r) => r.feedback?.verdict === v).length])),
      errorClasses: errors,
      coverage: rs.length ? Math.round((answered / rs.length) * 1000) / 10 : null,
      outOfCapability: rs.length ? Math.round((outOfCapability / rs.length) * 1000) / 10 : null,
      latencyP50Ms: percentile(rs.map((r) => r.latencyMs), 50),
      latencyP95Ms: percentile(rs.map((r) => r.latencyMs), 95),
      readsPerQuestion: rs.length ? Math.round((rs.reduce((n, r) => n + r.readsUsed, 0) / rs.length) * 100) / 100 : null,
    }
  }
  const versions = [...new Set(records.map((r) => `${r.brain}+léxico ${r.lexicon}`))]
  return {
    overall: summarize(records),
    byVersion: Object.fromEntries(versions.map((v) => [v, summarize(records.filter((r) => `${r.brain}+léxico ${r.lexicon}` === v))])),
  }
}

/** Caso de regressão (formato do avaliador do BFF) a partir de um registro com feedback. */
export function labRegressionCase(record: LumaLabRecord) {
  return {
    source: `laboratorio:${record.id}`,
    question: record.question,
    role: record.role,
    observed: { plan: record.plan, capabilities: record.capabilities, periods: record.periods, status: record.status },
    verdict: record.feedback?.verdict ?? null,
    errorClass: record.feedback?.errorClass ?? null,
    note: record.feedback?.note ?? null,
    brain: record.brain,
    lexicon: record.lexicon,
  }
}

