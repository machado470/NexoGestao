import { LumaUsageStore, labMetricsOf, labRegressionCase, readLumaUsageConfig } from './luma-usage.store'
import { readLumaTestMode } from './luma-test-mode'

/** §15.9 — cota de testador, reset auditável (consumo preservado) e Laboratório (modo memória). */
const NOW = new Date('2026-12-15T15:00:00Z')
const TESTER = '11111111-2222-4333-8444-555555555555'
const OTHER = '99999999-2222-4333-8444-555555555555'
const ORG = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const ORG_B = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const testMode = (extra: Record<string, string> = {}) =>
  readLumaTestMode({ LUMA_TEST_MODE: 'true', NODE_ENV: 'test', LUMA_TESTER_USER_IDS: TESTER, LUMA_TESTER_DAILY_QUOTA: '5', ...extra })
const store = (mode = testMode(), env: Record<string, string> = {}) =>
  new LumaUsageStore(readLumaUsageConfig({ NODE_ENV: 'test', LUMA_MAX_QUESTIONS_PER_USER_PER_DAY: '2', ...env }), null, { testMode: mode })

async function ask(s: LumaUsageStore, org: string, user: string) {
  const q = await s.nativeBegin(org, user, NOW)
  if (q.granted === true) await s.nativeFinish(org, user, q.questionId, NOW)
  return q
}

const record = (over: Record<string, unknown> = {}) => ({
  question: 'como está a agenda de hoje?', role: 'ADMIN', status: 'answered', text: 'Agenda de hoje: 2 atendimentos [f1].',
  plan: 'answer', capabilities: ['agenda'], periods: ['hoje'], sources: ['agenda'], context: 'standalone', verification: 'ok',
  readsReserved: 2, readsUsed: 2, latencyMs: 40, interpretMs: 0.4, brain: 'native-1', lexicon: '1.2.0', ...over,
})

describe('Luma §15.9 — cota de teste e reset', () => {
  it('testador usa a cota de teste; os demais seguem a cota normal', async () => {
    const s = store()
    for (let n = 0; n < 5; n += 1) expect(await ask(s, ORG, TESTER)).toMatchObject({ granted: true, lab: true })
    expect(await ask(s, ORG, TESTER)).toEqual({ granted: false, reason: 'user_daily_limit' })
    await ask(s, ORG, OTHER)
    await ask(s, ORG, OTHER)
    expect(await ask(s, ORG, OTHER)).toEqual({ granted: false, reason: 'user_daily_limit' })
    expect(await s.nativeBegin(ORG_B, OTHER, NOW)).not.toHaveProperty('lab')
  })

  it('status mostra consumo, saldo e renovação; reset devolve o saldo sem apagar o consumo real', async () => {
    const s = store()
    for (let n = 0; n < 5; n += 1) await ask(s, ORG, TESTER)
    expect(await s.nativeUsageStatus(ORG, TESTER, NOW)).toMatchObject({ testMode: true, tester: true, quota: 5, consumed: 5, remaining: 0, renewsAt: '2026-12-16T00:00:00.000Z' })
    const reset = await s.resetTesterQuota(ORG, TESTER, NOW)
    expect(reset).toMatchObject({ reset: true, consumed: 5, creditBefore: 0, creditAfter: 5 })
    expect(await s.nativeUsageStatus(ORG, TESTER, NOW)).toMatchObject({ consumed: 5, resetCredit: 5, remaining: 5 })
    expect(await ask(s, ORG, TESTER)).toMatchObject({ granted: true })
    expect(await s.nativeUsageStatus(ORG, TESTER, NOW)).toMatchObject({ consumed: 6, remaining: 4 })
  })

  it('reset recusado fora do modo de teste ou para quem não é testador', async () => {
    await expect(store(readLumaTestMode({})).resetTesterQuota(ORG, TESTER, NOW)).resolves.toEqual({ reset: false, reason: 'test_mode_off' })
    await expect(store().resetTesterQuota(ORG, OTHER, NOW)).resolves.toEqual({ reset: false, reason: 'not_a_tester' })
  })

  it('cota de teste não afrouxa a concorrência (uma pergunta por usuário de cada vez)', async () => {
    const s = store()
    expect(await s.nativeBegin(ORG, TESTER, NOW)).toMatchObject({ granted: true })
    expect(await s.nativeBegin(ORG, TESTER, NOW)).toEqual({ granted: false, reason: 'busy_user' })
  })
})

describe('Luma §15.9 — Laboratório', () => {
  it('registra só de testador; isola por empresa; lista do mais novo ao mais velho', async () => {
    const s = store()
    expect(await s.labAppend(ORG, OTHER, record(), NOW)).toEqual({ stored: false })
    await s.labAppend(ORG, TESTER, record({ question: 'primeira' }), NOW)
    await s.labAppend(ORG, TESTER, record({ question: 'segunda' }), NOW)
    expect((await s.labList(ORG, 10, NOW)).map((r) => r.question)).toEqual(['segunda', 'primeira'])
    expect(await s.labList(ORG_B, 10, NOW)).toEqual([])
    expect(JSON.stringify(await s.labList(ORG, 10, NOW))).not.toContain(TESTER)
  })

  it('retenção limitada e teto por empresa', async () => {
    const s = store(testMode({ LUMA_LAB_MAX_RECORDS_PER_ORG: '10', LUMA_LAB_RETENTION_DAYS: '1' }))
    for (let n = 0; n < 15; n += 1) await s.labAppend(ORG, TESTER, record({ question: `q${n}` }), NOW)
    expect((await s.labList(ORG, 100, NOW)).length).toBe(10)
    expect(await s.labList(ORG, 100, new Date(NOW.getTime() + 2 * 86_400_000))).toEqual([])
  })

  it('feedback e indicadores por versão; falha vira caso de regressão', async () => {
    const s = store()
    const a = await s.labAppend(ORG, TESTER, record(), NOW)
    const b = await s.labAppend(ORG, TESTER, record({ status: 'no_data', plan: 'unsupported_period', sources: [], latencyMs: 90, lexicon: '1.3.0' }), NOW)
    await s.labFeedback(ORG, TESTER, a.id!, { verdict: 'correct' }, NOW)
    await s.labFeedback(ORG, TESTER, b.id!, { verdict: 'incorrect', errorClass: 'periodo', note: 'deveria aceitar' }, NOW)
    const m = await s.labMetrics(ORG, NOW)
    expect(m.overall).toMatchObject({ questions: 2, judged: 2, precision: 50, coverage: 50, errorClasses: { periodo: 1 } })
    expect(Object.keys(m.byVersion).sort()).toEqual(['native-1+léxico 1.2.0', 'native-1+léxico 1.3.0'])
    const failed = (await s.labList(ORG, 10, NOW)).find((r) => r.id === b.id)!
    expect(labRegressionCase(failed)).toMatchObject({ source: `laboratorio:${b.id}`, verdict: 'incorrect', errorClass: 'periodo', observed: { plan: 'unsupported_period' } })
  })

  it('quem não é ADMIN só vê, avalia e mede os próprios registros (P1 do Codex na #1408)', async () => {
    const s = store(testMode({ LUMA_TESTER_USER_IDS: `${TESTER},${OTHER}` }))
    const mine = await s.labAppend(ORG, TESTER, record({ question: 'do admin', text: 'Recebido: R$ 9.000,00 [f1].' }), NOW)
    await s.labAppend(ORG, OTHER, record({ question: 'da equipe', role: 'STAFF' }), NOW)
    expect((await s.labList(ORG, 10, NOW, OTHER)).map((r) => r.question)).toEqual(['da equipe'])
    expect(JSON.stringify(await s.labList(ORG, 10, NOW, OTHER))).not.toContain('9.000')
    expect(await s.labFeedback(ORG, OTHER, mine.id!, { verdict: 'correct' }, NOW, true)).toBeNull()
    expect((await s.labMetrics(ORG, NOW, OTHER)).overall.questions).toBe(1)
    // ADMIN (sem dono) vê todos.
    expect((await s.labList(ORG, 10, NOW)).length).toBe(2)
  })

  it('sem modo de teste: nada é listado nem aceita feedback', async () => {
    const s = store(readLumaTestMode({}))
    expect(await s.labList(ORG, 10, NOW)).toEqual([])
    expect(await s.labFeedback(ORG, TESTER, '11111111-2222-4333-8444-555555555555', { verdict: 'correct' }, NOW)).toBeNull()
    expect(labMetricsOf([]).overall).toMatchObject({ questions: 0, precision: null })
  })
})
