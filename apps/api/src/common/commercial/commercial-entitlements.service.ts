import { ForbiddenException, Inject, Injectable, Logger, OnApplicationBootstrap, Optional } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { ClsService } from 'nestjs-cls'
import { assertPlatformCrossTenantRead, requestTenantScope } from '../../prisma/tenant-scope'
import { controllerRoutes } from '../../auth/permissions-inventory'
import { PrismaService } from '../../prisma/prisma.service'
import { CommercialCatalogService } from './commercial-catalog.service'
import { CommercialPolicyService } from './commercial-policy.service'
import type { CommercialCatalog, CommercialModuleId, TraditionalPlanCode } from './commercial-catalog'
import { tenantEnforcementView } from './commercial-access-decision'
import {
  AreaRoles,
  COMMERCIAL_ENFORCEMENT_STAGE,
  COMMERCIAL_ENFORCEMENT_STAGE_TOKEN,
  CommercialEnforcementStage,
  EntitlementInput,
  ResolvedEntitlements,
  buildAreaRoles,
  classifyRoutePath,
  moduleRoleAccess,
  resolveEntitlements,
} from './commercial-entitlements'
import {
  CriticalFeature,
  MODULE_USAGE_NOT_MEASURED,
  MODULE_USAGE_PARTIAL,
  MODULE_USAGE_SOURCES,
  USAGE_WINDOW_DAYS,
  criticalFeatures,
  deniedCriticalFeatures,
  usageSourceKey,
} from './commercial-impact-usage'

/**
 * Seções opcionais do relatório de impacto (R6). Sem elas, a saída é idêntica à anterior.
 * - `usage`: registros criados nos últimos 90 dias por módulo e módulos em uso que seriam perdidos;
 * - `features`: acesso às funcionalidades críticas pela composição proposta (`featureAccess`).
 */
export type ImpactOptions = { usage?: boolean; features?: boolean }

/**
 * MOD-03a — direitos comerciais por organização, sem aplicar restrições.
 *
 * Reaproveita as peças comerciais existentes: `CommercialPolicyService.getContext`
 * (assinatura, plano, capacidades, limites e overrides), `CommercialCatalogService`
 * (catálogo vigente, banco ou semente) e o snapshot da assinatura do MOD-02b (política
 * de migração). Os papéis por área vêm dos metadados `@Roles` das rotas registradas no
 * Nest — o mesmo RBAC que o `RolesGuard` aplica.
 */
@Injectable()
export class CommercialEntitlementsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CommercialEntitlementsService.name)
  private areaRoles: AreaRoles = new Map()
  private unclassified: string[] = []

  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: CommercialPolicyService,
    private readonly catalog: CommercialCatalogService,
    @Optional() private readonly discovery?: DiscoveryService,
    @Optional() private readonly cls?: ClsService,
    // Lote L (I-3): o mesmo estágio da guarda HTTP e da porta assíncrona; só a constante versionada.
    @Optional() @Inject(COMMERCIAL_ENFORCEMENT_STAGE_TOKEN) private readonly stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
  ) {}

  onApplicationBootstrap() {
    if (!this.discovery) return
    const routes = this.discovery
      .getControllers()
      .map((wrapper) => wrapper.metatype as unknown as { name: string; prototype: Record<string, unknown> } | null)
      .filter((ctrl): ctrl is { name: string; prototype: Record<string, unknown> } => Boolean(ctrl?.prototype))
      .flatMap((ctrl) => controllerRoutes(ctrl))
    this.registerRoutes(routes)
  }

  /** Registra as rotas conhecidas (também usado pelos testes). */
  registerRoutes(routes: ReadonlyArray<{ path: string; roles: readonly string[]; route?: string; authenticated?: boolean }>) {
    this.areaRoles = buildAreaRoles(routes)
    this.unclassified = routes.filter((route) => !classifyRoutePath(route.path)).map((route) => route.route ?? route.path)
    if (this.unclassified.length) {
      this.logger.warn(`Rotas sem área comercial (MOD-03a): ${this.unclassified.join(', ')}`)
    }
  }

  unclassifiedRoutes(): readonly string[] {
    return this.unclassified
  }

  /** Direitos completos (efetivo + projeção). Só para a plataforma: a projeção usa a composição interna D5. */
  async resolve(orgId: string, now = new Date()): Promise<ResolvedEntitlements> {
    const scope = requestTenantScope(this.cls)
    if (scope.http && !scope.crossTenantRead && scope.orgId !== orgId) {
      throw new ForbiddenException('Direitos de outra organização restritos à administração da plataforma.')
    }
    const [context, current, snapshot] = await Promise.all([
      this.policy.getContext(orgId, undefined, { readOnly: true }),
      this.catalog.getCurrent(now),
      this.prisma.subscriptionCommercialSnapshot.findFirst({
        where: { orgId },
        orderBy: { capturedAt: 'desc' },
        select: { entitlementPolicy: true, migrationKey: true, capturedAt: true },
      }),
    ])
    return resolveEntitlements(toEntitlementInput(current.catalog, context, snapshot, now))
  }

  /** Direitos completos de qualquer organização, no contexto autorizado da plataforma. */
  async resolveForPlatform(orgId: string, now = new Date()): Promise<ResolvedEntitlements> {
    assertPlatformCrossTenantRead(this.cls)
    return this.resolve(orgId, now)
  }

  /**
   * Visão da própria organização: o que vale agora, cruzado com o papel de quem pergunta.
   * Não expõe a projeção nem a composição interna dos planos (D5 não publicada).
   */
  async forTenant(orgId: string, role: string | null | undefined, now = new Date()) {
    const resolved = await this.resolve(orgId, now)
    // Lote L (I-3): estado comercial da organização para o web (API ⇔ BFF ⇔ web). Só `enforce` com
    // política modular liga o web (`active = true`); sombra informa `mode: 'shadow'` sem mudar a tela;
    // `off` e legado: `{ active: false, mode: 'inactive' }`, idêntico ao de antes da I-3.
    const enforcement = tenantEnforcementView(resolved.policy.key, this.stage)
    return {
      enforcement,
      policy: { key: resolved.policy.key, migrationKey: resolved.policy.migrationKey },
      subscription: resolved.subscription,
      plan: resolved.plan,
      catalogVersion: resolved.catalog.version,
      modules: resolved.modules.map((module) => {
        const access = moduleRoleAccess(module, role, this.areaRoles)
        // Coerência com a guarda HTTP (`decideRequiredModules`): com a restrição ligada para esta
        // organização, vale a composição do plano, a mesma que recusa as rotas. Fora disso (`off`, sombra,
        // legado), o direito efetivo de hoje, como antes da I-3: nada muda na tela.
        const granted = enforcement.active ? module.projected.granted : module.effective.granted
        return {
          id: module.id,
          name: module.name,
          availability: module.availability,
          routes: module.routes,
          granted,
          roleAllowed: access.role,
          allowed: granted && access.role,
        }
      }),
    }
  }

  /**
   * Impacto da composição proposta (planejamento D4), uma página de organizações por vez.
   * Somente leitura e com número fixo de consultas por página (organizações, assinaturas,
   * overrides, snapshots e catálogo), qualquer que seja o tamanho da página.
   */
  async projectionImpact(options: { limit?: number; cursor?: string } & ImpactOptions = {}, now = new Date()) {
    assertPlatformCrossTenantRead(this.cls)
    const limit = clampImpactLimit(options.limit)
    const [catalog, organizations] = await Promise.all([
      this.catalog.getCurrent(now),
      this.prisma.organization.findMany({
        select: { id: true, name: true },
        orderBy: { id: 'asc' },
        where: options.cursor ? { id: { gt: options.cursor } } : undefined,
        take: limit + 1,
      }),
    ])
    const page = organizations.slice(0, limit)
    const tenants = await this.resolvePage(page, catalog.catalog, now, options)
    return {
      enforcement: { active: false as const },
      catalogVersion: catalog.catalog.version,
      page: { limit, cursor: options.cursor ?? null, nextCursor: organizations.length > limit ? page[page.length - 1].id : null },
      ...summarizeImpact(tenants),
      ...summarizeExtras(tenants, options),
      tenants,
    }
  }

  /**
   * Resumo do impacto em todas as organizações, sem a lista nominal: total por plano e por
   * módulo. Percorre as páginas em sequência (memória constante); só leitura.
   */
  async projectionImpactSummary(now = new Date(), options: ImpactOptions = {}) {
    assertPlatformCrossTenantRead(this.cls)
    const catalog = await this.catalog.getCurrent(now)
    const summary = emptyImpactSummary()
    const extras = summarizeExtras([], options)
    let cursor: string | undefined
    for (;;) {
      const organizations = await this.prisma.organization.findMany({
        select: { id: true, name: true },
        orderBy: { id: 'asc' },
        where: cursor ? { id: { gt: cursor } } : undefined,
        take: IMPACT_MAX_PAGE,
      })
      if (!organizations.length) break
      const tenants = await this.resolvePage(organizations, catalog.catalog, now, options)
      mergeImpactSummary(summary, summarizeImpact(tenants))
      mergeExtras(extras, summarizeExtras(tenants, options))
      if (organizations.length < IMPACT_MAX_PAGE) break
      cursor = organizations[organizations.length - 1].id
    }
    return { enforcement: { active: false as const }, catalogVersion: catalog.catalog.version, ...summary, ...extras }
  }

  private async resolvePage(
    organizations: ReadonlyArray<{ id: string; name: string }>,
    catalog: CommercialCatalog,
    now: Date,
    options: ImpactOptions = {},
  ): Promise<ImpactTenant[]> {
    if (!organizations.length) return []
    const orgIds = organizations.map((organization) => organization.id)
    const features = options.features ? criticalFeatures() : null
    const [contexts, snapshots, usage] = await Promise.all([
      this.policy.getContextsReadOnly(orgIds),
      this.prisma.subscriptionCommercialSnapshot.findMany({
        where: { orgId: { in: orgIds } },
        orderBy: [{ orgId: 'asc' }, { capturedAt: 'desc' }],
        distinct: ['orgId'],
        select: { orgId: true, entitlementPolicy: true, migrationKey: true, capturedAt: true },
      }),
      options.usage ? this.countRecentUsage(orgIds, now) : Promise.resolve(null),
    ])
    const snapshotByOrg = new Map(snapshots.map((snapshot) => [snapshot.orgId, snapshot]))
    return organizations.map((organization) => {
      const resolved = resolveEntitlements(toEntitlementInput(catalog, contexts.get(organization.id)!, snapshotByOrg.get(organization.id) ?? null, now))
      const tenant: ImpactTenant = {
        orgId: organization.id,
        name: organization.name,
        plan: resolved.plan.code,
        policy: resolved.policy.key,
        projectedLosses: resolved.projectedLosses,
      }
      if (usage) {
        const measured = usage.get(organization.id) ?? emptyTenantUsage()
        tenant.usage = measured.counts
        tenant.usageBySource = measured.bySource
        tenant.lastUsedAt = measured.lastUsedAt
        tenant.lossesInUse = resolved.projectedLosses.filter((id) => (measured.counts[id] ?? 0) > 0)
        // Uso antigo, fora da janela de 90 dias: clientes sazonais ou parados (D4 §5.1).
        tenant.lossesInDormantUse = resolved.projectedLosses.filter(
          (id) => (measured.counts[id] ?? 0) === 0 && measured.lastUsedAt[id] != null,
        )
        // Lote O: ausência de medida não é ausência de uso.
        tenant.lossesUnmeasured = resolved.projectedLosses.filter((id) => isUnmeasuredLoss(id, measured))
      }
      if (features) {
        const projected = new Set(resolved.modules.filter((module) => module.projected.granted).map((module) => module.id))
        tenant.featureAccessDenied = deniedCriticalFeatures(features, projected)
      }
      return tenant
    })
  }

  /**
   * R6: por organização e módulo, registros criados nos últimos 90 dias e data do registro
   * mais recente (todo o histórico). Duas consultas agregadas (`groupBy orgId`) por tabela por
   * página, qualquer que seja o tamanho da página.
   */
  private async countRecentUsage(orgIds: readonly string[], now: Date): Promise<Map<string, TenantUsage>> {
    const since = new Date(now.getTime() - USAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    type Row = { orgId: string; _count?: { _all: number }; _max?: { createdAt: Date | null } }
    const prisma = this.prisma as unknown as Record<string, { groupBy: (args: unknown) => Promise<Row[]> }>
    const jobs = Object.entries(MODULE_USAGE_SOURCES).flatMap(([moduleId, sources]) =>
      (sources ?? []).map(async (source) => {
        const delegate = prisma[source.model]
        const base = { orgId: { in: [...orgIds] }, ...(source.where ?? {}) }
        const [recent, latest] = await Promise.all([
          delegate.groupBy({ by: ['orgId'], where: { ...base, createdAt: { gte: since } }, _count: { _all: true } }),
          delegate.groupBy({ by: ['orgId'], where: base, _max: { createdAt: true } }),
        ])
        return { moduleId: moduleId as CommercialModuleId, key: usageSourceKey(moduleId, source.model), recent, latest }
      }),
    )
    const result = new Map<string, TenantUsage>()
    for (const orgId of orgIds) result.set(orgId, emptyTenantUsage())
    for (const { moduleId, key, recent, latest } of await Promise.all(jobs)) {
      for (const row of recent) {
        const usage = result.get(row.orgId)
        if (!usage) continue
        const count = row._count?._all ?? 0
        usage.counts[moduleId] = (usage.counts[moduleId] ?? 0) + count
        usage.bySource[key] = (usage.bySource[key] ?? 0) + count
      }
      for (const row of latest) {
        const usage = result.get(row.orgId)
        const at = row._max?.createdAt
        if (!usage || !at) continue
        const iso = new Date(at).toISOString()
        const current = usage.lastUsedAt[moduleId]
        if (!current || iso > current) usage.lastUsedAt[moduleId] = iso
      }
    }
    return result
  }
}

type UsageCounts = Partial<Record<CommercialModuleId, number>>

type TenantUsage = {
  counts: UsageCounts
  bySource: Record<string, number>
  lastUsedAt: Partial<Record<CommercialModuleId, string | null>>
}

/** Zero e `null` para cada módulo medido: "sem uso" fica explícito, e os não medidos ficam de fora. */
function emptyTenantUsage(): TenantUsage {
  const measured = Object.entries(MODULE_USAGE_SOURCES)
  return {
    counts: Object.fromEntries(measured.map(([id]) => [id, 0])) as UsageCounts,
    bySource: Object.fromEntries(measured.flatMap(([id, sources]) => (sources ?? []).map((source) => [usageSourceKey(id, source.model), 0]))),
    lastUsedAt: Object.fromEntries(measured.map(([id]) => [id, null])),
  }
}

export const IMPACT_DEFAULT_PAGE = 100
export const IMPACT_MAX_PAGE = 500

export function clampImpactLimit(limit: number | undefined) {
  if (!Number.isFinite(limit)) return IMPACT_DEFAULT_PAGE
  return Math.min(IMPACT_MAX_PAGE, Math.max(1, Math.trunc(limit!)))
}

type ImpactTenant = {
  orgId: string
  name: string
  plan: string
  policy: string
  projectedLosses: CommercialModuleId[]
  /** Só com `usage`. */
  usage?: UsageCounts
  usageBySource?: Record<string, number>
  lastUsedAt?: Partial<Record<CommercialModuleId, string | null>>
  lossesInUse?: CommercialModuleId[]
  lossesInDormantUse?: CommercialModuleId[]
  /** Lote O: perdas em módulos sem medida, ou medidos em parte e sem nenhum registro. */
  lossesUnmeasured?: CommercialModuleId[]
  /** Só com `features`. */
  featureAccessDenied?: string[]
}
type ImpactSummary = {
  tenantCount: number
  tenantsWithProjectedLosses: number
  lossesByModule: Partial<Record<CommercialModuleId, number>>
  byPlan: Record<string, { tenants: number; withLosses: number; lossesByModule: Partial<Record<CommercialModuleId, number>> }>
}

function emptyImpactSummary(): ImpactSummary {
  return { tenantCount: 0, tenantsWithProjectedLosses: 0, lossesByModule: {}, byPlan: {} }
}

function summarizeImpact(tenants: readonly ImpactTenant[]): ImpactSummary {
  const summary = emptyImpactSummary()
  for (const tenant of tenants) {
    const plan = (summary.byPlan[tenant.plan] ??= { tenants: 0, withLosses: 0, lossesByModule: {} })
    summary.tenantCount += 1
    plan.tenants += 1
    if (tenant.projectedLosses.length) {
      summary.tenantsWithProjectedLosses += 1
      plan.withLosses += 1
    }
    for (const id of tenant.projectedLosses) {
      summary.lossesByModule[id] = (summary.lossesByModule[id] ?? 0) + 1
      plan.lossesByModule[id] = (plan.lossesByModule[id] ?? 0) + 1
    }
  }
  return summary
}

function mergeImpactSummary(target: ImpactSummary, source: ImpactSummary) {
  const add = (into: Partial<Record<CommercialModuleId, number>>, from: Partial<Record<CommercialModuleId, number>>) => {
    for (const [id, count] of Object.entries(from) as Array<[CommercialModuleId, number]>) into[id] = (into[id] ?? 0) + count
  }
  target.tenantCount += source.tenantCount
  target.tenantsWithProjectedLosses += source.tenantsWithProjectedLosses
  add(target.lossesByModule, source.lossesByModule)
  for (const [code, plan] of Object.entries(source.byPlan)) {
    const into = (target.byPlan[code] ??= { tenants: 0, withLosses: 0, lossesByModule: {} })
    into.tenants += plan.tenants
    into.withLosses += plan.withLosses
    add(into.lossesByModule, plan.lossesByModule)
  }
}

type CountMap = Record<string, number>
type UsageSection = {
  windowDays: number
  notMeasured: Array<{ module: CommercialModuleId; reason: string }>
  partiallyMeasured: Array<{ module: CommercialModuleId; reason: string }>
  tenantsUsingByModule: CountMap
  tenantsUsingBySource: CountMap
  tenantsLosingUsedModules: number
  lossesInUseByModule: CountMap
  tenantsLosingDormantModules: number
  lossesInDormantUseByModule: CountMap
  tenantsLosingUnmeasuredModules: number
  lossesUnmeasuredByModule: CountMap
  byPlan: Record<string, UsagePlan>
}
type UsagePlan = {
  tenantsLosingUsedModules: number
  lossesInUseByModule: CountMap
  tenantsLosingDormantModules: number
  lossesInDormantUseByModule: CountMap
  tenantsLosingUnmeasuredModules: number
  lossesUnmeasuredByModule: CountMap
}
type FeatureAccessSection = {
  basis: 'projected_composition'
  features: Array<Pick<CriticalFeature, 'id' | 'label' | 'route' | 'area' | 'requires'>>
  tenantsWithDeniedFeatures: number
  deniedByFeature: CountMap
  byPlan: Record<string, { tenants: number; tenantsWithDeniedFeatures: number; deniedByFeature: CountMap }>
}
type ImpactExtras = { usage?: UsageSection; featureAccess?: FeatureAccessSection }

const emptyUsagePlan = (): UsagePlan => ({
  tenantsLosingUsedModules: 0,
  lossesInUseByModule: {},
  tenantsLosingDormantModules: 0,
  lossesInDormantUseByModule: {},
  tenantsLosingUnmeasuredModules: 0,
  lossesUnmeasuredByModule: {},
})

/**
 * Lote O: perda projetada sem medida. Módulo sem medida (`MODULE_USAGE_NOT_MEASURED`), ou medido em parte
 * (`MODULE_USAGE_PARTIAL`) sem registro na janela nem antes. Nunca é tratada como dormente nem como sem uso.
 */
function isUnmeasuredLoss(id: CommercialModuleId, measured: TenantUsage): boolean {
  if (id in MODULE_USAGE_NOT_MEASURED) return true
  if (!(id in MODULE_USAGE_PARTIAL)) return false
  return (measured.counts[id] ?? 0) === 0 && measured.lastUsedAt[id] == null
}

const bump = (into: CountMap, key: string, by = 1) => {
  into[key] = (into[key] ?? 0) + by
}

/** Seções R6 da página. Sem opções, devolve `{}` e a saída fica igual à anterior. */
function summarizeExtras(tenants: readonly ImpactTenant[], options: ImpactOptions): ImpactExtras {
  const extras: ImpactExtras = {}
  if (options.usage) {
    const usage: UsageSection = {
      windowDays: USAGE_WINDOW_DAYS,
      notMeasured: (Object.entries(MODULE_USAGE_NOT_MEASURED) as Array<[CommercialModuleId, string]>).map(([module, reason]) => ({ module, reason })),
      partiallyMeasured: (Object.entries(MODULE_USAGE_PARTIAL) as Array<[CommercialModuleId, string]>).map(([module, reason]) => ({ module, reason })),
      tenantsUsingByModule: {},
      tenantsUsingBySource: {},
      tenantsLosingUsedModules: 0,
      lossesInUseByModule: {},
      tenantsLosingDormantModules: 0,
      lossesInDormantUseByModule: {},
      tenantsLosingUnmeasuredModules: 0,
      lossesUnmeasuredByModule: {},
      byPlan: {},
    }
    for (const tenant of tenants) {
      for (const [id, count] of Object.entries(tenant.usage ?? {})) if (count > 0) bump(usage.tenantsUsingByModule, id)
      for (const [key, count] of Object.entries(tenant.usageBySource ?? {})) if (count > 0) bump(usage.tenantsUsingBySource, key)
      const lost = tenant.lossesInUse ?? []
      const dormant = tenant.lossesInDormantUse ?? []
      const plan = (usage.byPlan[tenant.plan] ??= emptyUsagePlan())
      if (lost.length) {
        usage.tenantsLosingUsedModules += 1
        plan.tenantsLosingUsedModules += 1
      }
      for (const id of lost) {
        bump(usage.lossesInUseByModule, id)
        bump(plan.lossesInUseByModule, id)
      }
      if (dormant.length) {
        usage.tenantsLosingDormantModules += 1
        plan.tenantsLosingDormantModules += 1
      }
      for (const id of dormant) {
        bump(usage.lossesInDormantUseByModule, id)
        bump(plan.lossesInDormantUseByModule, id)
      }
      const unmeasured = tenant.lossesUnmeasured ?? []
      if (unmeasured.length) {
        usage.tenantsLosingUnmeasuredModules += 1
        plan.tenantsLosingUnmeasuredModules += 1
      }
      for (const id of unmeasured) {
        bump(usage.lossesUnmeasuredByModule, id)
        bump(plan.lossesUnmeasuredByModule, id)
      }
    }
    extras.usage = usage
  }
  if (options.features) {
    const featureAccess: FeatureAccessSection = {
      basis: 'projected_composition',
      features: criticalFeatures().map(({ id, label, route, area, requires }) => ({ id, label, route, area, requires })),
      tenantsWithDeniedFeatures: 0,
      deniedByFeature: {},
      byPlan: {},
    }
    for (const tenant of tenants) {
      const denied = tenant.featureAccessDenied ?? []
      const plan = (featureAccess.byPlan[tenant.plan] ??= { tenants: 0, tenantsWithDeniedFeatures: 0, deniedByFeature: {} })
      plan.tenants += 1
      if (denied.length) {
        featureAccess.tenantsWithDeniedFeatures += 1
        plan.tenantsWithDeniedFeatures += 1
      }
      for (const id of denied) {
        bump(featureAccess.deniedByFeature, id)
        bump(plan.deniedByFeature, id)
      }
    }
    extras.featureAccess = featureAccess
  }
  return extras
}

function mergeCounts(into: CountMap, from: CountMap) {
  for (const [key, count] of Object.entries(from)) bump(into, key, count)
}

function mergeExtras(target: ImpactExtras, source: ImpactExtras) {
  if (target.usage && source.usage) {
    mergeCounts(target.usage.tenantsUsingByModule, source.usage.tenantsUsingByModule)
    mergeCounts(target.usage.tenantsUsingBySource, source.usage.tenantsUsingBySource)
    target.usage.tenantsLosingUsedModules += source.usage.tenantsLosingUsedModules
    mergeCounts(target.usage.lossesInUseByModule, source.usage.lossesInUseByModule)
    target.usage.tenantsLosingDormantModules += source.usage.tenantsLosingDormantModules
    mergeCounts(target.usage.lossesInDormantUseByModule, source.usage.lossesInDormantUseByModule)
    target.usage.tenantsLosingUnmeasuredModules += source.usage.tenantsLosingUnmeasuredModules
    mergeCounts(target.usage.lossesUnmeasuredByModule, source.usage.lossesUnmeasuredByModule)
    for (const [code, plan] of Object.entries(source.usage.byPlan)) {
      const into = (target.usage.byPlan[code] ??= emptyUsagePlan())
      into.tenantsLosingUsedModules += plan.tenantsLosingUsedModules
      mergeCounts(into.lossesInUseByModule, plan.lossesInUseByModule)
      into.tenantsLosingDormantModules += plan.tenantsLosingDormantModules
      mergeCounts(into.lossesInDormantUseByModule, plan.lossesInDormantUseByModule)
      into.tenantsLosingUnmeasuredModules += plan.tenantsLosingUnmeasuredModules
      mergeCounts(into.lossesUnmeasuredByModule, plan.lossesUnmeasuredByModule)
    }
  }
  if (target.featureAccess && source.featureAccess) {
    target.featureAccess.tenantsWithDeniedFeatures += source.featureAccess.tenantsWithDeniedFeatures
    mergeCounts(target.featureAccess.deniedByFeature, source.featureAccess.deniedByFeature)
    for (const [code, plan] of Object.entries(source.featureAccess.byPlan)) {
      const into = (target.featureAccess.byPlan[code] ??= { tenants: 0, tenantsWithDeniedFeatures: 0, deniedByFeature: {} })
      into.tenants += plan.tenants
      into.tenantsWithDeniedFeatures += plan.tenantsWithDeniedFeatures
      mergeCounts(into.deniedByFeature, plan.deniedByFeature)
    }
  }
}

type PolicyContext = Awaited<ReturnType<CommercialPolicyService['getContext']>>

function toEntitlementInput(
  catalog: CommercialCatalog,
  context: PolicyContext,
  snapshot: { entitlementPolicy: string; migrationKey: string; capturedAt: Date } | null,
  now: Date,
): EntitlementInput {
  return {
    catalog,
    subscription: context.subscription,
    planCode: context.planName as TraditionalPlanCode,
    planDisplayName: context.planDisplayName,
    capabilities: context.features,
    limits: context.limits,
    overrides: context.featureOverrides,
    policy: snapshot
      ? { key: snapshot.entitlementPolicy, migrationKey: snapshot.migrationKey, source: 'snapshot', capturedAt: snapshot.capturedAt }
      : null,
    now,
  }
}
