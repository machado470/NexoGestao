import { execFileSync } from 'child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote O — regressão da proteção contra a sombra em produção sobre o **módulo compilado**: simula o commit
 * da I-4 (`COMMERCIAL_ENFORCEMENT_STAGE_CODE = 'shadow'`) numa cópia do `dist` e carrega o módulo em
 * processos separados, com o ambiente que a Railway forneceria. Na produção o estágio efetivo é `off`, a
 * decisão da guarda não lê direitos e a linha de boot é um erro; na homologação vale `shadow`.
 */
const API = join(__dirname, '..', '..')
const DIST = join(API, 'dist', 'common', 'commercial')
const ORIGINAL = join(DIST, 'commercial-entitlements.js')
const SIMULATED = join(DIST, 'commercial-entitlements.i4-simulado.js')
const PRODUCTION = { RAILWAY_ENVIRONMENT_NAME: 'production', RAILWAY_ENVIRONMENT_ID: '10455d4b-ca08-42dc-b3d6-34c519e1ea30' }
const HOMOLOGACAO = { RAILWAY_ENVIRONMENT_NAME: 'homologacao', RAILWAY_ENVIRONMENT_ID: '0fc45621-e49d-412b-a292-100c4f5f4985' }

describeRealIntegration('Estágio shadow nunca vale em produção (Lote O) / módulo compilado', () => {
  jest.setTimeout(180000)
  beforeAll(() => {
    if (!existsSync(ORIGINAL)) execFileSync('pnpm', ['exec', 'nest', 'build'], { cwd: API, stdio: 'inherit' })
    const source = readFileSync(ORIGINAL, 'utf8')
    const marker = "exports.COMMERCIAL_ENFORCEMENT_STAGE_CODE = 'off';"
    if (!source.includes(marker)) throw new Error('constante do estágio não encontrada no dist')
    writeFileSync(SIMULATED, source.replace(marker, "exports.COMMERCIAL_ENFORCEMENT_STAGE_CODE = 'shadow';"))
  })
  afterAll(() => rmSync(SIMULATED, { force: true }))

  const load = (env: Record<string, string>) => {
    const script = `
      const m = require(${JSON.stringify(SIMULATED)});
      const route = { method: 'GET', path: '/finance/charges/stats', authenticated: true };
      let reads = 0;
      const decision = require(${JSON.stringify(join(DIST, 'commercial-access-decision.js'))}).commercialAccessDecision(route, () => { reads += 1; return null }, m.COMMERCIAL_ENFORCEMENT_STAGE);
      console.log(JSON.stringify({ code: m.COMMERCIAL_ENFORCEMENT_STAGE_CODE, stage: m.COMMERCIAL_ENFORCEMENT_STAGE, blocked: m.COMMERCIAL_STAGE_RESOLUTION.blocked, mode: decision.mode, reads }));
    `
    const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('RAILWAY_'))) as Record<string, string>
    return JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: API, env: { ...clean, ...env }, encoding: 'utf8' }))
  }

  it('produção: pedido shadow, efetivo off, guarda sem consulta', () => {
    expect(load(PRODUCTION)).toEqual({ code: 'shadow', stage: 'off', blocked: 'environment_not_allowed', mode: 'off', reads: 0 })
  })

  it('sem ambiente da Railway (local, CI): off', () => {
    expect(load({})).toMatchObject({ code: 'shadow', stage: 'off', blocked: 'environment_unknown', reads: 0 })
  })

  it('homologação (nome e id): shadow vale e a guarda passa a ler direitos', () => {
    expect(load(HOMOLOGACAO)).toMatchObject({ code: 'shadow', stage: 'shadow', blocked: null, reads: 1 })
  })
})
