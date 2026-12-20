import { LUMA_CONTEXT_TTL_MS, LumaUsageStore, lumaSessionDigest, readLumaUsageConfig } from './luma-usage.store'

/**
 * Luma L1-D1 — memória de conversa no livro de uso (modo memória; o Redis real fica em
 * luma-native-usage.redis.spec.ts). A API guarda um texto opaco por empresa, usuário, sessão e conversa.
 */
const NOW = new Date('2026-12-15T15:00:00Z')
const S1 = lumaSessionDigest('token-1')
const S2 = lumaSessionDigest('token-2')
const C1 = '3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f'
const C2 = '4f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f'
const CTX = '{"v":1,"turns":[{"k":"answer","c":["agenda"],"i":[],"p":["hoje"],"t":1}]}'
const store = () => new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test' }))

async function turn(s: LumaUsageStore, at: Date, ref = { session: S1, conversationId: C1 }, org = 'org-a', user = 'user-a', save: string | null = CTX) {
  const begun = await s.nativeBegin(org, user, at, ref)
  if (begun.granted !== true) throw new Error("negado")
  if (save !== null) await s.nativeFinish(org, user, begun.questionId, at, { conversation: ref, context: save })
  else await s.nativeFinish(org, user, begun.questionId, at)
  return begun
}

describe('Luma L1-D1 — contexto de conversa (modo memória)', () => {
  it('a sessão é o hash do token (o token não é guardado)', () => {
    expect(S1).toMatch(/^[0-9a-f]{32}$/)
    expect(S1).not.toBe(S2)
    expect(S1).not.toContain('token')
  })

  it('guarda e devolve o contexto da mesma conversa; sem conversa, a resposta é a da L1-C', async () => {
    const s = store()
    expect((await turn(s, NOW)).context).toBeNull()
    expect((await turn(s, NOW, undefined, undefined, undefined, null)).context).toBe(CTX)
    const plain = await s.nativeBegin('org-b', 'user-a', NOW)
    expect(plain).toEqual({ granted: true, questionId: expect.any(String) })
  })

  it('isolado por empresa, usuário, sessão e conversa', async () => {
    const s = store()
    await turn(s, NOW)
    for (const [ref, org, user] of [
      [{ session: S2, conversationId: C1 }, 'org-a', 'user-a'],
      [{ session: S1, conversationId: C2 }, 'org-a', 'user-a'],
      [{ session: S1, conversationId: C1 }, 'org-b', 'user-a'],
      [{ session: S1, conversationId: C1 }, 'org-a', 'user-b'],
    ] as const) {
      expect((await turn(s, NOW, ref, org, user, null)).context).toBeNull()
    }
  })

  it('expira 15 minutos depois da última gravação', async () => {
    const s = store()
    await turn(s, NOW)
    const later = new Date(NOW.getTime() + LUMA_CONTEXT_TTL_MS + 1)
    expect((await turn(s, later, undefined, undefined, undefined, null)).context).toBeNull()
  })

  it('limpar: apaga, e uma resposta atrasada da pergunta em andamento não recria o contexto', async () => {
    const s = store()
    await turn(s, NOW)
    const inflight = await s.nativeBegin('org-a', 'user-a', NOW, { session: S1, conversationId: C1 })
    if (!inflight.granted) throw new Error('negado')
    await expect(s.clearConversation('org-a', 'user-a', { session: S1, conversationId: C1 }, NOW)).resolves.toEqual({ cleared: true })
    await expect(s.nativeFinish('org-a', 'user-a', inflight.questionId, NOW, { conversation: { session: S1, conversationId: C1 }, context: CTX })).resolves.toEqual({ finished: true, saved: false })
    expect((await turn(s, NOW, undefined, undefined, undefined, null)).context).toBeNull()
  })

  it('saída do app apaga todas as conversas da sessão', async () => {
    const s = store()
    await turn(s, NOW)
    await turn(s, NOW, { session: S1, conversationId: C2 })
    await expect(s.clearSession('org-a', 'user-a', S1, NOW)).resolves.toEqual({ cleared: true })
    expect((await turn(s, NOW, undefined, undefined, undefined, null)).context).toBeNull()
    expect((await turn(s, NOW, { session: S1, conversationId: C2 }, undefined, undefined, null)).context).toBeNull()
  })

  it('pergunta vencida (concessão expirada) ou de outro usuário não grava', async () => {
    const s = store()
    const begun = await s.nativeBegin('org-a', 'user-a', NOW, { session: S1, conversationId: C1 })
    if (!begun.granted) throw new Error('negado')
    const late = new Date(NOW.getTime() + 31_000)
    await expect(s.nativeFinish('org-a', 'user-b', begun.questionId, late, { conversation: { session: S1, conversationId: C1 }, context: CTX })).resolves.toEqual({ finished: false, saved: false })
    await expect(s.nativeFinish('org-a', 'user-a', begun.questionId, late, { conversation: { session: S1, conversationId: C1 }, context: CTX })).resolves.toMatchObject({ saved: false })
  })

  it('recusa contexto fora do formato (não ASCII, acima de 2 KB) e conversa ou sessão inválidas', async () => {
    const s = store()
    for (const [ref, context] of [
      [{ session: S1, conversationId: C1 }, 'R$ 1.000,00 — José'],
      [{ session: S1, conversationId: C1 }, 'x'.repeat(2049)],
      [{ session: S1, conversationId: 'org-b' }, CTX],
      [{ session: 'abc', conversationId: C1 }, CTX],
    ] as const) {
      const begun = await s.nativeBegin('org-a', 'user-a', NOW)
      if (!begun.granted) throw new Error('negado')
      await expect(s.nativeFinish('org-a', 'user-a', begun.questionId, NOW, { conversation: ref, context })).resolves.toMatchObject({ saved: false })
    }
  })

  it('no máximo 8 conversas por sessão', async () => {
    const s = store()
    const ids = Array.from({ length: 9 }, (_, n) => `3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e${String(n).padStart(2, '0')}`)
    for (const id of ids.slice(0, 8)) await turn(s, NOW, { session: S1, conversationId: id })
    const begun = await s.nativeBegin('org-a', 'user-a', NOW, { session: S1, conversationId: ids[8] })
    if (!begun.granted) throw new Error('negado')
    await expect(s.nativeFinish('org-a', 'user-a', begun.questionId, NOW, { conversation: { session: S1, conversationId: ids[8] }, context: CTX })).resolves.toMatchObject({ saved: false })
  })

  it('conversas limpas não ocupam vaga: limpar 8 e abrir a 9ª ainda guarda (P2 do Codex na #1406)', async () => {
    const s = store()
    const ids = Array.from({ length: 9 }, (_, n) => `3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e${String(n).padStart(2, '0')}`)
    for (const id of ids.slice(0, 8)) {
      await turn(s, NOW, { session: S1, conversationId: id })
      await s.clearConversation('org-a', 'user-a', { session: S1, conversationId: id }, NOW)
    }
    await turn(s, NOW, { session: S1, conversationId: ids[8] })
    expect((await turn(s, NOW, { session: S1, conversationId: ids[8] }, undefined, undefined, null)).context).toBe(CTX)
  })

  it('cada conversa vence sozinha: atividade numa não prolonga a outra', async () => {
    const s = store()
    await turn(s, NOW)
    const later = new Date(NOW.getTime() + 10 * 60_000)
    await turn(s, later, { session: S1, conversationId: C2 })
    const after = new Date(NOW.getTime() + 16 * 60_000)
    expect((await turn(s, after, undefined, undefined, undefined, null)).context).toBeNull()
    expect((await turn(s, after, { session: S1, conversationId: C2 }, undefined, undefined, null)).context).toBe(CTX)
  })

  it('L1-D1.1: limpar repetidamente (inclusive conversas inexistentes) não acumula nada', async () => {
    const s = store()
    await turn(s, NOW)
    for (let n = 0; n < 500; n += 1) {
      const id = `3f2b8c1e-9d4a-4c7b-8e2f-${String(n).padStart(12, '0')}`
      await s.clearConversation('org-a', 'user-a', { session: S1, conversationId: id }, NOW)
    }
    await s.clearConversation('org-a', 'user-a', { session: S1, conversationId: C1 }, NOW)
    expect((s as unknown as { contexts: Map<string, Map<string, unknown>> }).contexts.size).toBe(0)
  })

  it('L1-D1.1: sair do app com pergunta em andamento — a resposta atrasada não recria a conversa', async () => {
    const s = store()
    const inflight = await s.nativeBegin('org-a', 'user-a', NOW, { session: S1, conversationId: C1 })
    if (inflight.granted !== true) throw new Error('negado')
    await s.clearSession('org-a', 'user-a', S1, NOW)
    await expect(s.nativeFinish('org-a', 'user-a', inflight.questionId, NOW, { conversation: { session: S1, conversationId: C1 }, context: CTX })).resolves.toEqual({ finished: true, saved: false })
  })

  it('L1-D1.1: limpar logo depois da admissão (antes da leitura do contexto) não é desfeito (P2 do Codex na #1407)', async () => {
    const s = store()
    const pending = s.nativeBegin('org-a', 'user-a', NOW, { session: S1, conversationId: C1 })
    await s.clearConversation('org-a', 'user-a', { session: S1, conversationId: C1 }, NOW)
    const begun = await pending
    if (begun.granted !== true) throw new Error('negado')
    await expect(s.nativeFinish('org-a', 'user-a', begun.questionId, NOW, { conversation: { session: S1, conversationId: C1 }, context: CTX })).resolves.toEqual({ finished: true, saved: false })
  })

  it('L1-D1.1: sair de uma sessão não desfaz a pergunta de outra sessão do mesmo usuário', async () => {
    const s = store()
    const q = await s.nativeBegin('org-a', 'user-a', NOW, { session: S2, conversationId: C2 })
    if (q.granted !== true) throw new Error('negado')
    await s.clearSession('org-a', 'user-a', S1, NOW)
    await expect(s.nativeFinish('org-a', 'user-a', q.questionId, NOW, { conversation: { session: S2, conversationId: C2 }, context: CTX })).resolves.toEqual({ finished: true, saved: true })
  })
})
