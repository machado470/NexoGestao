import IORedis from 'ioredis'
import { ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { readLumaTestMode } from './luma-test-mode'
import { LUMA_USAGE_REDIS_CLIENT_OPTIONS, LumaUsageStore, LumaUsageUnavailableException, lumaSessionDigest, readLumaUsageConfig } from './luma-usage.store'

/**
 * Luma L1-C — livro de uso do MOTOR NATIVO em Redis real: duas réplicas da API, concorrência
 * distribuída (uma pergunta por usuário, N por empresa), perguntas e leituras sob concorrência,
 * concessão que expira sozinha e falha fechada quando o Redis cai. Mesmo padrão da suíte da L1-B.
 */
const REDIS_BIN = process.env.REDIS_SERVER_BIN || 'redis-server'
const HAS_REDIS_BIN = spawnSync(REDIS_BIN, ['--version']).status === 0
if (process.env.REQUIRE_REDIS_SERVER === 'true' && !HAS_REDIS_BIN) {
  throw new Error(`REQUIRE_REDIS_SERVER=true but "${REDIS_BIN}" is not executable`)
}
if (!HAS_REDIS_BIN) console.warn('[luma-native-usage] no redis-server binary: shared-ledger tests skipped')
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

describeRedis('Luma L1-C: livro de uso nativo compartilhado em Redis real', () => {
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

  it('cancela esperas em outra réplica após limpeza ou logout, sem consumir cota ou reter vaga', async () => {
    const env = { LUMA_INGRESS_ENABLED: 'true', LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '1' }
    const a = await replica(env)
    const b = await replica(env)
    const ref = { session: lumaSessionDigest('test-fence'), conversationId: '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f' }
    const denied = { granted: false, reason: 'ingress_cancelled' }
    await a.clearConversation('o', 'u', ref, NOW)
    await expect(b.nativeBegin('o', 'u', NOW, ref, true)).resolves.toEqual(denied)
    const keys = await admin.keys('*iq:*')
    expect(keys).toHaveLength(1)
    expect(await admin.pttl(keys[0])).toBeGreaterThan(0)
    expect(await admin.pttl(keys[0])).toBeLessThanOrEqual(30_000)
    await admin.del(keys[0])
    await a.clearSession('o', 'u', ref.session, NOW)
    await expect(b.nativeBegin('o', 'u', NOW, ref, true)).resolves.toEqual(denied)
    expect(await admin.zcard('nexogestao:test:luma:v1:gi:{luma-global}')).toBe(0)
    await expect(b.nativeBegin('o', 'u', NOW, { ...ref, session: lumaSessionDigest('other') }, true)).resolves.toMatchObject({ granted: true })
    await expect(b.nativeBegin('other', 'u', NOW, ref, true)).resolves.toMatchObject({ granted: true })
  })

  it('§15.9: Laboratório no Redis — o teto por empresa apaga os registros que saem do índice (P2 do Codex na #1408)', async () => {
    const tester = '11111111-2222-4333-8444-555555555555'
    const org = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
    const client = new IORedis({ host: '127.0.0.1', port, ...LUMA_USAGE_REDIS_CLIENT_OPTIONS })
    const testMode = readLumaTestMode({ LUMA_TEST_MODE: 'true', NODE_ENV: 'test', LUMA_TESTER_USER_IDS: tester, LUMA_LAB_MAX_RECORDS_PER_ORG: '10' })
    const store = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', LUMA_USAGE_STORAGE: 'redis' }), client as any, { connectTimeoutMs: 2_000, testMode })
    await store.onModuleInit()
    stores.push(store)
    const record = { question: 'q', role: 'ADMIN', status: 'answered', text: 't', plan: 'answer', capabilities: ['agenda'], periods: ['hoje'], sources: ['agenda'], context: null, verification: 'ok', readsReserved: 1, readsUsed: 1, latencyMs: 5, interpretMs: 0.1, brain: 'native-1', lexicon: '1.3.0' }
    for (let n = 0; n < 25; n += 1) await store.labAppend(org, tester, { ...record, question: `q${n}` }, NOW)
    expect((await store.labList(org, 100, NOW)).map((r) => r.question)).toEqual(Array.from({ length: 10 }, (_, i) => `q${24 - i}`))
    const recordKeys = (await admin.keys('*')).filter((k) => k.includes('labr'))
    expect(recordKeys).toHaveLength(10)
    // Feedback mantém a validade e não recria registro que sumiu (SET XX KEEPTTL).
    const [newest] = await store.labList(org, 1, NOW)
    await expect(store.labFeedback(org, tester, newest.id, { verdict: 'correct' }, NOW)).resolves.toMatchObject({ feedback: { verdict: 'correct' } })
    const key = recordKeys.find((k) => k.endsWith(newest.id))!
    expect(await admin.pttl(key)).toBeGreaterThan(0)
    await admin.del(key)
    await expect(store.labFeedback(org, tester, newest.id, { verdict: 'incorrect', errorClass: 'outro' }, NOW)).resolves.toBeNull()
    expect(await admin.exists(key)).toBe(0)
  })

  it('uma pergunta por usuário de cada vez entre réplicas; o fim em outra réplica libera; limite diário compartilhado', async () => {
    const env = { LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '2' }
    const [a, b] = [await replica(env), await replica(env)]
    const first = (await a.nativeBegin('org-a', 'user-a', NOW)) as { granted: true; questionId: string }
    expect(first.granted).toBe(true)
    await expect(b.nativeBegin('org-a', 'user-a', NOW)).resolves.toEqual({ granted: false, reason: 'busy_user' })
    await expect(b.nativeFinish('org-a', 'user-b', first.questionId, NOW)).resolves.toEqual({ finished: false })
    await expect(b.nativeFinish('org-a', 'user-a', first.questionId, NOW)).resolves.toEqual({ finished: true })
    const second = (await b.nativeBegin('org-a', 'user-a', NOW)) as { granted: true; questionId: string }
    expect(second.granted).toBe(true)
    await a.nativeFinish('org-a', 'user-a', second.questionId, NOW)
    await expect(a.nativeBegin('org-a', 'user-a', NOW)).resolves.toEqual({ granted: false, reason: 'user_daily_limit' })
    await expect(a.nativeBegin('org-b', 'user-a', NOW)).resolves.toMatchObject({ granted: true })
  })

  it('perguntas simultâneas em duas réplicas nunca passam do teto de concorrência da empresa', async () => {
    const env = { LUMA_MAX_CONCURRENT_PER_ORG: '4' }
    const [a, b] = [await replica(env), await replica(env)]
    const results = await Promise.all(Array.from({ length: 24 }, (_, i) => (i % 2 ? b : a).nativeBegin('org-a', `user-${i}`, NOW)))
    expect(results.filter((r) => r.granted)).toHaveLength(4)
    expect(results.filter((r) => !r.granted)).toEqual(Array.from({ length: 20 }, () => ({ granted: false, reason: 'busy_organization' })))
    await expect(a.nativeBegin('org-b', 'user-x', NOW)).resolves.toMatchObject({ granted: true })
  })

  it('leituras simultâneas nunca passam do teto da empresa no dia nem do teto da pergunta; bilhete é do usuário', async () => {
    const env = { LUMA_MAX_READS_PER_ORG_PER_DAY: '20', LUMA_MAX_READS_PER_QUESTION: '8', LUMA_MAX_CONCURRENT_PER_ORG: '50' }
    const [a, b] = [await replica(env), await replica(env)]
    const begun = (await Promise.all(Array.from({ length: 10 }, (_, i) => a.nativeBegin('org-a', `user-${i}`, NOW)))) as Array<{ granted: true; questionId: string }>
    const q = begun[0]
    await expect(b.nativeReads('org-a', 'user-0', q.questionId, 3, NOW)).resolves.toEqual({ granted: true })
    const results = await Promise.all(begun.slice(1).map((other, k) => (k % 2 ? a : b).nativeReads('org-a', `user-${k + 1}`, other.questionId, 3, NOW)))
    expect(results.filter((r) => r.granted)).toHaveLength(5) // 3 + 5 × 3 = 18 ≤ 20
    const own = await b.nativeReads('org-a', 'user-0', q.questionId, 1, NOW)
    expect(own.granted).toBe(true) // 19
    await expect(b.nativeReads('org-a', 'user-1', q.questionId, 1, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(a.nativeReads('org-b', 'user-0', q.questionId, 1, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(a.nativeReads('org-a', 'user-0', q.questionId, 5, NOW)).resolves.toEqual({ granted: false, reason: 'question_reads' })
    await expect(a.nativeReads('org-a', 'user-0', q.questionId, 2, NOW)).resolves.toEqual({ granted: false, reason: 'organization_daily_reads' })
  })

  it('a concessão expira sozinha (TTL do Redis); chaves com hash, sem ids em texto, e todas com validade', async () => {
    const a = await replica({ LUMA_QUESTION_LEASE_MS: '300', LUMA_MAX_CONCURRENT_PER_ORG: '1' })
    const q = (await a.nativeBegin('org-secreta', 'user-secreto', NOW)) as { granted: true; questionId: string }
    await expect(a.nativeReads('org-secreta', 'user-secreto', q.questionId, 2, NOW)).resolves.toEqual({ granted: true })
    await expect(a.nativeBegin('org-secreta', 'outro-usuario', NOW)).resolves.toEqual({ granted: false, reason: 'busy_organization' })
    const keys = await admin.keys('nexogestao:test:luma:v1:*')
    expect(keys.join(' ')).not.toMatch(/secret/)
    for (const key of keys) {
      expect(await admin.pttl(key)).toBeGreaterThan(0)
      // Hash da empresa; a única exceção é a vaga global da L1-D1.1, que não é de empresa nenhuma.
      expect(key).toMatch(/\{([0-9a-f]{32}|luma-global)\}/)
    }
    await sleep(450)
    // BFF caiu sem encerrar: a pergunta expirou, a concorrência voltou.
    await expect(a.nativeBegin('org-secreta', 'outro-usuario', NOW)).resolves.toMatchObject({ granted: true })
    await expect(a.nativeReads('org-secreta', 'user-secreto', q.questionId, 1, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
  })

  it('admissão respeita a validade por conversa e fim tardio não desfaz o novo vínculo', async () => {
    const [a, b] = [await replica({}), await replica({})]
    const ref = { session: lumaSessionDigest('session-ttl'), conversationId: '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f' }
    const context = '{"v":1,"turns":[]}'
    const first = await a.nativeBegin('org-ttl', 'u', NOW, ref)
    if (!first.granted) throw new Error('primeira concessão ausente')
    await a.nativeFinish('org-ttl', 'u', first.questionId, NOW, { conversation: ref, context })
    const [key] = await admin.keys('nexogestao:test:luma:v1:cx:*')
    expect(key).toBeDefined()
    await admin.hset(key, ref.conversationId, 'c1|' + context)
    const second = await b.nativeBegin('org-ttl', 'u', NOW, ref)
    if (!second.granted) throw new Error('segunda concessão ausente')
    expect(second.context).toBeNull()
    await expect(a.nativeFinish('org-ttl', 'u', first.questionId, NOW)).resolves.toEqual({ finished: false })
    await expect(b.nativeFinish('org-ttl', 'u', second.questionId, NOW, { conversation: ref, context }))
      .resolves.toEqual({ finished: true, saved: true })
  })

  it('L1-D1: contexto da conversa compartilhado entre réplicas, isolado por sessão, limpo e protegido contra resposta atrasada', async () => {
    const [a, b] = [await replica({}), await replica({})]
    const ref = { session: lumaSessionDigest('token-ctx'), conversationId: '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f' }
    const ctx = '{"v":1,"turns":[{"k":"answer","c":["agenda"],"i":[],"p":["hoje"],"t":1}]}'
    const q1 = (await a.nativeBegin('org-ctx', 'user-a', NOW, ref)) as { granted: true; questionId: string; context: string | null }
    expect(q1.context).toBeNull()
    await expect(a.nativeFinish('org-ctx', 'user-a', q1.questionId, NOW, { conversation: ref, context: ctx })).resolves.toEqual({ finished: true, saved: true })
    const q2 = (await b.nativeBegin('org-ctx', 'user-a', NOW, ref)) as { granted: true; questionId: string; context: string | null }
    expect(q2.context).toBe(ctx)
    const other = (await b.nativeBegin('org-ctx', 'user-b', NOW, ref)) as { granted: true; questionId: string; context: string | null }
    expect(other.context).toBeNull()
    await b.nativeFinish('org-ctx', 'user-b', other.questionId, NOW)
    // Limpa com a pergunta q2 em andamento: a resposta atrasada não recria o contexto.
    await expect(a.clearConversation('org-ctx', 'user-a', ref, NOW)).resolves.toEqual({ cleared: true })
    await expect(b.nativeFinish('org-ctx', 'user-a', q2.questionId, NOW, { conversation: ref, context: ctx })).resolves.toEqual({ finished: true, saved: false })
    const q3 = (await a.nativeBegin('org-ctx', 'user-a', NOW, ref)) as { granted: true; questionId: string; context: string | null }
    expect(q3.context).toBeNull()
    // L1-D1.1: limpar apaga a entrada (sem marca); a próxima pergunta grava de novo normalmente.
    await expect(a.nativeFinish('org-ctx', 'user-a', q3.questionId, NOW, { conversation: ref, context: ctx })).resolves.toEqual({ finished: true, saved: true })
    // Nenhum id em texto nas chaves; validade de até 15 minutos.
    const keys = await admin.keys('*cx:*')
    expect(keys.length).toBe(1)
    expect(keys[0]).not.toMatch(/org-ctx|user-a|token/)
    const ttl = await admin.pttl(keys[0])
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(15 * 60 * 1000)
    await expect(b.clearSession('org-ctx', 'user-a', ref.session, NOW)).resolves.toEqual({ cleared: true })
    expect(await admin.keys('*cx:*')).toEqual([])
    // L1-D1.1: limpar muitas vezes (conversas inexistentes) não cria marca nenhuma.
    for (let n = 0; n < 200; n += 1) {
      await a.clearConversation('org-ctx', 'user-a', { session: ref.session, conversationId: `3f2b8c1e-9d4a-4c7b-8e2f-${String(n).padStart(12, '0')}` }, NOW)
    }
    expect(await admin.keys('*cx:*')).toEqual([])
    // Nenhum vínculo pergunta→conversa sobra depois das perguntas encerradas.
    expect(await admin.keys('*cb:*')).toEqual([])
  })

  it('L1-D1.1: vaga global somando réplicas; devolvida no fim; resumo com cardinalidade e memória do Redis', async () => {
    const [a, b] = [await replica({ LUMA_MAX_CONCURRENT_GLOBAL: '2' }), await replica({ LUMA_MAX_CONCURRENT_GLOBAL: '2' })]
    const q1 = await a.nativeBegin('org-g1', 'u1', NOW)
    const q2 = await b.nativeBegin('org-g2', 'u2', NOW)
    await expect(a.nativeBegin('org-g3', 'u3', NOW)).resolves.toEqual({ granted: false, reason: 'busy_global' })
    if (q1.granted !== true || q2.granted !== true) throw new Error('negado')
    await b.nativeFinish('org-g1', 'u1', q1.questionId, NOW)
    const q3 = await a.nativeBegin('org-g3', 'u3', NOW)
    expect(q3).toMatchObject({ granted: true })
    await a.checkRedisMemory()
    const summary = await a.logSummary()
    expect(summary).toMatchObject({ event: 'luma_usage_summary', globalInflight: 2, contextSavesPaused: false })
    expect((summary.keys as { byType: Record<string, number> }).byType.gi).toBe(1)
    if (q3.granted === true) await a.nativeFinish('org-g3', 'u3', q3.questionId, NOW)
    await b.nativeFinish('org-g2', 'u2', q2.questionId, NOW)
    expect(await admin.zcard('nexogestao:test:luma:v1:gi:{luma-global}')).toBe(0)
  })

  it('L1-D1.1: sair de uma sessão não desfaz a pergunta em andamento de outra sessão do mesmo usuário (P2 do Codex na #1407)', async () => {
    const [a] = [await replica({})]
    const sA = { session: lumaSessionDigest('token-sessao-a'), conversationId: '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f' }
    const sB = { session: lumaSessionDigest('token-sessao-b'), conversationId: '4f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f' }
    const ctx = '{"v":1,"turns":[]}'
    const q = (await a.nativeBegin('org-s', 'user-s', NOW, sB)) as { granted: true; questionId: string }
    await expect(a.clearSession('org-s', 'user-s', sA.session, NOW)).resolves.toEqual({ cleared: true })
    await expect(a.nativeFinish('org-s', 'user-s', q.questionId, NOW, { conversation: sB, context: ctx })).resolves.toEqual({ finished: true, saved: true })
    // E sair da sessão B (com pergunta em andamento) barra a resposta atrasada de B.
    const q2 = (await a.nativeBegin('org-s', 'user-s', NOW, sB)) as { granted: true; questionId: string }
    await a.clearSession('org-s', 'user-s', sB.session, NOW)
    await expect(a.nativeFinish('org-s', 'user-s', q2.questionId, NOW, { conversation: sB, context: ctx })).resolves.toEqual({ finished: true, saved: false })
  })

  it('Redis fora do ar: falha fechada (503) em begin, reads e finish', async () => {
    const a = await replica({})
    const q = (await a.nativeBegin('org-a', 'user-a', NOW)) as { granted: true; questionId: string }
    expect(q.granted).toBe(true)
    server?.kill('SIGKILL')
    await sleep(300)
    await expect(a.nativeBegin('org-a', 'user-b', NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await expect(a.nativeReads('org-a', 'user-a', q.questionId, 1, NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await expect(a.nativeFinish('org-a', 'user-a', q.questionId, NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await startServer()
    if (admin.status !== 'ready') await admin.connect().catch(() => undefined)
  })
})
