import { LUMA_MAX_CALLS_PER_QUESTION, LumaUsageStore, LumaUsageUnavailableException, readLumaUsageConfig } from './luma-usage.store'

const NOW = new Date('2026-12-14T15:00:00Z')

const store = (env: Record<string, string> = {}) => new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', ...env }))

/** Bilhete de uma pergunta do usuário (como o BFF faz antes das chamadas ao provedor). */
async function ticket(s: LumaUsageStore, org = 'org-a', user = 'user-a') {
  const reply = await s.reserveQuestion(org, user, NOW)
  if (!reply.granted) throw new Error('sem bilhete')
  return reply.questionId
}

describe('Luma — livro de uso (modo memória)', () => {
  it('padrões: memória, 30 perguntas/usuário/dia, 200 mil tokens/empresa/mês, 8 mil por chamada, 12 mil por pergunta', () => {
    expect(readLumaUsageConfig({})).toMatchObject({
      mode: 'memory',
      production: false,
      maxQuestionsPerUserPerDay: 30,
      maxTokensPerOrganizationPerMonth: 200_000,
      maxTokensPerCall: 8_000,
      maxTokensPerQuestion: 12_000,
      keyPrefix: 'nexogestao:development:luma:v1:',
    })
    expect(LUMA_MAX_CALLS_PER_QUESTION).toBe(2)
    expect(() => readLumaUsageConfig({ LUMA_USAGE_STORAGE: 'disk' })).toThrow('LUMA_USAGE_STORAGE')
  })

  it('em produção, o modo memória falha fechado (503): contadores por processo não são limite', async () => {
    const prod = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'production' }))
    await expect(prod.reserveQuestion('org-a', 'user-a', NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await expect(prod.reserveTokens('org-a', 'user-a', '2026-12-14.00000000-0000-4000-8000-000000000000', 100, NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
  })

  it('redis sem conexão não sobe', () => {
    expect(() => new LumaUsageStore(readLumaUsageConfig({ LUMA_USAGE_STORAGE: 'redis' }), null)).toThrow('REDIS_URL')
  })

  it('limite de perguntas por usuário e por dia, separado por empresa e por usuário; cada pergunta recebe um bilhete', async () => {
    const s = store({ LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '2' })
    await expect(s.reserveQuestion('org-a', 'user-a', NOW)).resolves.toMatchObject({ granted: true, questionId: expect.stringMatching(/^2026-12-14\.[0-9a-f-]{36}$/) })
    await expect(s.reserveQuestion('org-a', 'user-a', NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.reserveQuestion('org-a', 'user-a', NOW)).resolves.toEqual({ granted: false, reason: 'user_daily_limit' })
    await expect(s.reserveQuestion('org-a', 'user-b', NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.reserveQuestion('org-b', 'user-a', NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.reserveQuestion('org-a', 'user-a', new Date('2026-12-15T00:00:01Z'))).resolves.toMatchObject({ granted: true })
  })

  it('reserva conta contra o teto na hora: a reserva que passaria do teto é recusada (P2 do Codex na #1396)', async () => {
    const s = store({ LUMA_MAX_TOKENS_PER_ORG_PER_MONTH: '1000' })
    const q1 = await ticket(s)
    const first = await s.reserveTokens('org-a', 'user-a', q1, 600, NOW)
    expect(first).toMatchObject({ granted: true, reservationId: expect.stringMatching(/^2026-12\.[0-9a-f-]{36}$/) })
    // Ainda sem acerto da primeira: a segunda já enxerga os 600 reservados.
    const q2 = await ticket(s)
    await expect(s.reserveTokens('org-a', 'user-a', q2, 500, NOW)).resolves.toEqual({ granted: false, reason: 'organization_monthly_limit' })
    await expect(s.reserveTokens('org-a', 'user-a', q2, 400, NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.reserveTokens('org-a', 'user-a', await ticket(s), 1, NOW)).resolves.toEqual({ granted: false, reason: 'organization_monthly_limit' })
    // Outra empresa tem o próprio teto.
    await expect(s.reserveTokens('org-b', 'user-a', await ticket(s, 'org-b'), 1000, NOW)).resolves.toMatchObject({ granted: true })
  })

  it('reservas simultâneas nunca passam do teto', async () => {
    const s = store({ LUMA_MAX_TOKENS_PER_ORG_PER_MONTH: '1000' })
    const tickets = await Promise.all(Array.from({ length: 20 }, (_, i) => ticket(s, 'org-a', `user-${i}`)))
    const results = await Promise.all(tickets.map((q, i) => s.reserveTokens('org-a', `user-${i}`, q, 100, NOW)))
    expect(results.filter((r) => r.granted)).toHaveLength(10)
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(1000)
  })

  it('bilhete: no máximo 2 chamadas e o teto por pergunta; só vale para o mesmo usuário da mesma empresa', async () => {
    const s = store({ LUMA_MAX_TOKENS_PER_QUESTION: '1500' })
    const q = await ticket(s)
    await expect(s.reserveTokens('org-a', 'user-a', q, 1000, NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.reserveTokens('org-a', 'user-a', q, 600, NOW)).resolves.toEqual({ granted: false, reason: 'question_budget' })
    await expect(s.reserveTokens('org-a', 'user-a', q, 500, NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.reserveTokens('org-a', 'user-a', q, 1, NOW)).resolves.toEqual({ granted: false, reason: 'question_budget' })

    const other = await ticket(s)
    await expect(s.reserveTokens('org-a', 'user-b', other, 10, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(s.reserveTokens('org-b', 'user-a', other, 10, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(s.reserveTokens('org-a', 'user-a', 'inventado', 10, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(s.reserveTokens('org-a', 'user-a', '2026-12-14.00000000-0000-4000-8000-000000000000', 10, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    // Bilhete vencido (15 minutos).
    await expect(s.reserveTokens('org-a', 'user-a', other, 10, new Date(NOW.getTime() + 16 * 60_000))).resolves.toEqual({ granted: false, reason: 'question_invalid' })
  })

  it('sem perguntas, não há como esgotar o teto da empresa chamando a rota direto', async () => {
    const s = store({ LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '1', LUMA_MAX_TOKENS_PER_QUESTION: '2000' })
    const q = await ticket(s)
    for (let i = 0; i < 10; i += 1) await s.reserveTokens('org-a', 'user-a', q, 1000, NOW)
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(2000)
    await expect(s.reserveQuestion('org-a', 'user-a', NOW)).resolves.toEqual({ granted: false, reason: 'user_daily_limit' })
  })

  it('acerto soma só o excedente, nunca devolve, e vale uma vez só', async () => {
    const s = store()
    const q = await ticket(s)
    const r = (await s.reserveTokens('org-a', 'user-a', q, 700, NOW)) as { granted: true; reservationId: string }
    await expect(s.settleTokens('org-a', 'user-a', q, r.reservationId, 300, NOW)).resolves.toEqual({ settled: true })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(700)
    await expect(s.settleTokens('org-a', 'user-a', q, r.reservationId, 5000, NOW)).resolves.toEqual({ settled: false })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(700)

    const r2 = (await s.reserveTokens('org-a', 'user-a', q, 100, NOW)) as { granted: true; reservationId: string }
    await s.settleTokens('org-a', 'user-a', q, r2.reservationId, 250, NOW)
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(950)
  })

  it('acerto informado pelo cliente nunca passa do teto por pergunta (P1 do Codex na #1402)', async () => {
    const s = store({ LUMA_MAX_TOKENS_PER_QUESTION: '12000' })
    const q = await ticket(s)
    const r = (await s.reserveTokens('org-a', 'user-a', q, 1, NOW)) as { granted: true; reservationId: string }
    await expect(s.settleTokens('org-a', 'user-a', q, r.reservationId, 1_000_000, NOW)).resolves.toEqual({ settled: true })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(12_000)
    // A 2ª chamada da mesma pergunta já não tem espaço.
    await expect(s.reserveTokens('org-a', 'user-a', q, 1, NOW)).resolves.toEqual({ granted: false, reason: 'question_budget' })
  })

  it('outra empresa, outro usuário ou outra pergunta não acertam reserva alheia; id inválido não faz nada', async () => {
    const s = store()
    const q = await ticket(s)
    const r = (await s.reserveTokens('org-a', 'user-a', q, 100, NOW)) as { granted: true; reservationId: string }
    await expect(s.settleTokens('org-b', 'user-a', q, r.reservationId, 9000, NOW)).resolves.toEqual({ settled: false })
    expect(await s.tokensThisMonth('org-b', NOW)).toBe(0)
    await expect(s.settleTokens('org-a', 'user-a', await ticket(s), r.reservationId, 9000, NOW)).resolves.toEqual({ settled: false })
    await expect(s.settleTokens('org-a', 'user-a', q, 'qualquer-coisa', 9000, NOW)).resolves.toEqual({ settled: false })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(100)
    // Outro usuário da mesma empresa: a reserva é da pergunta, então o excedente não entra pelo bilhete dele.
    await expect(s.settleTokens('org-a', 'user-b', q, r.reservationId, 9000, NOW)).resolves.toEqual({ settled: true })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(100)
  })

  it('chaves com hash: nenhum id de empresa ou usuário em texto', () => {
    const keys = store().keys('org-secreta', 'user-secreto', NOW)
    const all = [keys.question, keys.tokens(), keys.reservation('2026-12', 'x'), keys.ticket('2026-12-14.x')].join(' ')
    expect(all).not.toMatch(/secret/)
    expect(keys.question).toMatch(/^nexogestao:test:luma:v1:q:\{[0-9a-f]{32}\}:[0-9a-f]{32}:2026-12-14$/)
    expect(keys.tokens()).toMatch(/^nexogestao:test:luma:v1:t:\{[0-9a-f]{32}\}:2026-12$/)
    expect(keys.ticket('2026-12-14.x')).toMatch(/^nexogestao:test:luma:v1:qt:\{[0-9a-f]{32}\}:[0-9a-f]{32}:2026-12-14\.x$/)
  })

  it('L1-C: limites do motor nativo com padrões e tetos; produção sem Redis recusa também as perguntas nativas', async () => {
    const c = readLumaUsageConfig({ NODE_ENV: 'test' })
    expect(c).toMatchObject({ maxQuestionsPerOrganizationPerDay: 600, maxReadsPerQuestion: 8, maxReadsPerOrganizationPerDay: 5_000, maxConcurrentPerOrganization: 4, questionLeaseMs: 30_000 })
    expect(readLumaUsageConfig({ NODE_ENV: 'test', LUMA_MAX_READS_PER_QUESTION: '999', LUMA_MAX_CONCURRENT_PER_ORG: '0' })).toMatchObject({ maxReadsPerQuestion: 20, maxConcurrentPerOrganization: 4 })
    const prod = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'production' }))
    await expect(prod.nativeBegin('org-a', 'user-a', NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await expect(prod.nativeReads('org-a', 'user-a', '2026-12-14.00000000-0000-4000-8000-000000000000', 1, NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
  })

  it('L1-C: concessão por usuário e por empresa, leituras e fim (modo memória, mesmas regras do Lua)', async () => {
    const s = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', LUMA_MAX_CONCURRENT_PER_ORG: '2', LUMA_MAX_READS_PER_ORG_PER_DAY: '10', LUMA_MAX_QUESTIONS_PER_ORG_PER_DAY: '3' }))
    const a = (await s.nativeBegin('org-a', 'a', NOW)) as { granted: true; questionId: string }
    await expect(s.nativeBegin('org-a', 'a', NOW)).resolves.toEqual({ granted: false, reason: 'busy_user' })
    const b = (await s.nativeBegin('org-a', 'b', NOW)) as { granted: true; questionId: string }
    await expect(s.nativeBegin('org-a', 'c', NOW)).resolves.toEqual({ granted: false, reason: 'busy_organization' })
    await expect(s.nativeReads('org-a', 'a', a.questionId, 8, NOW)).resolves.toEqual({ granted: true })
    await expect(s.nativeReads('org-a', 'a', a.questionId, 1, NOW)).resolves.toEqual({ granted: false, reason: 'question_reads' })
    await expect(s.nativeReads('org-a', 'b', b.questionId, 3, NOW)).resolves.toEqual({ granted: false, reason: 'organization_daily_reads' })
    await expect(s.nativeReads('org-a', 'b', 'invalido', 1, NOW)).resolves.toEqual({ granted: false, reason: 'question_invalid' })
    await expect(s.nativeFinish('org-a', 'a', a.questionId, NOW)).resolves.toEqual({ finished: true })
    await expect(s.nativeFinish('org-a', 'a', a.questionId, NOW)).resolves.toEqual({ finished: false })
    await s.nativeFinish('org-a', 'b', b.questionId, NOW)
    await expect(s.nativeBegin('org-a', 'c', NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.nativeBegin('org-a', 'd', NOW)).resolves.toEqual({ granted: false, reason: 'organization_daily_limit' })
    // A concessão vence sozinha.
    const later = new Date(NOW.getTime() + 31_000)
    await expect(s.nativeBegin('org-b', 'x', NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.nativeBegin('org-b', 'x', later)).resolves.toMatchObject({ granted: true })
  })
})
