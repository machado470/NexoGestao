import { execFileSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote P — exportação diária automatizada (com uma CLI da Railway falsa, sem rede) e conferência do O1
 * agregado sem `jq`, como o proprietário os roda.
 */
const ROOT = join(__dirname, '..', '..', '..', '..')
const SCRIPTS = join(ROOT, 'scripts', 'commercial')
const DIST = join(ROOT, 'apps', 'api', 'dist', 'common', 'commercial', 'commercial-log-export.js')
const ORG = '3f0c1a2b-1111-4222-8333-444455556666'

describeRealIntegration('Scripts do Lote P (exportação diária e conferência do O1)', () => {
  jest.setTimeout(120000)
  let dir: string
  const run = (script: string, args: string[], env: Record<string, string> = {}) => {
    try {
      const out = execFileSync(process.execPath, [join(SCRIPTS, script), ...args], { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      return { code: 0, out, err: '' }
    } catch (error) {
      const e = error as { status?: number; stdout?: string; stderr?: string }
      return { code: e.status ?? -1, out: e.stdout ?? '', err: e.stderr ?? '' }
    }
  }
  /** CLI falsa: grava os argumentos recebidos e imprime as linhas do arquivo `lines` (ou nada). */
  const fakeCli = (name: string, lines: string[], exitCode = 0) => {
    const bin = join(dir, name)
    writeFileSync(join(dir, `${name}.out`), lines.join('\n'))
    writeFileSync(bin, `#!/bin/sh\necho "$@" > "${bin}.args"\ncat "${bin}.out"\nexit ${exitCode}\n`)
    chmodSync(bin, 0o755)
    return bin
  }
  const http = (at: string) => JSON.stringify({
    timestamp: at,
    attributes: [
      { key: 'event', value: '"http_request"' }, { key: 'orgId', value: JSON.stringify(ORG) }, { key: 'userId', value: '"u-1"' }, { key: 'ip', value: '"203.0.113.9"' },
      { key: 'route', value: JSON.stringify(`GET /v1/service-orders/${ORG}`) }, { key: 'status', value: '200' }, { key: 'latencyMs', value: '15' },
    ],
  })
  const shadow = JSON.stringify({ event: 'commercial.shadow.summary', instance: 'a1b2c3d4', stage: 'shadow', orgId: ORG, reason: 'hourly', seq: 1, protectedDecisions: 3 })

  beforeAll(() => {
    if (!existsSync(DIST)) execFileSync('pnpm', ['exec', 'nest', 'build'], { cwd: join(ROOT, 'apps', 'api'), stdio: 'inherit' })
    dir = mkdtempSync(join(tmpdir(), 'nexo-lote-p-'))
    writeFileSync(join(dir, 'salt'), 'sal-local-do-proprietario')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('exporta o dia pedido, limpo, sem identificadores; chama a CLI só com leitura de logs da homologação', () => {
    const bin = fakeCli('railway-ok', [http('2026-12-09T10:00:00Z'), `[Nest] 1 - LOG [CommercialShadow] ${shadow}`, 'Starting Container'])
    const out = join(dir, 'out')
    const result = run('i4-daily-export.mjs', ['--date', '2026-12-09', '--out-dir', out, '--salt-file', join(dir, 'salt')], { NEXO_RAILWAY_BIN: bin })
    expect(result.code).toBe(0)
    expect(readFileSync(`${bin}.args`, 'utf8').trim()).toBe('logs -p 598bd00d-391e-43db-9b63-87fdf4ba057d -e homologacao -s api --since 2026-12-09T00:00:00Z --until 2026-12-10T00:00:00Z --json')
    const text = readFileSync(join(out, 'i4-2026-12-09.jsonl'), 'utf8')
    const lines = text.trim().split('\n').map((line) => JSON.parse(line))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toEqual({ event: 'http_request', timestamp: '2026-12-09T10:00:00.000Z', route: 'GET /service-orders/:id', status: 200, latencyMs: 15, authenticated: true })
    expect(lines[1]).toMatchObject({ event: 'commercial.shadow.summary', reason: 'hourly', orgId: expect.stringMatching(/^org_[0-9a-f]{12}$/) })
    expect(text).not.toMatch(/3f0c1a2b|203\.0\.113|u-1/)
    expect(readFileSync(join(out, 'i4-export.log'), 'utf8')).toMatch(/dia=2026-12-09 lidas=3 mantidas=2/)
  })

  it('não sobrescreve um dia com mais linhas; aponta lacunas (código 6); sem logs (4); formato desconhecido (5)', () => {
    const out = join(dir, 'out2')
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'i4-2026-12-08.jsonl'), 'a\nb\nc\n')
    const one = fakeCli('railway-one', [http('2026-12-08T10:00:00Z')])
    const kept = run('i4-daily-export.mjs', ['--date', '2026-12-08', '--out-dir', out, '--salt-file', join(dir, 'salt'), '--from', '2026-12-06'], { NEXO_RAILWAY_BIN: one })
    expect(readFileSync(join(out, 'i4-2026-12-08.jsonl'), 'utf8')).toBe('a\nb\nc\n')
    expect(kept.err).toMatch(/mantido o arquivo anterior/)
    expect(kept.code).toBe(6)
    expect(kept.err).toMatch(/dias faltantes desde 2026-12-06: 2026-12-06, 2026-12-07/)
    expect(run('i4-daily-export.mjs', ['--date', '2026-12-08', '--out-dir', out, '--salt-file', join(dir, 'salt')], { NEXO_RAILWAY_BIN: fakeCli('railway-empty', []) }).code).toBe(4)
    expect(run('i4-daily-export.mjs', ['--date', '2026-12-08', '--out-dir', out, '--salt-file', join(dir, 'salt')], { NEXO_RAILWAY_BIN: fakeCli('railway-odd', ['{"x":1}']) }).code).toBe(5)
    expect(run('i4-daily-export.mjs', ['--date', '2026-12-08', '--out-dir', out, '--salt-file', join(dir, 'salt')], { NEXO_RAILWAY_BIN: fakeCli('railway-fail', [], 1) }).code).toBe(4)
  })

  it('exportação parcial (--until-now) grava i4-<dia>-parcial; dia não terminado sem --until-now é recusado; sal ausente é recusado', () => {
    const today = new Date().toISOString().slice(0, 10)
    const bin = fakeCli('railway-partial', [http(`${today}T00:10:00Z`)])
    const out = join(dir, 'out3')
    expect(run('i4-daily-export.mjs', ['--date', today, '--until-now', '--out-dir', out, '--salt-file', join(dir, 'salt')], { NEXO_RAILWAY_BIN: bin }).code).toBe(0)
    expect(existsSync(join(out, `i4-${today}-parcial.jsonl`))).toBe(true)
    expect(readFileSync(`${bin}.args`, 'utf8')).toMatch(new RegExp(`--since ${today}T00:00:00Z --until ${today}T\\d{2}:\\d{2}:\\d{2}Z --json`))
    expect(run('i4-daily-export.mjs', ['--date', today, '--out-dir', out, '--salt-file', join(dir, 'salt')], { NEXO_RAILWAY_BIN: bin }).code).toBe(2)
    expect(run('i4-daily-export.mjs', ['--date', '2026-12-08', '--out-dir', out, '--salt-file', join(dir, 'nao-existe')], { NEXO_RAILWAY_BIN: bin }).code).toBe(2)
  })

  const o1 = (extra: Record<string, unknown> = {}) => ({
    readOnly: true, commercialStage: 'off', enforcement: { active: false }, aggregatesOnly: true,
    catalog: { version: '2026-12-07.modular-v2', status: 'proposal', source: 'database' }, tenantCount: 1, tenantsWithProjectedLosses: 1,
    lossesByModule: { governanca_avancada: 1 }, byPlan: { PRO: { tenants: 1 } },
    usage: { windowDays: 90, notMeasured: [{ module: 'ecommerce', reason: 'x' }], partiallyMeasured: [{ module: 'governanca_avancada', reason: 'y' }], tenantsUsingByModule: { gestao_servicos: 1 }, tenantsLosingUsedModules: 0, tenantsLosingDormantModules: 0, tenantsLosingUnmeasuredModules: 1, lossesUnmeasuredByModule: { governanca_avancada: 1 } },
    featureAccess: { tenantsWithDeniedFeatures: 0 }, validation: { valid: true, errors: [], warnings: [] }, demo: { scope: 'DEMO_BOOTSTRAP', organizations: 0, reusable: 0 },
    ...extra,
  })

  it('conferência do O1 sem jq: aprova o agregado (com BOM do PowerShell), recusa lista de organizações e nunca imprime ids', () => {
    const ok = join(dir, 'o1-ok.json')
    writeFileSync(ok, `﻿${JSON.stringify(o1(), null, 2)}`)
    const pass = run('o1-conferencia.mjs', [ok])
    expect(pass.code).toBe(0)
    expect(JSON.parse(pass.out)).toMatchObject({ commercialStage: 'off', usage: { partiallyMeasured: ['governanca_avancada'], tenantsLosingUnmeasuredModules: 1 }, conferencia: { ok: true } })

    const withTenants = join(dir, 'o1-tenants.json')
    writeFileSync(withTenants, JSON.stringify(o1({ aggregatesOnly: undefined, tenants: [{ orgId: ORG }] })))
    const refused = run('o1-conferencia.mjs', [withTenants])
    expect(refused.code).toBe(3)
    expect(refused.out).not.toContain(ORG)

    const leaky = join(dir, 'o1-leak.json')
    writeFileSync(leaky, JSON.stringify(o1({ lossesByModule: { [ORG]: 1 } })))
    const leak = run('o1-conferencia.mjs', [leaky])
    expect(leak.code).toBe(3)
    expect(leak.out).toBe('')

    const shadowStage = join(dir, 'o1-stage.json')
    writeFileSync(shadowStage, JSON.stringify(o1({ commercialStage: 'shadow' })))
    expect(run('o1-conferencia.mjs', [shadowStage]).code).toBe(3)
    expect(run('o1-conferencia.mjs', [join(dir, 'nao-existe.json')]).code).toBe(2)
  })
})
