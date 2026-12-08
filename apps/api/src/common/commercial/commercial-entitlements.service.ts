import { ForbiddenException, Injectable, Logger, OnApplicationBootstrap, Optional } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { ClsService } from 'nestjs-cls'
import { PLATFORM_CROSS_TENANT_READ } from '../../prisma/tenant-scope'
import { controllerRoutes } from '../../auth/permissions-inventory'
import { PrismaService } from '../../prisma/prisma.service'
import { CommercialCatalogService } from './commercial-catalog.service'
import { CommercialPolicyService } from './commercial-policy.service'
import type { CommercialCatalog, CommercialModuleId, TraditionalPlanCode } from './commercial-catalog'
import {
  AreaRoles,
  EntitlementInput,
  ResolvedEntitlements,
  buildAreaRoles,
  classifyRoutePath,
  moduleRoleAccess,
  resolveEntitlements,
} from './commercial-entitlements'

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
  ) {}

  /**
   * Escopo da requisição HTTP atual. Fora de HTTP (scripts, jobs, testes com `PrismaClient`)
   * não há escopo de organização no Prisma.
   */
  private requestScope(): { http: false } | { http: true; orgId: string | undefined; crossTenantRead: boolean } {
    if (!this.cls?.isActive() || this.cls.get('isHttpRequest') !== true) return { http: false }
    return { http: true, orgId: this.cls.get('orgId'), crossTenantRead: this.cls.get(PLATFORM_CROSS_TENANT_READ) === true }
  }

  /**
   * Leituras entre organizações exigem o contexto autorizado da plataforma
   * (`@PlatformCrossTenantRead()`). Sem ele, o Prisma prenderia as consultas à organização da
   * sessão e o relatório sairia errado em silêncio: falha fechada.
   */
  private assertCrossTenantRead() {
    const scope = this.requestScope()
    if (scope.http && !scope.crossTenantRead) {
      throw new ForbiddenException('Leitura entre organizações restrita à administração da plataforma.')
    }
  }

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
    const scope = this.requestScope()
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
    this.assertCrossTenantRead()
    return this.resolve(orgId, now)
  }

  /**
   * Visão da própria organização: o que vale agora, cruzado com o papel de quem pergunta.
   * Não expõe a projeção nem a composição interna dos planos (D5 não publicada).
   */
  async forTenant(orgId: string, role: string | null | undefined, now = new Date()) {
    const resolved = await this.resolve(orgId, now)
    return {
      enforcement: resolved.enforcement,
      policy: { key: resolved.policy.key, migrationKey: resolved.policy.migrationKey },
      subscription: resolved.subscription,
      plan: resolved.plan,
      catalogVersion: resolved.catalog.version,
      modules: resolved.modules.map((module) => {
        const access = moduleRoleAccess(module, role, this.areaRoles)
        return {
          id: module.id,
          name: module.name,
          availability: module.availability,
          routes: module.routes,
          granted: module.effective.granted,
          roleAllowed: access.role,
          allowed: access.allowed,
        }
      }),
    }
  }

  /**
   * Impacto da composição proposta (planejamento D4), uma página de organizações por vez.
   * Somente leitura e com número fixo de consultas por página (organizações, assinaturas,
   * overrides, snapshots e catálogo), qualquer que seja o tamanho da página.
   */
  async projectionImpact(options: { limit?: number; cursor?: string } = {}, now = new Date()) {
    this.assertCrossTenantRead()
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
    const tenants = await this.resolvePage(page, catalog.catalog, now)
    return {
      enforcement: { active: false as const },
      catalogVersion: catalog.catalog.version,
      page: { limit, cursor: options.cursor ?? null, nextCursor: organizations.length > limit ? page[page.length - 1].id : null },
      ...summarizeImpact(tenants),
      tenants,
    }
  }

  /**
   * Resumo do impacto em todas as organizações, sem a lista nominal: total por plano e por
   * módulo. Percorre as páginas em sequência (memória constante); só leitura.
   */
  async projectionImpactSummary(now = new Date()) {
    this.assertCrossTenantRead()
    const catalog = await this.catalog.getCurrent(now)
    const summary = emptyImpactSummary()
    let cursor: string | undefined
    for (;;) {
      const organizations = await this.prisma.organization.findMany({
        select: { id: true, name: true },
        orderBy: { id: 'asc' },
        where: cursor ? { id: { gt: cursor } } : undefined,
        take: IMPACT_MAX_PAGE,
      })
      if (!organizations.length) break
      mergeImpactSummary(summary, summarizeImpact(await this.resolvePage(organizations, catalog.catalog, now)))
      if (organizations.length < IMPACT_MAX_PAGE) break
      cursor = organizations[organizations.length - 1].id
    }
    return { enforcement: { active: false as const }, catalogVersion: catalog.catalog.version, ...summary }
  }

  private async resolvePage(organizations: ReadonlyArray<{ id: string; name: string }>, catalog: CommercialCatalog, now: Date): Promise<ImpactTenant[]> {
    if (!organizations.length) return []
    const orgIds = organizations.map((organization) => organization.id)
    const [contexts, snapshots] = await Promise.all([
      this.policy.getContextsReadOnly(orgIds),
      this.prisma.subscriptionCommercialSnapshot.findMany({
        where: { orgId: { in: orgIds } },
        orderBy: [{ orgId: 'asc' }, { capturedAt: 'desc' }],
        distinct: ['orgId'],
        select: { orgId: true, entitlementPolicy: true, migrationKey: true, capturedAt: true },
      }),
    ])
    const snapshotByOrg = new Map(snapshots.map((snapshot) => [snapshot.orgId, snapshot]))
    return organizations.map((organization) => {
      const resolved = resolveEntitlements(toEntitlementInput(catalog, contexts.get(organization.id)!, snapshotByOrg.get(organization.id) ?? null, now))
      return {
        orgId: organization.id,
        name: organization.name,
        plan: resolved.plan.code,
        policy: resolved.policy.key,
        projectedLosses: resolved.projectedLosses,
      }
    })
  }
}

export const IMPACT_DEFAULT_PAGE = 100
export const IMPACT_MAX_PAGE = 500

export function clampImpactLimit(limit: number | undefined) {
  if (!Number.isFinite(limit)) return IMPACT_DEFAULT_PAGE
  return Math.min(IMPACT_MAX_PAGE, Math.max(1, Math.trunc(limit!)))
}

type ImpactTenant = { orgId: string; name: string; plan: string; policy: string; projectedLosses: CommercialModuleId[] }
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
