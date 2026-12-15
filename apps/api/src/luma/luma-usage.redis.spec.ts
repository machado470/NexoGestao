import IORedis from 'ioredis'
import { ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { LUMA_USAGE_REDIS_CLIENT_OPTIONS, LumaUsageStore, LumaUsageUnavailableException, readLumaUsageConfig } from './luma-usage.store'

/**
 * Luma L1-B — livro de uso em Redis real: duas réplicas da API, reservas atômicas sob concorrência,
 * acerto de uso único, TTL e falha fechada quando o Redis cai. Sobe um redis-server descartável numa
 * porta livre (o mesmo padrão da suíte C7.1). REQUIRE_REDIS_SERVER=true (CI) torna obrigatório.
 */
const REDIS_BIN = process.env.REDIS_SERVER_BIN || 'redis-server'
const HAS_REDIS_BIN = spawnSync(REDIS_BIN, ['--version']).status === 0
if (process.env.REQUIRE_REDIS_SERVER === 'true' && !HAS_REDIS_BIN) {
  throw new Error(`REQUIRE_REDIS_SERVER=true but "${REDIS_BIN}" is not executable`)
}
if (!HAS_REDIS_BIN) console.warn('[luma-usage] no redis-server binary: shared-ledger tests skipped')
const describeRedis = HAS_REDIS_BIN ? describe : describe.skip

const NOW = new Date('2026-12-14T15:00:00Z')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number }
    server.close(() => resolve(port))
  })
})

describeRedis('Luma L1-B: livro de uso compartilhado em Redis real', () => {
  jest.setTimeout(20_000)
  let port: number
  let server: ChildProcess | null = null
  let admin: IORedis
  const stores: LumaUsageStore[] = []

  const startServer = async () => {
    server = spawn(REDIS_BIN, ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' })
    const probe = new IORedis({ host: '127.0.0.1', port, lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null })
    for (let i = 0; i < 100; i += 1) {
      try {
        await probe.connect()
        await probe.ping()
        break
      } catch {
        probe.disconnect()
        await sleep(50)
      }
    }
    probe.disconnect()
  }

  const replica = async (env: Record<string, string>) => {
    const client = new IORedis({ host: '127.0.0.1', port, ...LUMA_USAGE_REDIS_CLIENT_OPTIONS })
    const store = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', LUMA_USAGE_STORAGE: 'redis', ...env }), client as any, { connectTimeoutMs: 2_000 })
    await store.onModuleInit()
    stores.push(store)
    return store
  }

  beforeAll(async () => {
    port = await freePort()
    await startServer()
    admin = new IORedis({ host: '127.0.0.1', port, lazyConnect: true, maxRetriesPerRequest: 1 })
    await admin.connect()
  })

  afterEach(async () => {
    while (stores.length) await stores.pop()!.onModuleDestroy()
    if (admin.status === 'ready') await admin.flushall()
  })

  afterAll(async () => {
    admin.disconnect()
    server?.kill('SIGKILL')
  })

  it('duas réplicas compartilham o limite de perguntas do usuário', async () => {
    const env = { LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '3' }
    const [a, b] = [await replica(env), await replica(env)]
    const results = [
      await a.reserveQuestion('org-a', 'user-a', NOW),
      await b.reserveQuestion('org-a', 'user-a', NOW),
      await a.reserveQuestion('org-a', 'user-a', NOW),
      await b.reserveQuestion('org-a', 'user-a', NOW),
    ]
    expect(results.map((r) => r.granted)).toEqual([true, true, true, false])
    expect(results[3]).toEqual({ granted: false, reason: 'user_daily_limit' })
    await expect(b.reserveQuestion('org-b', 'user-a', NOW)).resolves.toMatchObject({ granted: true })
  })

  it('reservas simultâneas em duas réplicas nunca passam do teto mensal da empresa', async () => {
    const env = { LUMA_MAX_TOKENS_PER_ORG_PER_MONTH: '1000' }
    const [a, b] = [await replica(env), await replica(env)]
    // Bilhete pedido numa réplica e usado na outra: o bilhete também é compartilhado.
    const tickets = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? b : a).reserveQuestion('org-a', `user-${i}`, NOW)))
    const results = await Promise.all(
      tickets.map((t, i) => (i % 2 ? a : b).reserveTokens('org-a', `user-${i}`, (t as { questionId: string }).questionId, 100, NOW)),
    )
    expect(results.filter((r) => r.granted)).toHaveLength(10)
    expect(await a.tokensThisMonth('org-a', NOW)).toBe(1000)
    expect(await b.tokensThisMonth('org-b', NOW)).toBe(0)
  })

  it('acerto em outra réplica: soma só o excedente, uma vez, e só na própria empresa', async () => {
    const [a, b] = [await replica({}), await replica({})]
    const q = (await a.reserveQuestion('org-a', 'user-a', NOW)) as { questionId: string }
    const r = (await a.reserveTokens('org-a', 'user-a', q.questionId, 500, NOW)) as { granted: true; reservationId: string }
    await expect(b.settleTokens('org-b', 'user-a', q.questionId, r.reservationId, 9000, NOW)).resolves.toEqual({ settled: false })
    await expect(b.settleTokens('org-a', 'user-a', q.questionId, r.reservationId, 800, NOW)).resolves.toEqual({ settled: true })
    await expect(a.settleTokens('org-a', 'user-a', q.questionId, r.reservationId, 800, NOW)).resolves.toEqual({ settled: false })
    expect(await a.tokensThisMonth('org-a', NOW)).toBe(800)
    expect(await a.tokensThisMonth('org-b', NOW)).toBe(0)
    // Acerto inflado pelo cliente: no máximo o teto por pergunta (12 mil), atômico no Lua (P1 do Codex na #1402).
    const r2 = (await a.reserveTokens('org-a', 'user-a', q.questionId, 1, NOW)) as { granted: true; reservationId: string }
    await expect(b.settleTokens('org-a', 'user-a', q.questionId, r2.reservationId, 1_000_000, NOW)).resolves.toEqual({ settled: true })
    expect(await a.tokensThisMonth('org-a', NOW)).toBe(12_000)
  })

  it('contadores e reservas expiram (TTL medido pelo Redis); chaves sem ids em texto', async () => {
    const a = await replica({})
    const q = (await a.reserveQuestion('org-secreta', 'user-secreto', NOW)) as { questionId: string }
    const r = (await a.reserveTokens('org-secreta', 'user-secreto', q.questionId, 10, NOW)) as { granted: true; reservationId: string }
    expect(r.granted).toBe(true)
    // Bilhete usado por outro usuário: recusado no Redis também.
    await expect(a.reserveTokens('org-secreta', 'outro', q.questionId, 10, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    const keys = await admin.keys('nexogestao:test:luma:v1:*')
    expect(keys).toHaveLength(4)
    expect(keys.join(' ')).not.toMatch(/secret/)
    for (const key of keys) expect(await admin.pttl(key)).toBeGreaterThan(0)
  })

  it('Redis fora do ar: falha fechada (503), nunca contador local', async () => {
    const a = await replica({})
    await expect(a.reserveQuestion('org-a', 'user-a', NOW)).resolves.toMatchObject({ granted: true })
    server?.kill('SIGKILL')
    await sleep(300)
    await expect(a.reserveQuestion('org-a', 'user-a', NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await expect(a.reserveTokens('org-a', 'user-a', '2026-12-14.00000000-0000-4000-8000-000000000000', 10, NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await startServer()
    if (admin.status !== 'ready') await admin.connect().catch(() => undefined)
  })
})
