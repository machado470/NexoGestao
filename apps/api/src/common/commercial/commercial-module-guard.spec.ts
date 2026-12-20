/**
 * Lote H — MOD-03b: decisão de acesso por rota, contrato de recusa, interceptor (guarda) e registrador
 * do modo sombra. Lote J (I-1): a guarda passou a ser registrada no `AppModule`, com o estágio `off`.
 */
import 'reflect-metadata'
import { Controller, Get, HttpException, Post, UseGuards } from '@nestjs/common'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { lastValueFrom, of } from 'rxjs'
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard'
import { Public } from '../../auth/decorators/public.decorator'
import { routeMetadataInventory } from '../../auth/permissions-inventory'
import { ApiExceptionFilter } from '../http/api-exception.filter'
import { getCommercialCatalog, type CommercialModuleId, type TraditionalPlanCode } from './commercial-catalog'
import {
  COMMERCIAL_MODULE_DENIAL_CODE,
  COMMERCIAL_UPGRADE_PATH,
  CommercialModuleNotIncludedException,
  commercialAccessDecision,
  commercialAccessNeedsEntitlements,
  commercialDenialFromDecision,
  sanitizeCommercialDenialDetails,
} from './commercial-access-decision'
import {
  COMMERCIAL_ENFORCEMENT_STAGE,
  COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS,
  LEGACY_FULL_ACCESS,
  MODULAR_ENFORCED,
  ResolvedEntitlements,
  commercialGuardApplies,
  resolveEntitlements,
  type CommercialEnforcementStage,
} from './commercial-entitlements'
import { COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER, CommercialModuleInterceptor } from './commercial-module.interceptor'
import { APP_INTERCEPTOR } from '@nestjs/core'
import { AppModule } from '../../app.module'
import { OrgContextInterceptor } from '../../auth/org-context.interceptor'
import { TENANT_ACCESS_INTERCEPTOR_PROVIDER } from '../guards/tenant-access.guard'
import { CommercialShadowRecorder, SHADOW_ACCEPTANCE, SHADOW_KEY_LIMIT, SHADOW_OVERFLOW_KEY, SHADOW_SUMMARY_EVENT, SHADOW_RESOLUTION_FAILED_EVENT, SHADOW_SUMMARY_EVERY, evaluateShadowAcceptance } from './commercial-shadow-recorder'

const SRC = join(__dirname, '..', '..')

function entitlements(plan: TraditionalPlanCode, policy: string, overrides: Array<{ featureKey: string; enabled: boolean }> = []): ResolvedEntitlements {
  return resolveEntitlements({
    catalog: getCommercialCatalog(), planCode: plan, planDisplayName: plan, subscription: null, capabilities: {}, limits: {}, overrides,
    policy: { key: policy, migrationKey: 'MOD-03b/teste', source: 'snapshot' },
  })
}

const FINANCE = { method: 'GET', path: '/finance/charges/stats', authenticated: true }
const REMIND = { method: 'POST', path: '/finance/charges/:chargeId/remind', authenticated: true }
const STAGES: CommercialEnforcementStage[] = ['off', 'shadow', 'enforce']

describe('MOD-03b: decisão de acesso comercial (pura)', () => {
  it('estágio global continua off: nenhuma decisão consulta direitos', () => {
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
    const resolve = jest.fn(() => entitlements('FREE', MODULAR_ENFORCED))
    const decision = commercialAccessDecision(FINANCE, resolve)
    expect(decision).toMatchObject({ outcome: 'allow', allowed: true, reason: 'stage_off', area: 'financeiro' })
    expect(resolve).not.toHaveBeenCalled()
    expect(commercialAccessNeedsEntitlements(FINANCE)).toBe(false)
  })

  it('rota sem sessão, do Core ou não classificada nunca recebe guarda, em nenhum estágio', () => {
    const resolve = jest.fn(() => entitlements('FREE', MODULAR_ENFORCED))
    for (const stage of STAGES) {
      expect(commercialAccessDecision({ ...FINANCE, authenticated: false }, resolve, stage)).toMatchObject({ outcome: 'allow', reason: 'unauthenticated', mode: 'not_applicable' })
      expect(commercialAccessDecision({ method: 'GET', path: '/customers', authenticated: true }, resolve, stage)).toMatchObject({ outcome: 'allow', reason: 'core' })
      expect(commercialAccessDecision({ method: 'GET', path: '/nao-existe', authenticated: true }, resolve, stage)).toMatchObject({ outcome: 'allow', reason: 'unclassified' })
    }
    expect(resolve).not.toHaveBeenCalled()
  })

  it('cliente legado é permitido em shadow e enforce, mesmo no plano FREE', () => {
    for (const stage of ['shadow', 'enforce'] as const) {
      expect(commercialAccessDecision(FINANCE, () => entitlements('FREE', LEGACY_FULL_ACCESS), stage)).toMatchObject({ outcome: 'allow', allowed: true, reason: 'legacy_protected', mode: 'off' })
    }
  })

  it('política desconhecida ou direitos indisponíveis nunca recusam', () => {
    expect(commercialAccessDecision(FINANCE, () => entitlements('FREE', 'QA_DESCONHECIDA'), 'enforce')).toMatchObject({ outcome: 'allow', reason: 'unknown_policy' })
    expect(commercialAccessDecision(FINANCE, () => null, 'enforce')).toMatchObject({ outcome: 'allow', reason: 'resolution_unavailable' })
  })

  it('modular sem o módulo: shadow registra sem bloquear; enforce recusa', () => {
    const shadow = commercialAccessDecision(FINANCE, () => entitlements('FREE', MODULAR_ENFORCED), 'shadow')
    expect(shadow).toEqual({ outcome: 'would_deny', allowed: true, reason: 'module_not_included', area: 'financeiro', mode: 'shadow', required: ['financeiro'], missing: ['financeiro'] })
    const enforce = commercialAccessDecision(FINANCE, () => entitlements('FREE', MODULAR_ENFORCED), 'enforce')
    expect(enforce).toMatchObject({ outcome: 'deny', allowed: false, missing: ['financeiro'] })
  })

  it('modular com o módulo no plano é permitido', () => {
    expect(commercialAccessDecision(FINANCE, () => entitlements('STARTER', MODULAR_ENFORCED), 'enforce')).toMatchObject({ outcome: 'allow', reason: 'granted' })
  })

  it('exigências extras: lembrete de cobrança (Gestão de serviços, FI-1) exige também WhatsApp', () => {
    const decision = commercialAccessDecision(REMIND, () => entitlements('STARTER', MODULAR_ENFORCED), 'enforce')
    expect(decision).toMatchObject({ outcome: 'deny', area: 'gestao_servicos', required: ['gestao_servicos', 'whatsapp'], missing: ['whatsapp'] })
    expect(commercialAccessDecision(REMIND, () => entitlements('PRO', MODULAR_ENFORCED), 'enforce').outcome).toBe('allow')
  })

  it('módulo ausente da resolução nunca gera recusa', () => {
    const resolved = entitlements('FREE', MODULAR_ENFORCED)
    const withoutFinance = { ...resolved, modules: resolved.modules.filter((m) => m.id !== 'financeiro') }
    expect(commercialAccessDecision(FINANCE, () => withoutFinance, 'enforce')).toMatchObject({ outcome: 'allow', reason: 'granted' })
  })

  it('só recusa: a decisão nunca é mais permissiva que o estágio off e nunca concede o que o legado não concederia', () => {
    for (const stage of STAGES) {
      for (const plan of ['FREE', 'STARTER', 'PRO', 'BUSINESS'] as const) {
        const decision = commercialAccessDecision(FINANCE, () => entitlements(plan, MODULAR_ENFORCED), stage)
        expect(['allow', 'would_deny', 'deny']).toContain(decision.outcome)
        if (stage !== 'enforce') expect(decision.allowed).toBe(true)
      }
    }
  })
})

describe('MOD-03b: contrato da recusa comercial', () => {
  it('403 com código estável, módulo, ausentes e caminho de contratação', () => {
    const decision = commercialAccessDecision(REMIND, () => entitlements('FREE', MODULAR_ENFORCED), 'enforce')
    const denial = commercialDenialFromDecision(decision)!
    expect(denial).toBeInstanceOf(CommercialModuleNotIncludedException)
    expect(denial.getStatus()).toBe(403)
    expect(denial.getResponse()).toMatchObject({
      code: COMMERCIAL_MODULE_DENIAL_CODE,
      details: { module: 'whatsapp', missing: ['whatsapp'], upgradePath: COMMERCIAL_UPGRADE_PATH },
    })
    expect(commercialDenialFromDecision(commercialAccessDecision(REMIND, () => entitlements('FREE', MODULAR_ENFORCED), 'shadow'))).toBeNull()
  })

  function filterBody(exception: unknown) {
    const json = jest.fn()
    const res = { status: jest.fn(() => ({ json })) }
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ url: '/v1/finance/charges', requestId: 'r1' }) }) }
    new ApiExceptionFilter().catch(exception, host as never)
    return { status: (res.status.mock.calls[0] as unknown[])[0], body: json.mock.calls[0][0] }
  }

  it('o filtro global entrega `details` só para a recusa comercial, sanitizado', () => {
    const { status, body } = filterBody(new CommercialModuleNotIncludedException({ module: 'financeiro', missing: ['financeiro'], upgradePath: '/billing' }))
    expect(status).toBe(403)
    expect(body).toMatchObject({ success: false, code: COMMERCIAL_MODULE_DENIAL_CODE, details: { module: 'financeiro', missing: ['financeiro'], upgradePath: '/billing' } })

    const rbac = filterBody(new HttpException({ message: 'Sem permissão (role).', details: { module: 'financeiro', missing: ['financeiro'] } }, 403))
    expect(rbac.body.details).toBeUndefined()
    expect(rbac.body.code).toBeNull()

    const forged = filterBody(new HttpException({ code: COMMERCIAL_MODULE_DENIAL_CODE, message: 'x', details: { module: 'DROP TABLE', missing: [], upgradePath: 'https://evil' } }, 403))
    expect(forged.body.details).toBeUndefined()
    expect(sanitizeCommercialDenialDetails({ module: 'financeiro', missing: ['financeiro'], upgradePath: 'https://evil' })).toEqual({ module: 'financeiro', missing: ['financeiro'], upgradePath: '/billing' })
  })
})

describe('MOD-03b: registrador do modo sombra', () => {
  const finance = (stage: CommercialEnforcementStage, plan: TraditionalPlanCode = 'FREE') => commercialAccessDecision(FINANCE, () => entitlements(plan, MODULAR_ENFORCED), stage)

  it('conta só decisões avaliadas e agrega por resultado/módulo/rota/papel', () => {
    const recorder = new CommercialShadowRecorder()
    const warn = jest.spyOn((recorder as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined)
    recorder.record({ orgId: 'o1', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: finance('off') })
    recorder.record({ orgId: 'o1', role: 'ADMIN', method: 'GET', path: '/customers', decision: commercialAccessDecision({ method: 'GET', path: '/customers', authenticated: true }, () => null, 'shadow') })
    recorder.record({ orgId: 'o1', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: finance('shadow') })
    recorder.record({ orgId: 'o2', role: 'STAFF', method: 'GET', path: FINANCE.path, decision: finance('shadow') })
    recorder.record({ orgId: 'o3', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: finance('shadow', 'STARTER') })
    expect(recorder.snapshot()).toEqual({
      evaluated: 3, allowed: 1, wouldDeny: 2, denied: 0, resolutionFailures: 0, organizationsWouldDeny: 2, protectedDecisions: 0,
      byModule: { financeiro: { protected: 0, allowed: 1, wouldDeny: 2, denied: 0 } },
      byKey: { 'would_deny|financeiro|GET /finance/charges/stats|ADMIN': 1, 'would_deny|financeiro|GET /finance/charges/stats|STAFF': 1 },
    })
    expect(warn).toHaveBeenCalledTimes(2)
    const event = JSON.parse((warn.mock.calls[0] as unknown[])[0] as string)
    expect(event).toEqual({ event: 'commercial.shadow.would_deny', orgId: 'o1', role: 'ADMIN', route: 'GET /finance/charges/stats', area: 'financeiro', missing: ['financeiro'], mode: 'shadow', instance: expect.stringMatching(/^[0-9a-f]{8}$/) })
  })

  it('Lote M: resumo agregado no log a cada SHADOW_SUMMARY_EVERY decisões, sem dados de organização, e no encerramento', () => {
    const recorder = new CommercialShadowRecorder()
    const logger = (recorder as unknown as { logger: { warn: () => void; log: () => void } }).logger
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined)
    const log = jest.spyOn(logger, 'log').mockImplementation(() => undefined)
    // `off` (estágio): nunca contado nem resumido.
    recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: finance('off') })
    recorder.onApplicationShutdown()
    expect(log).not.toHaveBeenCalled()
    // Etapa 1 (só legado): decisões protegidas provam a guarda ativa; nenhuma recusa projetada.
    const legacy = commercialAccessDecision(FINANCE, () => entitlements('FREE', LEGACY_FULL_ACCESS), 'shadow')
    expect(legacy).toMatchObject({ mode: 'off', reason: 'legacy_protected' })
    for (let i = 0; i < SHADOW_SUMMARY_EVERY - 1; i += 1) recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: legacy })
    expect(log).not.toHaveBeenCalled()
    recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: finance('shadow') })
    expect(log).toHaveBeenCalledTimes(1)
    const summary = JSON.parse((log.mock.calls[0] as unknown[])[0] as string)
    expect(summary).toMatchObject({ event: SHADOW_SUMMARY_EVENT, evaluated: 1, wouldDeny: 1, protectedDecisions: SHADOW_SUMMARY_EVERY - 1, denied: 0, accepted: false, overflow: false })
    expect(summary.instance).toMatch(/^[0-9a-f]{8}$/)
    expect(JSON.stringify(summary)).not.toMatch(/"o"|orgId|finance\/charges|ADMIN/)
    recorder.onApplicationShutdown()
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('Lote N: resolution_unavailable conta como falha de resolução (antes era descartada) e reprova o aceite', () => {
    const recorder = new CommercialShadowRecorder()
    const logger = (recorder as unknown as { logger: { error: () => void; log: () => void } }).logger
    const error = jest.spyOn(logger, 'error').mockImplementation(() => undefined)
    jest.spyOn(logger, 'log').mockImplementation(() => undefined)
    const unavailable = commercialAccessDecision(FINANCE, () => null, 'shadow')
    expect(unavailable).toMatchObject({ outcome: 'allow', mode: 'off', reason: 'resolution_unavailable' })
    recorder.record({ orgId: 'o1', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: unavailable, stage: 'shadow' })
    expect(recorder.snapshot()).toMatchObject({ evaluated: 0, resolutionFailures: 1, protectedDecisions: 0 })
    expect(JSON.parse((error.mock.calls[0] as unknown[])[0] as string)).toEqual({
      event: SHADOW_RESOLUTION_FAILED_EVENT, orgId: 'o1', route: 'GET /finance/charges/stats', error: 'unavailable', instance: expect.any(String), stage: 'shadow',
    })
    expect(evaluateShadowAcceptance(recorder.snapshot()).failures).toContain('falhas_de_resolucao')
  })

  it('Lote N: primeiro evento crítico de cada tipo gera resumo na hora, com estágio, build, início e sequência', () => {
    const previous = process.env.RAILWAY_GIT_COMMIT_SHA
    process.env.RAILWAY_GIT_COMMIT_SHA = 'abcdef0123456789'
    try {
      const recorder = new CommercialShadowRecorder()
      const logger = (recorder as unknown as { logger: { warn: () => void; error: () => void; log: () => void } }).logger
      jest.spyOn(logger, 'warn').mockImplementation(() => undefined)
      jest.spyOn(logger, 'error').mockImplementation(() => undefined)
      const log = jest.spyOn(logger, 'log').mockImplementation(() => undefined)
      const summaries = () => log.mock.calls.map((call) => JSON.parse((call as unknown[])[0] as string))
      const legacy = commercialAccessDecision(FINANCE, () => entitlements('FREE', LEGACY_FULL_ACCESS), 'shadow')
      recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: legacy, stage: 'shadow' })
      expect(log).not.toHaveBeenCalled()
      recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: finance('shadow'), stage: 'shadow' })
      recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: finance('shadow'), stage: 'shadow' })
      recorder.recordResolutionFailure({ orgId: 'o', method: 'GET', path: FINANCE.path, error: new TypeError('x'), stage: 'shadow' })
      recorder.recordResolutionFailure({ orgId: 'o', method: 'GET', path: FINANCE.path, error: new TypeError('x'), stage: 'shadow' })
      // Um resumo para a primeira recusa projetada e outro para a primeira falha; repetições não geram resumo.
      expect(summaries()).toEqual([
        expect.objectContaining({ reason: 'critical', seq: 1, wouldDeny: 1, resolutionFailures: 0, stage: 'shadow', build: 'abcdef0' }),
        expect.objectContaining({ reason: 'critical', seq: 2, wouldDeny: 2, resolutionFailures: 1 }),
      ])
      expect(Date.parse(summaries()[0].startedAt)).toBeLessThanOrEqual(Date.parse(summaries()[0].at))
      // O periódico conta desde o último resumo (decisões e falhas), sem pular múltiplos.
      // Desde o último resumo: 1 falha repetida + 498 protegidas = 499; a falha seguinte fecha 500.
      for (let i = 0; i < SHADOW_SUMMARY_EVERY - 2; i += 1) recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: legacy, stage: 'shadow' })
      expect(log).toHaveBeenCalledTimes(2)
      recorder.recordResolutionFailure({ orgId: 'o', method: 'GET', path: FINANCE.path, error: new TypeError('x'), stage: 'shadow' })
      expect(summaries()[2]).toMatchObject({ reason: 'periodic', seq: 3, resolutionFailures: 3, protectedDecisions: SHADOW_SUMMARY_EVERY - 1 })
    } finally {
      if (previous === undefined) delete process.env.RAILWAY_GIT_COMMIT_SHA
      else process.env.RAILWAY_GIT_COMMIT_SHA = previous
    }
  })

  it('Lote N: estágios diferentes na mesma instância viram "mixed" (o agregador descarta)', () => {
    const recorder = new CommercialShadowRecorder()
    jest.spyOn((recorder as unknown as { logger: { log: () => void } }).logger, 'log').mockImplementation(() => undefined)
    const legacy = commercialAccessDecision(FINANCE, () => entitlements('FREE', LEGACY_FULL_ACCESS), 'shadow')
    recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: legacy, stage: 'shadow' })
    expect(recorder.summary().stage).toBe('shadow')
    recorder.record({ orgId: 'o', role: 'ADMIN', method: 'GET', path: FINANCE.path, decision: legacy, stage: 'enforce' })
    expect(recorder.summary().stage).toBe('mixed')
  })

  it('chaves limitadas: excedente vai para overflow e reprova o aceite', () => {
    const recorder = new CommercialShadowRecorder()
    jest.spyOn((recorder as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined)
    for (let i = 0; i <= SHADOW_KEY_LIMIT; i += 1) recorder.record({ orgId: 'o', role: `R${i}`, method: 'GET', path: FINANCE.path, decision: finance('shadow') })
    const snapshot = recorder.snapshot()
    expect(Object.keys(snapshot.byKey)).toHaveLength(SHADOW_KEY_LIMIT + 1)
    expect(snapshot.byKey[SHADOW_OVERFLOW_KEY]).toBe(1)
    expect(evaluateShadowAcceptance(snapshot).failures).toContain('chaves_excedidas')
  })

  it('critérios de aceite: amostra, taxa projetada, falhas de resolução e nenhuma recusa real', () => {
    const base = { evaluated: 2000, allowed: 1990, wouldDeny: 10, denied: 0, resolutionFailures: 0, byKey: {}, organizationsWouldDeny: 1, protectedDecisions: 0, byModule: {} }
    expect(evaluateShadowAcceptance(base)).toEqual({ accepted: true, wouldDenyRate: 0.005, failures: [] })
    expect(evaluateShadowAcceptance({ ...base, evaluated: 10 }).failures).toEqual(['amostra_insuficiente', 'taxa_de_recusa_projetada_alta'])
    expect(evaluateShadowAcceptance({ ...base, wouldDeny: 100 }).failures).toEqual(['taxa_de_recusa_projetada_alta'])
    expect(evaluateShadowAcceptance({ ...base, resolutionFailures: 1 }).failures).toEqual(['falhas_de_resolucao'])
    expect(evaluateShadowAcceptance({ ...base, denied: 1 }).failures).toEqual(['recusa_real_no_modo_sombra'])
    expect(SHADOW_ACCEPTANCE.maxDenied).toBe(0)
  })
})

@Controller('finance')
@UseGuards(JwtAuthGuard)
class FakeFinanceController {
  @Get('charges/stats') list() { return 'ok' }
  @Post('charges/:chargeId/remind') remind() { return 'ok' }
}

@Controller('customers')
@UseGuards(JwtAuthGuard)
class FakeCustomersController {
  @Get() list() { return 'ok' }
}

@Controller('finance/public')
class FakePublicController {
  @Public() @Get('link') link() { return 'ok' }
}

describe('MOD-03b: interceptor (guarda)', () => {
  function context(ctrl: { prototype: object }, handler: string, user: unknown) {
    return {
      getType: () => 'http',
      getClass: () => ctrl,
      getHandler: () => (ctrl.prototype as Record<string, unknown>)[handler],
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as never
  }
  function setup(stage: CommercialEnforcementStage, resolved: () => Promise<ResolvedEntitlements>) {
    const service = { resolve: jest.fn(resolved) }
    const recorder = new CommercialShadowRecorder()
    jest.spyOn((recorder as unknown as { logger: { warn: () => void; error: () => void } }).logger, 'warn').mockImplementation(() => undefined)
    jest.spyOn((recorder as unknown as { logger: { warn: () => void; error: () => void } }).logger, 'error').mockImplementation(() => undefined)
    const interceptor = new CommercialModuleInterceptor(service as never, recorder, stage)
    const next = { handle: jest.fn(() => of('ok')) }
    return { service, recorder, interceptor, next }
  }
  const user = { orgId: 'org-1', role: 'ADMIN' }

  it('estágio off: não consulta direitos e segue', async () => {
    const { service, interceptor, next } = setup('off', async () => entitlements('FREE', MODULAR_ENFORCED))
    await expect(lastValueFrom(interceptor.intercept(context(FakeFinanceController, 'list', user), next))).resolves.toBe('ok')
    expect(service.resolve).not.toHaveBeenCalled()
  })

  // Lote J (I-1): em `off`, o primeiro passo devolve o handler. Nem o contexto é lido (o contexto abaixo
  // lança em qualquer acesso): nenhuma leitura de rota, consulta, registro ou recusa, para qualquer papel.
  it('estágio off: segue sem ler o contexto, sem consultar e sem registrar', async () => {
    const { service, recorder, interceptor, next } = setup('off', async () => entitlements('FREE', MODULAR_ENFORCED))
    const record = jest.spyOn(recorder, 'record')
    const failure = jest.spyOn(recorder, 'recordResolutionFailure')
    const untouchable = new Proxy({}, { get: (_t, key) => { throw new Error(`contexto lido em off: ${String(key)}`) } })
    for (let i = 0; i < 3; i += 1) {
      await expect(lastValueFrom(interceptor.intercept(untouchable as never, next))).resolves.toBe('ok')
    }
    expect(next.handle).toHaveBeenCalledTimes(3)
    expect(service.resolve).not.toHaveBeenCalled()
    expect(record).not.toHaveBeenCalled()
    expect(failure).not.toHaveBeenCalled()
    expect(recorder.snapshot()).toMatchObject({ evaluated: 0, wouldDeny: 0, denied: 0, resolutionFailures: 0 })
  })

  it('Core, rota pública e requisição sem usuário não consultam direitos', async () => {
    const { service, interceptor, next } = setup('enforce', async () => entitlements('FREE', MODULAR_ENFORCED))
    await lastValueFrom(interceptor.intercept(context(FakeCustomersController, 'list', user), next))
    await lastValueFrom(interceptor.intercept(context(FakePublicController, 'link', user), next))
    await lastValueFrom(interceptor.intercept(context(FakeFinanceController, 'list', undefined), next))
    expect(service.resolve).not.toHaveBeenCalled()
    expect(next.handle).toHaveBeenCalledTimes(3)
  })

  it('shadow: registra a recusa projetada e deixa passar', async () => {
    const { service, recorder, interceptor, next } = setup('shadow', async () => entitlements('FREE', MODULAR_ENFORCED))
    await expect(lastValueFrom(interceptor.intercept(context(FakeFinanceController, 'list', user), next))).resolves.toBe('ok')
    expect(service.resolve).toHaveBeenCalledWith('org-1')
    expect(recorder.snapshot()).toMatchObject({ evaluated: 1, wouldDeny: 1, denied: 0 })
  })

  it('enforce: recusa com o contrato e não executa o handler; legado passa', async () => {
    const denied = setup('enforce', async () => entitlements('STARTER', MODULAR_ENFORCED))
    await expect(lastValueFrom(denied.interceptor.intercept(context(FakeFinanceController, 'remind', user), denied.next))).rejects.toMatchObject({
      response: { code: COMMERCIAL_MODULE_DENIAL_CODE, details: { module: 'whatsapp', missing: ['whatsapp'], upgradePath: '/billing' } },
    })
    expect(denied.next.handle).not.toHaveBeenCalled()

    const legacy = setup('enforce', async () => entitlements('FREE', LEGACY_FULL_ACCESS))
    await expect(lastValueFrom(legacy.interceptor.intercept(context(FakeFinanceController, 'remind', user), legacy.next))).resolves.toBe('ok')
  })

  it('falha ao resolver direitos não bloqueia e é contada', async () => {
    const { recorder, interceptor, next } = setup('enforce', async () => { throw new Error('db down') })
    await expect(lastValueFrom(interceptor.intercept(context(FakeFinanceController, 'list', user), next))).resolves.toBe('ok')
    expect(recorder.snapshot().resolutionFailures).toBe(1)
  })

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return sourceFiles(path)
      return /\.ts$/.test(name) && !/\.(spec|test|d)\.ts$/.test(name) ? [path] : []
    })
  }

  // Lote J (I-1): registrada só no `AppModule`, depois do acesso do tenant; o estágio nunca é injetado.
  it('a guarda é registrada uma única vez, no AppModule, e nenhum módulo fornece o estágio', () => {
    const files = sourceFiles(SRC).map((file) => ({ rel: relative(SRC, file), text: readFileSync(file, 'utf8') }))
    const using = (pattern: RegExp, own: string[]) => files.filter((f) => !own.includes(f.rel) && pattern.test(f.text)).map((f) => f.rel).sort()
    // Guarda HTTP: só o AppModule a registra (Lote J, I-1).
    expect(using(/CommercialModuleInterceptor|COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER/, ['common/commercial/commercial-module.interceptor.ts', 'common/commercial/commercial-access-decision.ts'])).toEqual(['app.module.ts'])
    // Registrador único: fornecido pelo CommercialModule e usado pela guarda e pela porta assíncrona (Lote K, I-2).
    expect(using(/CommercialShadowRecorder/, ['common/commercial/commercial-shadow-recorder.ts', 'common/commercial/commercial-module.interceptor.ts', 'common/commercial/commercial-async-gate.ts', 'common/commercial/commercial-access-decision.ts'])).toEqual(['commercial/commercial.module.ts'])
    // Estágio: lido só pela guarda, pela porta (Lote K) e pelo `forTenant` (Lote L), com token opcional para
    // testes; nenhum módulo o fornece.
    expect(using(/COMMERCIAL_ENFORCEMENT_STAGE_TOKEN/, ['common/commercial/commercial-entitlements.ts', 'common/commercial/commercial-module.interceptor.ts'])).toEqual(['common/commercial/commercial-async-gate.ts', 'common/commercial/commercial-entitlements.service.ts'])
    expect(files.filter((f) => /provide:\s*COMMERCIAL_ENFORCEMENT_STAGE_TOKEN/.test(f.text)).map((f) => f.rel)).toEqual([])
    expect(COMMERCIAL_ENFORCEMENT_STAGE).toBe('off')
  })

  // Interceptores globais rodam na ordem de registro: a guarda comercial fica depois do contexto da
  // organização e do acesso do tenant (que já rodam depois de todo o RBAC, pois guardas vêm antes).
  it('ordem no AppModule: contexto da organização, acesso do tenant e só então a guarda comercial', () => {
    const providers: unknown[] = Reflect.getMetadata('providers', AppModule)
    const position = (match: (provider: any) => boolean) => providers.findIndex(match)
    const orgContext = position((p) => p?.provide === APP_INTERCEPTOR && p.useClass === OrgContextInterceptor)
    const tenant = position((p) => p === TENANT_ACCESS_INTERCEPTOR_PROVIDER)
    const commercial = position((p) => p === COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER)
    expect(orgContext).toBeGreaterThanOrEqual(0)
    expect(tenant).toBeGreaterThan(orgContext)
    expect(commercial).toBeGreaterThan(tenant)
    expect(providers.filter((p) => p === COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER)).toHaveLength(1)
    expect(COMMERCIAL_MODULE_INTERCEPTOR_PROVIDER).toEqual({ provide: APP_INTERCEPTOR, useExisting: CommercialModuleInterceptor })
  })
})

describe('MOD-03b: auditoria sobre todas as rotas da API', () => {
  const routes = routeMetadataInventory(SRC)
  const toRoute = (route: (typeof routes)[number]) => ({ method: route.route.split(' ')[0], path: route.path, authenticated: route.authenticated })

  it('toda rota tem decisão; só rotas autenticadas de módulo precisam de direitos', () => {
    const counts = { module: 0, core: 0, unauthenticated: 0, unclassified: 0 }
    for (const route of routes) {
      const guard = commercialGuardApplies(route)
      counts[guard.reason] += 1
      expect(commercialAccessNeedsEntitlements(toRoute(route), 'enforce')).toBe(guard.applies)
      expect(commercialAccessNeedsEntitlements(toRoute(route), 'off')).toBe(false)
    }
    expect(counts.unclassified).toBe(0)
    expect(counts.module).toBeGreaterThan(50)
  })

  it('cliente legado nunca é recusado em nenhuma rota, nem em enforce', () => {
    const legacy = entitlements('FREE', LEGACY_FULL_ACCESS)
    const denied = routes.filter((route) => commercialAccessDecision(toRoute(route), () => legacy, 'enforce').outcome !== 'allow')
    expect(denied).toEqual([])
  })

  it('Business modular acessa toda rota de módulo vendável; só o módulo indisponível é recusado', () => {
    const business = entitlements('BUSINESS', MODULAR_ENFORCED)
    const unavailable = new Set(business.modules.filter((m) => m.availability === 'unavailable').map((m) => m.id))
    const denied = routes
      .map((route) => commercialAccessDecision(toRoute(route), () => business, 'enforce'))
      .filter((decision) => decision.outcome === 'deny')
    for (const decision of denied) expect(decision.missing.every((id) => unavailable.has(id))).toBe(true)
  })

  it('exigências extras apontam para rotas reais e autenticadas', () => {
    const byRoute = new Map(routes.map((route) => [route.route, route]))
    for (const entry of COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS) {
      expect(byRoute.get(entry.route)?.authenticated).toBe(true)
    }
  })

  it('a guarda comercial não aparece em @UseGuards: RBAC decide primeiro e ela só pode recusar depois', () => {
    for (const route of routes) {
      expect(route.guards).not.toContain('CommercialModuleInterceptor')
      expect(route.interceptors).not.toContain('CommercialModuleInterceptor')
    }
  })

  it('denies por plano (FREE modular) ficam restritos às áreas fora da composição', () => {
    const free = entitlements('FREE', MODULAR_ENFORCED)
    const granted = new Set<CommercialModuleId>(free.modules.filter((m) => m.projected.granted).map((m) => m.id))
    for (const route of routes) {
      const decision = commercialAccessDecision(toRoute(route), () => free, 'enforce')
      if (decision.outcome === 'deny') expect(decision.missing.some((id) => !granted.has(id))).toBe(true)
      if (decision.outcome === 'allow' && decision.reason === 'granted') expect(decision.required.every((id) => granted.has(id))).toBe(true)
    }
  })
})
