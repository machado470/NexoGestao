import { createHash, randomUUID } from 'crypto'
import { Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common'
import type IORedis from 'ioredis'
import { THROTTLE_REDIS_CLIENT_OPTIONS } from '../common/throttling/redis-throttler.storage'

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

export const LUMA_USAGE_REDIS_CLIENT_OPTIONS = { ...THROTTLE_REDIS_CLIENT_OPTIONS, connectionName: 'nexogestao-luma-usage' } as const

type LumaRedisClient = Pick<IORedis, 'defineCommand' | 'status' | 'connect' | 'quit' | 'disconnect' | 'on' | 'once' | 'removeListener'> & {
  lumaQuestion?: (key: string, ticketKey: string, limit: number, ttlMs: number, ticketTtlMs: number) => Promise<unknown>
  lumaReserve?: (
    tokensKey: string, reservationKey: string, ticketKey: string,
    cap: number, estimate: number, ttlMs: number, reservationTtlMs: number, maxCalls: number, maxPerQuestion: number, questionId: string,
  ) => Promise<unknown>
  lumaSettle?: (tokensKey: string, reservationKey: string, ticketKey: string, actual: number, ttlMs: number, maxPerQuestion: number, questionId: string) => Promise<unknown>
}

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
  private initialization?: Promise<void>
  private destroyed = false
  private connectTimeoutMs: number

  constructor(readonly config: LumaUsageConfig, client?: LumaRedisClient | null, options: { connectTimeoutMs?: number } = {}) {
    this.connectTimeoutMs = options.connectTimeoutMs ?? 3_000
    this.client = config.mode === 'redis' ? client ?? null : null
    if (config.mode === 'redis' && !this.client) throw new Error('LUMA_USAGE_STORAGE=redis requires a Redis connection (REDIS_URL)')
    if (this.client) {
      this.client.defineCommand('lumaQuestion', { numberOfKeys: 2, lua: QUESTION_SCRIPT })
      this.client.defineCommand('lumaReserve', { numberOfKeys: 3, lua: RESERVE_SCRIPT })
      this.client.defineCommand('lumaSettle', { numberOfKeys: 3, lua: SETTLE_SCRIPT })
      this.client.on('error', () => undefined)
    }
  }

  /** Duplica a conexão das filas (mesmo REDIS_URL), como o rate limit (C7.1). */
  static fromEnvironment(queueConnection?: IORedis | null, env: NodeJS.ProcessEnv = process.env) {
    const config = readLumaUsageConfig(env)
    const client = config.mode === 'redis' && queueConnection
      ? (queueConnection.duplicate(LUMA_USAGE_REDIS_CLIENT_OPTIONS) as unknown as LumaRedisClient)
      : null
    return new LumaUsageStore(config, client)
  }

  onModuleInit(): Promise<void> {
    if (!this.client) return Promise.resolve()
    this.initialization ??= this.connectBounded()
    return this.initialization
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
      question: `${this.config.keyPrefix}q:{${org}}:${user}:${day}`,
      /** Bilhete da pergunta: só o mesmo usuário da mesma empresa o encontra. */
      ticket: (questionId: string) => `${this.config.keyPrefix}qt:{${org}}:${user}:${questionId}`,
      tokens: (m = month) => `${this.config.keyPrefix}t:{${org}}:${m}`,
      reservation: (m: string, id: string) => `${this.config.keyPrefix}r:{${org}}:${m}:${id}`,
      month,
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
