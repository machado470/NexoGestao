import { LUMA_PRODUCTION_PROJECT_IDS, isLumaTester, readLumaTestMode } from './luma-test-mode'

/** §15.9 — trava de produção do modo de teste da Luma (falha segura: na dúvida, desligado). */
const TESTER = '11111111-2222-4333-8444-555555555555'
const ORG = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const homolog = { LUMA_TEST_MODE: 'true', LUMA_TEST_MODE_ENVIRONMENT: 'homologacao', RAILWAY_ENVIRONMENT_NAME: 'homologacao', NODE_ENV: 'production', LUMA_TESTER_USER_IDS: TESTER }

describe('Luma §15.9 — modo de teste (trava de produção)', () => {
  it('liga só na homologação declarada, com cota padrão de 5.000', () => {
    const m = readLumaTestMode(homolog)
    expect(m).toMatchObject({ enabled: true, environment: 'homologacao', testerDailyQuota: 5000 })
    expect(isLumaTester(m, ORG, TESTER)).toBe(true)
    expect(isLumaTester(m, ORG, '99999999-2222-4333-8444-555555555555')).toBe(false)
  })

  it.each([
    ['sem LUMA_TEST_MODE', { ...homolog, LUMA_TEST_MODE: '' }],
    ['ambiente de produção pelo nome', { ...homolog, RAILWAY_ENVIRONMENT_NAME: 'production', LUMA_TEST_MODE_ENVIRONMENT: 'production' }],
    ['ambiente "producao"', { ...homolog, RAILWAY_ENVIRONMENT_NAME: 'producao', LUMA_TEST_MODE_ENVIRONMENT: 'producao' }],
    ['projeto de produção', { ...homolog, RAILWAY_PROJECT_ID: LUMA_PRODUCTION_PROJECT_IDS[0] }],
    ['ambiente declarado diferente do real', { ...homolog, LUMA_TEST_MODE_ENVIRONMENT: 'outro' }],
    ['fora do Railway em produção', { LUMA_TEST_MODE: 'true', NODE_ENV: 'production', LUMA_TESTER_USER_IDS: TESTER }],
  ])('desligado: %s', (_name, env) => {
    const m = readLumaTestMode(env as NodeJS.ProcessEnv)
    expect(m.enabled).toBe(false)
    expect(isLumaTester(m, ORG, TESTER)).toBe(false)
  })

  it('ids inválidos são ignorados; empresa de teste vale para todos os usuários dela', () => {
    const m = readLumaTestMode({ ...homolog, LUMA_TESTER_USER_IDS: 'admin,1; DROP', LUMA_TESTER_ORG_IDS: ORG })
    expect(m.testerUserIds.size).toBe(0)
    expect(isLumaTester(m, ORG, TESTER)).toBe(true)
  })

  it('cota e retenção com teto seguro', () => {
    expect(readLumaTestMode({ ...homolog, LUMA_TESTER_DAILY_QUOTA: '999999', LUMA_LAB_RETENTION_DAYS: '999' })).toMatchObject({ testerDailyQuota: 20000, labRetentionDays: 90 })
  })
})
