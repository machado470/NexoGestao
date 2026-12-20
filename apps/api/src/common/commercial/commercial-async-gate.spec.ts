/**
 * Lote K (I-2) — porta comercial dos fluxos assíncronos: decisão por estágio, falha segura, registro
 * compartilhado com a guarda HTTP, e os três pontos ligados exatamente onde o inventário do Lote I indica.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getCommercialCatalog, type TraditionalPlanCode } from './commercial-catalog'
import { COMMERCIAL_ASYNC_CHECKPOINTS, COMMERCIAL_ASYNC_FLOWS, type CommercialAsyncAction } from './commercial-async-actions'
import { CommercialAsyncGate, admitOrProceed } from './commercial-async-gate'
import { COMMERCIAL_ENFORCEMENT_STAGE, LEGACY_FULL_ACCESS, MODULAR_ENFORCED, resolveEntitlements, type CommercialEnforcementStage } from './commercial-entitlements'
import { CommercialShadowRecorder } from './commercial-shadow-recorder'

const SRC = join(__dirname, '..', '..')
const ACTIONS = Object.keys(COMMERCIAL_ASYNC_CHECKPOINTS) as CommercialAsyncAction[]

function entitlements(plan: TraditionalPlanCode, policy: string) {
  return resolveEntitlements({
    catalog: getCommercialCatalog(), planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides: [],
    policy: { key: policy, migrationKey: 'LOTE-K/spec', source: 'snapshot' },
  })
}

function setup(stage: CommercialEnforcementStage, resolve: () => Promise<unknown>) {
  const service = { resolve: jest.fn(resolve) }
  const recorder = new CommercialShadowRecorder()
  const logger = (recorder as unknown as { logger: { warn: () => void; error: () => void } }).logger
  jest.spyOn(logger, 'warn').mockImplementation(() => undefined)
  jest.spyOn(logger, 'error').mockImplementation(() => undefined)
  return { service, recorder, gate: new CommercialAsyncGate(service as never, recorder, stage) }
}

describe('Lote K (I-2): porta comercial dos fluxos assíncronos', () => {
  it('estágio versionado é off', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
  })

  it('off: segue em todos os pontos, para qualquer organização, sem consultar nem registrar', async () => {
    const { service, recorder, gate } = setup('off', async () => entitlements('FREE', MODULAR_ENFORCED))
    for (const action of ACTIONS) {
      for (const orgId of ['org-a', 'org-b']) {
        const admission = await gate.admit(action, orgId)
        expect(admission).toMatchObject({ proceed: true, decision: { outcome: 'allow', reason: 'stage_off', mode: 'off', missing: [] } })
        expect(admission.decision.required).toEqual([...COMMERCIAL_ASYNC_CHECKPOINTS[action].requires])
      }
    }
    expect(service.resolve).not.toHaveBeenCalled()
    expect(recorder.snapshot()).toMatchObject({ evaluated: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0 })
  })

  it('shadow: consulta, registra a recusa projetada e segue', async () => {
    const { service, recorder, gate } = setup('shadow', async () => entitlements('FREE', MODULAR_ENFORCED))
    for (const action of ACTIONS) expect((await gate.admit(action, 'org-a')).proceed).toBe(true)
    expect(service.resolve).toHaveBeenCalledTimes(ACTIONS.length)
    const snapshot = recorder.snapshot()
    expect(snapshot).toMatchObject({ evaluated: 3, wouldDeny: 3, denied: 0 })
    expect(Object.keys(snapshot.byKey).every((key) => key.includes('ASYNC async:') && key.endsWith('|SYSTEM'))).toBe(true)
  })

  it('enforce: só a organização modular sem o módulo é recusada; legado e política desconhecida seguem', async () => {
    const modular = setup('enforce', async () => entitlements('FREE', MODULAR_ENFORCED))
    for (const action of ACTIONS) {
      const admission = await modular.gate.admit(action, 'org-a')
      expect(admission).toMatchObject({ proceed: false, decision: { outcome: 'deny', missing: [...COMMERCIAL_ASYNC_CHECKPOINTS[action].requires] } })
    }
    for (const policy of [LEGACY_FULL_ACCESS, 'POLITICA_DESCONHECIDA']) {
      const other = setup('enforce', async () => entitlements('FREE', policy))
      for (const action of ACTIONS) expect((await other.gate.admit(action, 'org-b')).proceed).toBe(true)
    }
    // BUSINESS modular tem os três módulos.
    const business = setup('enforce', async () => entitlements('BUSINESS', MODULAR_ENFORCED))
    for (const action of ACTIONS) expect((await business.gate.admit(action, 'org-c')).proceed).toBe(true)
  })

  it('isolamento: a decisão de uma organização não vale para outra', async () => {
    const byOrg: Record<string, string> = { modular: MODULAR_ENFORCED, legacy: LEGACY_FULL_ACCESS }
    const service = { resolve: jest.fn(async (orgId: string) => entitlements('FREE', byOrg[orgId])) }
    const gate = new CommercialAsyncGate(service as never, new CommercialShadowRecorder(), 'enforce')
    const results = await Promise.all(['modular', 'legacy', 'modular', 'legacy'].map((orgId) => gate.admit('whatsapp.outbound', orgId)))
    expect(results.map((r) => r.proceed)).toEqual([false, true, false, true])
    expect(service.resolve.mock.calls.map(([orgId]) => orgId)).toEqual(['modular', 'legacy', 'modular', 'legacy'])
  })

  it('falha segura: erro ao resolver direitos nunca bloqueia e é contado', async () => {
    const { recorder, gate } = setup('enforce', async () => { throw new Error('db down') })
    const admission = await gate.admit('governanca.enforcement_run', 'org-a')
    expect(admission).toMatchObject({ proceed: true, decision: { reason: 'resolution_unavailable' } })
    expect(recorder.snapshot().resolutionFailures).toBe(1)
  })

  it('sem a porta (serviço criado com new em testes), o fluxo segue como antes da I-2', async () => {
    for (const action of ACTIONS) expect(await admitOrProceed(undefined, action, 'org-a')).toMatchObject({ proceed: true, decision: { mode: 'off' } })
  })
})

describe('Lote K (I-2): os três pontos estão ligados onde o inventário indica', () => {
  const read = (file: string) => readFileSync(join(SRC, file), 'utf8')
  const where: Record<CommercialAsyncAction, { file: string; method: RegExp }> = {
    'whatsapp.outbound': { file: 'whatsapp/whatsapp.service.ts', method: /async enqueueMessage\(/ },
    'financeiro.report_schedule': { file: 'finance/financial-report-schedule.ts', method: /async enqueueDue\(/ },
    'governanca.enforcement_run': { file: 'governance/enforcement.job.ts', method: /async run\(\)/ },
  }

  it('cada ponto do inventário chama a porta com a própria ação, dentro do método indicado', () => {
    for (const action of ACTIONS) {
      const { file, method } = where[action]
      const text = read(file)
      const start = text.search(method)
      expect(start).toBeGreaterThanOrEqual(0)
      const call = text.indexOf(`admitOrProceed(this.commercialGate, '${action}'`, start)
      expect(call).toBeGreaterThan(start)
      // O método indicado no inventário é o mesmo que o código usa.
      expect(COMMERCIAL_ASYNC_CHECKPOINTS[action].at.split('.')[1]).toBe(method.source.match(/async (\w+)/)![1])
      // E o fluxo correspondente do inventário aponta para o mesmo ponto.
      if (action !== 'whatsapp.outbound') expect(COMMERCIAL_ASYNC_FLOWS.find((f) => f.checkpoint === action)?.treatment).toBe('checkpoint')
    }
  })

  it('só esses três arquivos usam a porta (nenhum ponto extra ou fora do inventário)', () => {
    const { readdirSync, statSync } = require('node:fs') as typeof import('node:fs')
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) return files(path)
        return /\.ts$/.test(name) && !/\.(spec|test|d)\.ts$/.test(name) ? [path] : []
      })
    const users = files(SRC)
      .filter((file) => /admitOrProceed\(|\.admit\(/.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(SRC.length + 1))
      .filter((file) => file !== 'common/commercial/commercial-async-gate.ts')
      .sort()
    expect(users).toEqual(Object.values(where).map((w) => w.file).sort())
  })

  it('WhatsApp: a porta fica depois da idempotência e antes da reserva e da gravação', () => {
    const text = read('whatsapp/whatsapp.service.ts')
    const start = text.indexOf('async enqueueMessage(')
    const idempotency = text.indexOf('if (input.messageKey)', start)
    const gate = text.indexOf("admitOrProceed(this.commercialGate, 'whatsapp.outbound'", start)
    const reserve = text.indexOf('reserveWhatsAppAdmission(orgId)', start)
    const persist = text.indexOf('this.prisma.$transaction', start)
    const conversation = text.indexOf('this.resolveOrCreateConversation(', start)
    expect(conversation).toBeGreaterThan(gate) // nem a conversa de um telefone novo é criada antes da porta
    expect(idempotency).toBeGreaterThan(start)
    expect(gate).toBeGreaterThan(idempotency)
    expect(reserve).toBeGreaterThan(gate)
    expect(persist).toBeGreaterThan(gate)
    // Pulo sem lançar (OS, agenda, cobrança e filas seguem); o envio pedido por uma pessoa recebe o 403.
    const skip = text.slice(gate, conversation)
    expect(skip).toMatch(/return \{ created: false as const, message: null, commercialSkipped: admission\.decision \}/)
    expect(skip).not.toMatch(/throw /)
    const manual = text.slice(text.indexOf('async sendManualMessage('), text.indexOf('async enqueueMessage('))
    expect(manual).toMatch(/commercialSkipped\) throw commercialDenialFromDecision\(queued\.commercialSkipped\)/)
  })

  it('lembrete de cobrança: pulo comercial vira `skipped`, nunca a falha transitória que a fila repetiria', () => {
    const text = read('finance/finance.service.ts')
    const start = text.indexOf('async sendPaymentReminderWhatsApp(')
    const skipped = text.indexOf("reason: 'commercial_module'", start)
    const transient = text.indexOf('ServiceUnavailableException', start)
    expect(skipped).toBeGreaterThan(start)
    expect(transient).toBeGreaterThan(skipped)
  })

  it('agenda financeira: só agendas vencidas passam pela porta; recusa não altera a agenda', () => {
    const text = read('finance/financial-report-schedule.ts')
    const start = text.indexOf('async enqueueDue(')
    const notDue = text.indexOf('result.notDue++', start)
    const gate = text.indexOf("admitOrProceed(this.commercialGate, 'financeiro.report_schedule'", start)
    const enqueue = text.indexOf('operationalOutboxEvent.createMany', start)
    expect(gate).toBeGreaterThan(notDue)
    expect(enqueue).toBeGreaterThan(gate)
    const body = text.slice(start, text.indexOf('// ---------- delivery', start))
    expect(body).not.toMatch(/financialReportSchedule\.update/)
  })

  it('motor de governança: a porta vem antes de abrir a execução da organização', () => {
    const text = read('governance/enforcement.job.ts')
    const gate = text.indexOf("admitOrProceed(this.commercialGate, 'governanca.enforcement_run'")
    const debounce = text.indexOf('if (recent)')
    const start = text.indexOf('this.runService.startRun(org.id)')
    expect(gate).toBeGreaterThan(debounce)
    expect(start).toBeGreaterThan(gate)
  })
})
