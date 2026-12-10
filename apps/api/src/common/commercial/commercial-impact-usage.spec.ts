import { join } from 'path'
import { SubscriptionStatus } from '@prisma/client'
import { routeMetadataInventory } from '../../auth/permissions-inventory'
import { getCommercialCatalog } from './commercial-catalog'
import { CommercialEntitlementsService, IMPACT_MAX_PAGE } from './commercial-entitlements.service'
import {
  CRITICAL_FEATURES,
  GOVERNANCE_USER_ACTION_TYPES,
  MODULE_USAGE_NOT_MEASURED,
  MODULE_USAGE_PARTIAL,
  MODULE_USAGE_SOURCES,
  USAGE_WINDOW_DAYS,
  criticalFeatures,
  deniedCriticalFeatures,
} from './commercial-impact-usage'

const catalog = getCommercialCatalog()
const NOW = new Date('2026-12-09T12:00:00Z')
const context = (planName: string) => ({
  subscription: { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date('2099-01-01T00:00:00Z') },
  planName,
  planDisplayName: planName,
  limits: {},
  features: {},
  featureOverrides: [],
})

/**
 * Uso simulado: `usage` = { orgId: { model: registros recentes } }; `older` = { orgId: { model: data } }
 * para registros fora da janela. A consulta `_count` devolve os recentes; a `_max`, a data mais nova.
 */
function build(
  plans: Record<string, string>,
  usage: Record<string, Record<string, number>> = {},
  older: Record<string, Record<string, Date>> = {},
) {
  const ids = Object.keys(plans).sort()
  const groupBy = (model: string) =>
    jest.fn(async ({ where, _max }: any) =>
      where.orgId.in.flatMap((id: string) => {
        if (_max) {
          const at = (usage[id]?.[model] ?? 0) > 0 ? NOW : older[id]?.[model]
          return at ? [{ orgId: id, _max: { createdAt: at } }] : []
        }
        const count = usage[id]?.[model] ?? 0
        return count > 0 ? [{ orgId: id, _count: { _all: count } }] : []
      }))
  const models = [...new Set(Object.values(MODULE_USAGE_SOURCES).flatMap((sources) => (sources ?? []).map((s) => s.model)))]
  const prisma: Record<string, any> = {
    subscriptionCommercialSnapshot: { findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    organization: {
      findMany: jest.fn(async ({ where, take }: any) =>
        ids.filter((id) => !where?.id?.gt || id > where.id.gt).slice(0, take).map((id) => ({ id, name: `Org ${id}` }))),
    },
  }
  for (const model of models) prisma[model] = { groupBy: groupBy(model) }
  const policy = {
    getContext: jest.fn(async (orgId: string) => context(plans[orgId])),
    getContextsReadOnly: jest.fn(async (orgIds: string[]) => new Map(orgIds.map((id) => [id, context(plans[id])]))),
  }
  const catalogService = { getCurrent: jest.fn(async () => ({ catalog, status: 'proposal', source: 'database' })) }
  const service = new CommercialEntitlementsService(prisma as any, policy as any, catalogService as any)
  return { service, prisma, models }
}

describe('R6: funcionalidades críticas', () => {
  it('cada rota representativa existe no inventário real e exige autenticação', () => {
    const routes = new Map(routeMetadataInventory(join(__dirname, '..', '..')).map((route) => [route.route, route]))
    for (const feature of CRITICAL_FEATURES) {
      expect(routes.get(feature.route)).toMatchObject({ authenticated: true })
    }
  })

  it('áreas atuais (depois da GV-1 e da FI-1) e o requisito extra do lembrete', () => {
    const byId = Object.fromEntries(criticalFeatures().map((feature) => [feature.id, { area: feature.area, requires: feature.requires }]))
    expect(byId).toEqual({
      clientes: { area: 'core', requires: [] },
      tela_inicial_indicadores: { area: 'core', requires: [] },
      tela_inicial_estado_operacional: { area: 'core', requires: [] },
      agendamentos: { area: 'gestao_servicos', requires: ['gestao_servicos'] },
      orcamentos: { area: 'comercial_crm', requires: ['comercial_crm'] },
      ordens_servico: { area: 'gestao_servicos', requires: ['gestao_servicos'] },
      gerar_cobranca_os: { area: 'gestao_servicos', requires: ['gestao_servicos'] },
      consultar_cobrancas: { area: 'gestao_servicos', requires: ['gestao_servicos'] },
      registrar_recebimento: { area: 'gestao_servicos', requires: ['gestao_servicos'] },
      cancelar_cobranca: { area: 'gestao_servicos', requires: ['gestao_servicos'] },
      lembrete_cobranca: { area: 'gestao_servicos', requires: ['gestao_servicos', 'whatsapp'] },
    })
  })

  it('rota sem área conta como negada (nunca concedida por omissão)', () => {
    const features = [{ id: 'x', label: 'x', route: 'GET /sem-area', area: null, requires: [] }]
    expect(deniedCriticalFeatures(features, new Set(['gestao_servicos']))).toEqual(['x'])
  })
})

describe('R6 no relatório de impacto', () => {
  it('compatibilidade: sem opções, a saída é idêntica à de opções desligadas e não tem seções novas', async () => {
    const plain = await build({ a: 'FREE', b: 'PRO' }).service.projectionImpact({}, NOW)
    const off = await build({ a: 'FREE', b: 'PRO' }).service.projectionImpact({ usage: false, features: false }, NOW)
    expect(off).toEqual(plain)
    expect(Object.keys(plain).sort()).toEqual(
      ['byPlan', 'catalogVersion', 'enforcement', 'lossesByModule', 'page', 'tenantCount', 'tenants', 'tenantsWithProjectedLosses'],
    )
    for (const tenant of plain.tenants) expect(Object.keys(tenant).sort()).toEqual(['name', 'orgId', 'plan', 'policy', 'projectedLosses'])
    const summary = await build({ a: 'FREE' }).service.projectionImpactSummary(NOW)
    expect(summary).not.toHaveProperty('usage')
    expect(summary).not.toHaveProperty('featureAccess')
  })

  it('FREE sem overrides: o ciclo operacional fica mantido; só o lembrete depende do WhatsApp; projectedLosses segue com 9', async () => {
    const { service } = build({ a: 'FREE' })
    const impact = await service.projectionImpact({ features: true }, NOW)
    const tenant = impact.tenants[0]
    expect(tenant.projectedLosses).toHaveLength(9)
    expect(tenant.featureAccessDenied).toEqual(['lembrete_cobranca'])
    expect(impact.featureAccess).toMatchObject({
      basis: 'projected_composition',
      tenantsWithDeniedFeatures: 1,
      deniedByFeature: { lembrete_cobranca: 1 },
      byPlan: { FREE: { tenants: 1, tenantsWithDeniedFeatures: 1, deniedByFeature: { lembrete_cobranca: 1 } } },
    })
    // featureAccess não altera a contagem por módulo.
    const plain = await build({ a: 'FREE' }).service.projectionImpact({}, NOW)
    expect(impact.lossesByModule).toEqual(plain.lossesByModule)
  })

  it('PRO e BUSINESS têm todas as funcionalidades críticas', async () => {
    const impact = await build({ a: 'PRO', b: 'BUSINESS' }).service.projectionImpact({ features: true }, NOW)
    expect(impact.tenants.map((tenant) => tenant.featureAccessDenied)).toEqual([[], []])
  })

  it('uso: conta por módulo, aponta módulos em uso que seriam perdidos e lista os não medidos', async () => {
    const { service } = build(
      { a: 'FREE', b: 'BUSINESS', c: 'FREE' },
      { a: { expense: 3, launch: 2, serviceOrder: 5 }, b: { expense: 1 } },
    )
    const impact = await service.projectionImpact({ usage: true }, NOW)
    const a = impact.tenants.find((t) => t.orgId === 'a')!
    expect(a.usage).toMatchObject({ financeiro: 5, gestao_servicos: 5, estoque_produtos: 0 })
    expect(a.lossesInUse).toEqual(['financeiro'])
    expect(impact.tenants.find((t) => t.orgId === 'b')!.lossesInUse).toEqual([])
    expect(impact.tenants.find((t) => t.orgId === 'c')!.lossesInUse).toEqual([])
    expect(impact.usage).toMatchObject({
      windowDays: USAGE_WINDOW_DAYS,
      tenantsUsingByModule: { financeiro: 2, gestao_servicos: 1 },
      tenantsLosingUsedModules: 1,
      lossesInUseByModule: { financeiro: 1 },
      byPlan: { FREE: { tenantsLosingUsedModules: 1, lossesInUseByModule: { financeiro: 1 } } },
    })
    expect(impact.usage!.notMeasured.map((item) => item.module).sort()).toEqual(Object.keys(MODULE_USAGE_NOT_MEASURED).sort())
    for (const module of Object.keys(MODULE_USAGE_NOT_MEASURED)) expect(a.usage).not.toHaveProperty(module)
  })

  it('uso: janela de 90 dias para a contagem, todo o histórico para a última atividade, filtro da cobrança de OS', async () => {
    const { service, prisma } = build({ a: 'FREE' })
    await service.projectionImpact({ usage: true }, NOW)
    const since = new Date(NOW.getTime() - 90 * 24 * 60 * 60 * 1000)
    expect(prisma.charge.groupBy).toHaveBeenCalledWith({
      by: ['orgId'],
      where: { orgId: { in: ['a'] }, serviceOrderId: { not: null }, createdAt: { gte: since } },
      _count: { _all: true },
    })
    expect(prisma.charge.groupBy).toHaveBeenCalledWith({
      by: ['orgId'],
      where: { orgId: { in: ['a'] }, serviceOrderId: { not: null } },
      _max: { createdAt: true },
    })
  })

  it('precisão: pessoas só além dos administradores; WhatsApp só recebido ou entregue', async () => {
    const { service, prisma } = build({ a: 'FREE' })
    await service.projectionImpact({ usage: true }, NOW)
    const where = (model: string) => prisma[model].groupBy.mock.calls[0][0].where
    expect(where('person')).toMatchObject({ OR: [{ userId: null }, { user: { role: { not: 'ADMIN' } } }] })
    expect(where('whatsAppMessage')).toMatchObject({ OR: [{ direction: 'INBOUND' }, { status: { in: ['SENT', 'DELIVERED', 'READ'] } }] })
  })

  it('uso antigo (fora da janela): última atividade e perdas de módulo parado, separadas das perdas em uso', async () => {
    const before = new Date('2026-03-01T00:00:00Z')
    const { service } = build({ a: 'FREE', b: 'FREE' }, { a: { expense: 2 } }, { b: { expense: before, inventoryProduct: before } })
    const impact = await service.projectionImpact({ usage: true }, NOW)
    const a = impact.tenants.find((t) => t.orgId === 'a')!
    const b = impact.tenants.find((t) => t.orgId === 'b')!
    expect(a.lastUsedAt).toMatchObject({ financeiro: NOW.toISOString(), estoque_produtos: null })
    expect(a.lossesInDormantUse).toEqual([])
    expect(b.usage!.financeiro).toBe(0)
    expect(b.lossesInUse).toEqual([])
    expect(b.lastUsedAt).toMatchObject({ financeiro: before.toISOString(), estoque_produtos: before.toISOString() })
    expect(b.lossesInDormantUse!.sort()).toEqual(['estoque_produtos', 'financeiro'])
    expect(impact.usage).toMatchObject({
      tenantsLosingUsedModules: 1,
      tenantsLosingDormantModules: 1,
      lossesInDormantUseByModule: { financeiro: 1, estoque_produtos: 1 },
      byPlan: { FREE: { tenantsLosingUsedModules: 1, tenantsLosingDormantModules: 1 } },
    })
  })

  it('uso por fonte: cada tabela aparece em separado no resumo', async () => {
    const { service } = build({ a: 'FREE', b: 'PRO' }, { a: { expense: 1, launch: 4 }, b: { launch: 1 } })
    const impact = await service.projectionImpact({ usage: true }, NOW)
    expect(impact.tenants.find((t) => t.orgId === 'a')!.usageBySource).toMatchObject({ 'financeiro.expense': 1, 'financeiro.launch': 4, 'financeiro.invoice': 0 })
    expect(impact.usage!.tenantsUsingBySource).toEqual({ 'financeiro.expense': 1, 'financeiro.launch': 2 })
  })

  it('uso: duas consultas por tabela por página (contagem e última atividade), qualquer que seja o número de organizações', async () => {
    const calls = async (n: number) => {
      const plans = Object.fromEntries(Array.from({ length: n }, (_, i) => [`org-${String(i).padStart(4, '0')}`, 'FREE']))
      const { service, prisma, models } = build(plans)
      await service.projectionImpact({ limit: IMPACT_MAX_PAGE, usage: true, features: true }, NOW)
      return models.map((model) => prisma[model].groupBy.mock.calls.length)
    }
    const expected = Object.values(MODULE_USAGE_SOURCES).flatMap((sources) => (sources ?? []).map(() => 2))
    expect(await calls(3)).toEqual(expected)
    expect(await calls(400)).toEqual(expected)
  })

  it('resumo: soma as seções R6 entre as páginas', async () => {
    const n = IMPACT_MAX_PAGE + 2
    const plans = Object.fromEntries(Array.from({ length: n }, (_, i) => [`org-${String(i).padStart(5, '0')}`, 'FREE']))
    const usage = Object.fromEntries(Object.keys(plans).map((id) => [id, { expense: 1 }]))
    const summary = await build(plans, usage).service.projectionImpactSummary(NOW, { usage: true, features: true })
    expect(summary.usage).toMatchObject({ tenantsLosingUsedModules: n, lossesInUseByModule: { financeiro: n } })
    expect(summary.featureAccess).toMatchObject({ tenantsWithDeniedFeatures: n, byPlan: { FREE: { tenants: n } } })
    expect(JSON.stringify(summary)).not.toMatch(/org-0/)
  })
})

describe('Lote O: uso da Governança avançada', () => {
  it('fonte: só ações de usuário executadas (verificação de governança, recálculo de risco); execuções automáticas ficam fora', () => {
    expect(MODULE_USAGE_SOURCES.governanca_avancada).toEqual([
      expect.objectContaining({
        model: 'operationalActionExecution',
        where: { actionType: { in: ['RUN_GOVERNANCE_CHECK', 'RECALCULATE_RISK'] }, status: 'EXECUTED', executedByUserId: { not: null } },
      }),
    ])
    expect([...GOVERNANCE_USER_ACTION_TYPES]).toEqual(['RUN_GOVERNANCE_CHECK', 'RECALCULATE_RISK'])
    // GovernanceRun e CorrectiveAction são escritos pelo motor automático: nunca contam como uso.
    const models = Object.values(MODULE_USAGE_SOURCES).flatMap((sources) => (sources ?? []).map((s) => s.model))
    expect(models).not.toContain('governanceRun')
    expect(models).not.toContain('correctiveAction')
    expect(MODULE_USAGE_NOT_MEASURED).not.toHaveProperty('governanca_avancada')
    expect(Object.keys(MODULE_USAGE_PARTIAL)).toEqual(['governanca_avancada'])
  })

  it('PRO com ações de governança: perda em uso, não sem medida', async () => {
    const { service, prisma } = build({ a: 'PRO' }, { a: { operationalActionExecution: 2 } })
    const impact = await service.projectionImpact({ usage: true }, NOW)
    const a = impact.tenants[0]
    expect(a.projectedLosses).toEqual(['governanca_avancada'])
    expect(a.usage!.governanca_avancada).toBe(2)
    expect(a.lossesInUse).toEqual(['governanca_avancada'])
    expect(a.lossesUnmeasured).toEqual([])
    expect(prisma.operationalActionExecution.groupBy.mock.calls[0][0].where).toMatchObject({
      actionType: { in: ['RUN_GOVERNANCE_CHECK', 'RECALCULATE_RISK'] },
      status: 'EXECUTED',
      executedByUserId: { not: null },
    })
  })

  it('PRO sem nenhum registro: perda sem medida (leituras não deixam registro), nunca dormente nem sem uso', async () => {
    const impact = await build({ a: 'PRO' }).service.projectionImpact({ usage: true }, NOW)
    const a = impact.tenants[0]
    expect(a.lossesInUse).toEqual([])
    expect(a.lossesInDormantUse).toEqual([])
    expect(a.lossesUnmeasured).toEqual(['governanca_avancada'])
    expect(impact.usage).toMatchObject({
      tenantsLosingUsedModules: 0,
      tenantsLosingDormantModules: 0,
      tenantsLosingUnmeasuredModules: 1,
      lossesUnmeasuredByModule: { governanca_avancada: 1 },
      byPlan: { PRO: { tenantsLosingUnmeasuredModules: 1, lossesUnmeasuredByModule: { governanca_avancada: 1 } } },
    })
    expect(impact.usage!.partiallyMeasured).toEqual([{ module: 'governanca_avancada', reason: MODULE_USAGE_PARTIAL.governanca_avancada }])
  })

  it('PRO com ação antiga (fora da janela): dormente, não sem medida', async () => {
    const before = new Date('2026-03-01T00:00:00Z')
    const impact = await build({ a: 'PRO' }, {}, { a: { operationalActionExecution: before } }).service.projectionImpact({ usage: true }, NOW)
    expect(impact.tenants[0]).toMatchObject({ lossesInUse: [], lossesInDormantUse: ['governanca_avancada'], lossesUnmeasured: [] })
  })

  it('FREE: módulos sem medida (inteligência, e-commerce) aparecem como perdas sem medida', async () => {
    const impact = await build({ a: 'FREE' }).service.projectionImpact({ usage: true }, NOW)
    const unmeasured = impact.tenants[0].lossesUnmeasured!
    for (const module of Object.keys(MODULE_USAGE_NOT_MEASURED)) {
      if (impact.tenants[0].projectedLosses.includes(module as any)) expect(unmeasured).toContain(module)
    }
    expect(unmeasured).toContain('governanca_avancada')
  })

  it('resumo entre páginas: soma as perdas sem medida', async () => {
    const n = IMPACT_MAX_PAGE + 2
    const plans = Object.fromEntries(Array.from({ length: n }, (_, i) => [`org-${String(i).padStart(5, '0')}`, 'PRO']))
    const summary = await build(plans).service.projectionImpactSummary(NOW, { usage: true })
    expect(summary.usage).toMatchObject({ tenantsLosingUnmeasuredModules: n, lossesUnmeasuredByModule: { governanca_avancada: n } })
  })
})
