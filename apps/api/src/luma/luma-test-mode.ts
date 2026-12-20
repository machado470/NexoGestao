/**
 * Luma — modo de teste da homologação (Plano Mestre §15.9).
 *
 * Libera, só para testadores autorizados, uma cota diária maior (5.000 perguntas por padrão), o reset
 * administrativo dessa cota (auditado) e o Laboratório Luma (histórico de perguntas de teste). Nada
 * disso enfraquece o Resource Guardian: concorrência por usuário, empresa e global, disjuntor e limites
 * de memória continuam iguais.
 *
 * Trava de produção (falha segura): o modo só liga quando TODAS as condições valem, e qualquer sinal de
 * produção o desliga, com aviso no log:
 * - `LUMA_TEST_MODE=true`;
 * - `LUMA_TEST_MODE_ENVIRONMENT` igual a `RAILWAY_ENVIRONMENT_NAME` (ou `NODE_ENV` test/development
 *   fora do Railway, para desenvolvimento e testes);
 * - o nome do ambiente não parece produção (`prod`, `production`, `producao`, `produção`, `main`);
 * - o projeto do Railway não é o projeto de produção conhecido.
 * Ligar por engano em produção não tem efeito: as variáveis são ignoradas.
 */
export const LUMA_PRODUCTION_PROJECT_IDS: readonly string[] = ['9a523455-f4b8-4cd2-9a2f-552c490527ba']
const PRODUCTION_NAME = /^(prod|production|producao|produção|main|live)$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type LumaTestMode = {
  enabled: boolean
  /** Por que está ligado/desligado (para log e status; sem segredos). */
  reason: string
  environment: string | null
  /** Cota diária por testador. */
  testerDailyQuota: number
  testerUserIds: ReadonlySet<string>
  testerOrgIds: ReadonlySet<string>
  /** Laboratório: retenção dos registros de teste (dias) e teto por empresa. */
  labRetentionDays: number
  labMaxRecordsPerOrganization: number
}

const ids = (raw: string | undefined) =>
  new Set((raw ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => UUID.test(s)))

function bounded(raw: string | undefined, fallback: number, min: number, max: number) {
  const n = Number(raw)
  return Number.isSafeInteger(n) && n >= min ? Math.min(n, max) : fallback
}

export function readLumaTestMode(env: NodeJS.ProcessEnv = process.env): LumaTestMode {
  const environment = (env.RAILWAY_ENVIRONMENT_NAME ?? '').trim() || null
  const nodeEnv = (env.NODE_ENV ?? '').trim()
  const base = {
    environment,
    testerDailyQuota: bounded(env.LUMA_TESTER_DAILY_QUOTA, 5_000, 1, 20_000),
    testerUserIds: ids(env.LUMA_TESTER_USER_IDS),
    testerOrgIds: ids(env.LUMA_TESTER_ORG_IDS),
    labRetentionDays: bounded(env.LUMA_LAB_RETENTION_DAYS, 30, 1, 90),
    labMaxRecordsPerOrganization: bounded(env.LUMA_LAB_MAX_RECORDS_PER_ORG, 500, 10, 5_000),
  }
  const off = (reason: string): LumaTestMode => ({ ...base, enabled: false, reason })
  if ((env.LUMA_TEST_MODE ?? '').trim().toLowerCase() !== 'true') return off('LUMA_TEST_MODE desligado')
  if (env.RAILWAY_PROJECT_ID && LUMA_PRODUCTION_PROJECT_IDS.includes(env.RAILWAY_PROJECT_ID.trim())) return off('projeto de produção: ignorado')
  if (environment && PRODUCTION_NAME.test(environment)) return off('ambiente de produção: ignorado')
  const wanted = (env.LUMA_TEST_MODE_ENVIRONMENT ?? '').trim()
  if (environment) {
    if (!wanted || wanted !== environment) return off('LUMA_TEST_MODE_ENVIRONMENT não confere com o ambiente')
    return { ...base, enabled: true, reason: `ligado no ambiente ${environment}` }
  }
  // Fora do Railway: só desenvolvimento e testes.
  if (nodeEnv === 'test' || nodeEnv === 'development') return { ...base, enabled: true, reason: `ligado em ${nodeEnv}` }
  return off('fora do Railway e fora de desenvolvimento: ignorado')
}

/** O usuário é testador autorizado (por id ou por empresa de teste)? Só com o modo ligado. */
export function isLumaTester(mode: LumaTestMode, orgId: string, userId: string): boolean {
  if (!mode.enabled) return false
  return mode.testerUserIds.has(userId.toLowerCase()) || mode.testerOrgIds.has(orgId.toLowerCase())
}
