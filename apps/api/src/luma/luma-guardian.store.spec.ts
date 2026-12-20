import { LumaUsageStore, readLumaUsageConfig } from './luma-usage.store'

/**
 * Luma L1-D1.1 — Resource Guardian na API (modo memória; o Redis real fica em
 * luma-native-usage.redis.spec.ts): vaga global entre empresas, devolução da vaga, resumo agregado
 * sem ids em claro e pausa do contexto quando o Redis está perto do limite de memória.
 */
const NOW = new Date('2026-12-15T15:00:00Z')
const store = (env: Record<string, string> = {}) => new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', LUMA_MAX_CONCURRENT_GLOBAL: '2', ...env }))

describe('Luma L1-D1.1 — Resource Guardian (API)', () => {
  it('lê os limites novos com teto seguro', () => {
    expect(readLumaUsageConfig({}).maxConcurrentGlobal).toBe(32)
    expect(readLumaUsageConfig({ LUMA_MAX_CONCURRENT_GLOBAL: '99999' }).maxConcurrentGlobal).toBe(500)
    expect(readLumaUsageConfig({ LUMA_MAX_REDIS_MEMORY_RATIO: '5' }).maxRedisMemoryRatio).toBe(0.99)
  })

  it('vaga global soma todas as empresas; o fim da pergunta devolve a vaga', async () => {
    const s = store()
    const a = await s.nativeBegin('org-a', 'u1', NOW)
    const b = await s.nativeBegin('org-b', 'u2', NOW)
    await expect(s.nativeBegin('org-c', 'u3', NOW)).resolves.toEqual({ granted: false, reason: 'busy_global' })
    if (a.granted !== true || b.granted !== true) throw new Error('negado')
    await s.nativeFinish('org-a', 'u1', a.questionId, NOW)
    await expect(s.nativeBegin('org-c', 'u3', NOW)).resolves.toMatchObject({ granted: true })
  })

  it('recusa da empresa ou do usuário não prende vaga global', async () => {
    const s = store({ LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '1' })
    const first = await s.nativeBegin('org-a', 'u1', NOW)
    if (first.granted !== true) throw new Error('negado')
    await s.nativeFinish('org-a', 'u1', first.questionId, NOW)
    for (let n = 0; n < 5; n += 1) await expect(s.nativeBegin('org-a', 'u1', NOW)).resolves.toEqual({ granted: false, reason: 'user_daily_limit' })
    await expect(s.nativeBegin('org-b', 'u2', NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.nativeBegin('org-c', 'u3', NOW)).resolves.toMatchObject({ granted: true })
  })

  it('encerrar a pergunta de outro usuário não devolve a vaga dele', async () => {
    const s = store()
    const a = await s.nativeBegin('org-a', 'u1', NOW)
    await s.nativeBegin('org-b', 'u2', NOW)
    if (a.granted !== true) throw new Error('negado')
    await s.nativeFinish('org-a', 'intruso', a.questionId, NOW)
    await expect(s.nativeBegin('org-c', 'u3', NOW)).resolves.toEqual({ granted: false, reason: 'busy_global' })
  })

  it('a vaga global vence sozinha com a concessão', async () => {
    const s = store()
    await s.nativeBegin('org-a', 'u1', NOW)
    await s.nativeBegin('org-b', 'u2', NOW)
    await expect(s.nativeBegin('org-c', 'u3', new Date(NOW.getTime() + 31_000))).resolves.toMatchObject({ granted: true })
  })

  it('resumo agregado: contadores, empresas ativas e maior volume, sem ids em claro; zera a janela', async () => {
    const s = store({ LUMA_MAX_CONCURRENT_GLOBAL: '50' })
    for (const [org, user] of [['org-secreta', 'u1'], ['org-secreta', 'u2'], ['outra-org', 'u3']]) {
      const q = await s.nativeBegin(org, user, NOW)
      if (q.granted === true) await s.nativeFinish(org, user, q.questionId, NOW)
    }
    const summary = await s.logSummary()
    expect(summary).toMatchObject({ event: 'luma_usage_summary', organizationsActive: 2, maxQuestionsPerOrganization: 2, counters: { 'begin.granted': 3 } })
    expect(JSON.stringify(summary)).not.toMatch(/org-secreta|outra-org|u1|u2|u3/)
    expect(await s.logSummary()).toMatchObject({ organizationsActive: 0, counters: {} })
  })

  it('Redis perto do limite de memória: encerra a pergunta sem gravar o contexto', async () => {
    const s = store()
    ;(s as unknown as { contextSavesPaused: boolean }).contextSavesPaused = true
    const ref = { session: 'a'.repeat(32), conversationId: '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f' }
    const q = await s.nativeBegin('org-a', 'u1', NOW, ref)
    if (q.granted !== true) throw new Error('negado')
    await expect(s.nativeFinish('org-a', 'u1', q.questionId, NOW, { conversation: ref, context: '{"v":1,"turns":[]}' })).resolves.toEqual({ finished: true, saved: false })
    expect((await s.logSummary()).counters).toMatchObject({ 'context.save_paused': 1 })
  })
})
