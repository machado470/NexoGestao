import { LumaUsageStore, LumaUsageUnavailableException, readLumaUsageConfig } from './luma-usage.store'

const NOW = new Date('2026-12-14T15:00:00Z')

const store = (env: Record<string, string> = {}) => new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', ...env }))

describe('Luma — livro de uso (modo memória)', () => {
  it('padrões: memória, 30 perguntas por usuário/dia, 200 mil tokens por empresa/mês, 8 mil por chamada', () => {
    expect(readLumaUsageConfig({})).toMatchObject({
      mode: 'memory',
      production: false,
      maxQuestionsPerUserPerDay: 30,
      maxTokensPerOrganizationPerMonth: 200_000,
      maxTokensPerCall: 8_000,
      keyPrefix: 'nexogestao:development:luma:v1:',
    })
    expect(() => readLumaUsageConfig({ LUMA_USAGE_STORAGE: 'disk' })).toThrow('LUMA_USAGE_STORAGE')
  })

  it('em produção, o modo memória falha fechado (503): contadores por processo não são limite', async () => {
    const prod = new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'production' }))
    await expect(prod.reserveQuestion('org-a', 'user-a', NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
    await expect(prod.reserveTokens('org-a', 100, NOW)).rejects.toBeInstanceOf(LumaUsageUnavailableException)
  })

  it('redis sem conexão não sobe', () => {
    expect(() => new LumaUsageStore(readLumaUsageConfig({ LUMA_USAGE_STORAGE: 'redis' }), null)).toThrow('REDIS_URL')
  })

  it('limite de perguntas por usuário e por dia, separado por empresa e por usuário', async () => {
    const s = store({ LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '2' })
    await expect(s.reserveQuestion('org-a', 'user-a', NOW)).resolves.toEqual({ granted: true })
    await expect(s.reserveQuestion('org-a', 'user-a', NOW)).resolves.toEqual({ granted: true })
    await expect(s.reserveQuestion('org-a', 'user-a', NOW)).resolves.toEqual({ granted: false, reason: 'user_daily_limit' })
    await expect(s.reserveQuestion('org-a', 'user-b', NOW)).resolves.toEqual({ granted: true })
    await expect(s.reserveQuestion('org-b', 'user-a', NOW)).resolves.toEqual({ granted: true })
    await expect(s.reserveQuestion('org-a', 'user-a', new Date('2026-12-15T00:00:01Z'))).resolves.toEqual({ granted: true })
  })

  it('reserva conta contra o teto na hora: a reserva que passaria do teto é recusada (P2 do Codex na #1396)', async () => {
    const s = store({ LUMA_MAX_TOKENS_PER_ORG_PER_MONTH: '1000' })
    const first = await s.reserveTokens('org-a', 600, NOW)
    expect(first).toMatchObject({ granted: true, reservationId: expect.stringMatching(/^2026-12\.[0-9a-f-]{36}$/) })
    // Ainda sem acerto da primeira: a segunda já enxerga os 600 reservados.
    await expect(s.reserveTokens('org-a', 500, NOW)).resolves.toEqual({ granted: false, reason: 'organization_monthly_limit' })
    await expect(s.reserveTokens('org-a', 400, NOW)).resolves.toMatchObject({ granted: true })
    await expect(s.reserveTokens('org-a', 1, NOW)).resolves.toEqual({ granted: false, reason: 'organization_monthly_limit' })
    // Outra empresa tem o próprio teto.
    await expect(s.reserveTokens('org-b', 1000, NOW)).resolves.toMatchObject({ granted: true })
  })

  it('reservas simultâneas nunca passam do teto', async () => {
    const s = store({ LUMA_MAX_TOKENS_PER_ORG_PER_MONTH: '1000' })
    const results = await Promise.all(Array.from({ length: 20 }, () => s.reserveTokens('org-a', 100, NOW)))
    expect(results.filter((r) => r.granted)).toHaveLength(10)
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(1000)
  })

  it('acerto soma só o excedente, nunca devolve, e vale uma vez só', async () => {
    const s = store()
    const r = (await s.reserveTokens('org-a', 700, NOW)) as { granted: true; reservationId: string }
    await expect(s.settleTokens('org-a', r.reservationId, 300, NOW)).resolves.toEqual({ settled: true })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(700)
    await expect(s.settleTokens('org-a', r.reservationId, 5000, NOW)).resolves.toEqual({ settled: false })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(700)

    const r2 = (await s.reserveTokens('org-a', 100, NOW)) as { granted: true; reservationId: string }
    await s.settleTokens('org-a', r2.reservationId, 250, NOW)
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(950)
  })

  it('outra empresa não acerta reserva alheia, e id inválido não faz nada', async () => {
    const s = store()
    const r = (await s.reserveTokens('org-a', 100, NOW)) as { granted: true; reservationId: string }
    await expect(s.settleTokens('org-b', r.reservationId, 9000, NOW)).resolves.toEqual({ settled: false })
    expect(await s.tokensThisMonth('org-b', NOW)).toBe(0)
    await expect(s.settleTokens('org-a', 'qualquer-coisa', 9000, NOW)).resolves.toEqual({ settled: false })
    expect(await s.tokensThisMonth('org-a', NOW)).toBe(100)
  })

  it('chaves com hash: nenhum id de empresa ou usuário em texto', () => {
    const keys = store().keys('org-secreta', 'user-secreto', NOW)
    const all = [keys.question, keys.tokens(), keys.reservation('2026-12', 'x')].join(' ')
    expect(all).not.toMatch(/secret/)
    expect(keys.question).toMatch(/^nexogestao:test:luma:v1:q:\{[0-9a-f]{32}\}:[0-9a-f]{32}:2026-12-14$/)
    expect(keys.tokens()).toMatch(/^nexogestao:test:luma:v1:t:\{[0-9a-f]{32}\}:2026-12$/)
  })
})
