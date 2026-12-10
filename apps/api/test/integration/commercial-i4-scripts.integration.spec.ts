import { execFileSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describeRealIntegration } from './infra-guards'

/**
 * Lote O — os três scripts do aceite da I-4, como o proprietário os roda, sobre uma exportação sintética
 * no formato da Railway: exportação segura → linha de base → relatório `--criteria i4`. Sem banco nem rede.
 */
const ROOT = join(__dirname, '..', '..', '..', '..')
const SCRIPTS = join(ROOT, 'scripts', 'commercial')
const DIST = join(ROOT, 'apps', 'api', 'dist', 'common', 'commercial', 'commercial-i4-readiness.js')
const DAY = 86_400_000
const START = Date.parse('2026-12-01T00:00:00.000Z')
const ORG = '3f0c1a2b-1111-4222-8333-444455556666'

const http = (path: string, latency: number, at: number) => JSON.stringify({
  timestamp: new Date(at).toISOString(),
  attributes: [
    { key: 'event', value: '"http_request"' }, { key: 'orgId', value: JSON.stringify(ORG) }, { key: 'userId', value: '"u-1"' },
    { key: 'ip', value: '"203.0.113.9"' }, { key: 'route', value: JSON.stringify(`GET /v1${path}`) }, { key: 'status', value: '200' }, { key: 'latencyMs', value: String(latency) },
  ],
})
const ROUTES: Record<string, string> = { gestao_servicos: `/service-orders/${ORG}`, financeiro: '/finance/charges/stats', comercial_crm: '/service-quotes', estoque_produtos: '/commerce/products' }

function summary(perModule: number, days: number) {
  const byModule = Object.fromEntries(Object.keys(ROUTES).map((m) => [m, { protected: perModule, allowed: 0, wouldDeny: 0, denied: 0 }]))
  return `[Nest] 1  - LOG [CommercialShadow] ${JSON.stringify({
    event: 'commercial.shadow.summary', instance: 'a1b2c3d4', stage: 'shadow', build: 'abc1234', startedAt: new Date(START).toISOString(), at: new Date(START + days * DAY).toISOString(),
    seq: 9, reason: 'periodic', evaluated: 0, allowed: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0, organizationsWouldDeny: 0,
    protectedDecisions: perModule * 4, byModule, keys: 0, overflow: false, wouldDenyRate: 0, accepted: false, failures: ['amostra_insuficiente'],
  })}`
}

describeRealIntegration('Scripts do aceite da I-4 (Lote O)', () => {
  jest.setTimeout(120000)
  let dir: string
  const run = (script: string, args: string[], env: Record<string, string> = {}) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, [join(SCRIPTS, script), ...args], { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
    } catch (error) {
      const e = error as { status?: number; stdout?: string }
      return { code: e.status ?? -1, out: e.stdout ?? '' }
    }
  }

  beforeAll(() => {
    if (!existsSync(DIST)) execFileSync('pnpm', ['exec', 'nest', 'build'], { cwd: join(ROOT, 'apps', 'api'), stdio: 'inherit' })
    dir = mkdtempSync(join(tmpdir(), 'nexo-i4-'))
    const base: string[] = []
    for (let i = 0; i < 400; i += 1) base.push(http('/service-orders', 20, START - 9 * DAY + i * 60_000))
    writeFileSync(join(dir, 'base-raw.jsonl'), base.join('\n'))
    const window: string[] = [summary(100, 8), 'Starting Container', '[Nest] 1 - LOG [ExecutionRunner] {"event":"execution_runner_cycle","orgId":"x"}']
    for (let day = 0; day < 8; day += 1) for (const path of Object.values(ROUTES)) for (let n = 0; n < 12; n += 1) window.push(http(path, 22, START + day * DAY + n * 1000))
    writeFileSync(join(dir, 'window-raw.jsonl'), window.join('\n'))
    writeFileSync(join(dir, 'salt'), 'sal-local-do-proprietario')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('exportação segura: sem sal recusa (2); com sal mantém só o necessário, sem identificadores', () => {
    expect(run('export-logs-sanitize.mjs', [join(dir, 'window-raw.jsonl')], { NEXO_EXPORT_SALT: '' }).code).toBe(2)
    for (const name of ['base', 'window']) {
      const result = run('export-logs-sanitize.mjs', [join(dir, `${name}-raw.jsonl`), '--salt-file', join(dir, 'salt')])
      expect(result.code).toBe(0)
      writeFileSync(join(dir, `${name}.jsonl`), result.out)
    }
    const safe = readFileSync(join(dir, 'window.jsonl'), 'utf8')
    expect(safe).not.toMatch(/3f0c1a2b|u-1|203\.0\.113|execution_runner|sal-local/)
    expect(safe.trim().split('\n')).toHaveLength(1 + 8 * 4 * 12)
  })

  it('linha de base e aceite i4: janela completa aceita (0); sem linha de base recusa argumento (2)', () => {
    const baseline = run('traffic-baseline.mjs', [join(dir, 'base.jsonl')])
    expect(baseline.code).toBe(0)
    expect(JSON.parse(baseline.out)).toMatchObject({ kind: 'nexo.traffic-baseline', guarded: { count: 400, p95: 20 } })
    writeFileSync(join(dir, 'baseline.json'), baseline.out)

    const report = run('shadow-acceptance-report.mjs', [join(dir, 'window.jsonl'), '--criteria', 'i4', '--baseline', join(dir, 'baseline.json'), '--build', 'abc1234'])
    const parsed = JSON.parse(report.out)
    expect(parsed.i4.failures).toEqual([])
    expect(report.code).toBe(0)
    expect(parsed.traffic.guarded.count).toBe(8 * 4 * 12)
    expect(run('shadow-acceptance-report.mjs', [join(dir, 'window.jsonl'), '--criteria', 'i4']).code).toBe(2)
  })

  it('aceite i4 reprova (3) com a linha de base da homologação de hoje como janela: pouco tráfego', () => {
    const report = run('shadow-acceptance-report.mjs', [join(dir, 'base.jsonl'), '--criteria', 'i4', '--baseline', join(dir, 'baseline.json')])
    expect(report.code).toBe(3)
    expect(JSON.parse(report.out).i4.failures).toEqual(expect.arrayContaining(['etapa_1', 'decisoes_protegidas']))
  })
})
