import { join } from 'path'
import { SubscriptionStatus } from '@prisma/client'
import { routeMetadataInventory } from '../../auth/permissions-inventory'
import { getCommercialCatalog } from './commercial-catalog'
import { CommercialEntitlementsService, IMPACT_MAX_PAGE } from './commercial-entitlements.service'
import {
  CRITICAL_FEATURES,
  MODULE_USAGE_NOT_MEASURED,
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

/** Uso simulado: { orgId: { model: registros recentes } }. */
function build(plans: Record<string, string>, usage: Record<string, Record<string, number>> = {}) {
  const ids = Object.keys(plans).sort()
  const groupBy = (model: string) =>
    jest.fn(async ({ where }: any) =>
      where.orgId.in
        .filter((id: string) => (usage[id]?.[model] ?? 0) > 0)
        .map((id: string) => ({ orgId: id, _count: { _all: usage[id][model] } })))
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

  it('uso: janela de 90 dias e filtro da cobrança de OS', async () => {
    const { service, prisma } = build({ a: 'FREE' })
    await service.projectionImpact({ usage: true }, NOW)
    const since = new Date(NOW.getTime() - 90 * 24 * 60 * 60 * 1000)
    expect(prisma.charge.groupBy).toHaveBeenCalledWith({
      by: ['orgId'],
      where: { orgId: { in: ['a'] }, createdAt: { gte: since }, serviceOrderId: { not: null } },
      _count: { _all: true },
    })
  })

  it('uso: uma consulta por tabela por página, qualquer que seja o número de organizações', async () => {
    const calls = async (n: number) => {
      const plans = Object.fromEntries(Array.from({ length: n }, (_, i) => [`org-${String(i).padStart(4, '0')}`, 'FREE']))
      const { service, prisma, models } = build(plans)
      await service.projectionImpact({ limit: IMPACT_MAX_PAGE, usage: true, features: true }, NOW)
      return models.map((model) => prisma[model].groupBy.mock.calls.length)
    }
    const expected = Object.values(MODULE_USAGE_SOURCES).flatMap((sources) => (sources ?? []).map(() => 1))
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
