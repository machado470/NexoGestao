import { Injectable, Logger, OnApplicationBootstrap, Optional } from '@nestjs/common'
import { DiscoveryService } from '@nestjs/core'
import { controllerRoutes } from '../../auth/permissions-inventory'
import { PrismaService } from '../../prisma/prisma.service'
import { CommercialCatalogService } from './commercial-catalog.service'
import { CommercialPolicyService } from './commercial-policy.service'
import type { CommercialModuleId, TraditionalPlanCode } from './commercial-catalog'
import {
  AreaRoles,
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
  registerRoutes(routes: ReadonlyArray<{ path: string; roles: readonly string[]; route?: string }>) {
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
    const [context, current, snapshot] = await Promise.all([
      this.policy.getContext(orgId, undefined, { readOnly: true }),
      this.catalog.getCurrent(now),
      this.prisma.subscriptionCommercialSnapshot.findFirst({
        where: { orgId },
        orderBy: { capturedAt: 'desc' },
        select: { entitlementPolicy: true, migrationKey: true, capturedAt: true },
      }),
    ])
    return resolveEntitlements({
      catalog: current.catalog,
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
    })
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
          granted: module.effective.granted,
          roleAllowed: access.role,
          allowed: access.allowed,
        }
      }),
    }
  }

  /** Impacto da composição proposta em todas as organizações: quem perderia o quê (planejamento D4). Somente leitura. */
  async projectionImpact(now = new Date()) {
    const organizations = await this.prisma.organization.findMany({ select: { id: true, name: true }, orderBy: { createdAt: 'asc' } })
    const tenants = []
    const lossesByModule: Partial<Record<CommercialModuleId, number>> = {}
    for (const organization of organizations) {
      const resolved = await this.resolve(organization.id, now)
      for (const id of resolved.projectedLosses) lossesByModule[id] = (lossesByModule[id] ?? 0) + 1
      tenants.push({
        orgId: organization.id,
        name: organization.name,
        plan: resolved.plan.code,
        policy: resolved.policy.key,
        projectedLosses: resolved.projectedLosses,
      })
    }
    return {
      enforcement: { active: false },
      tenantCount: tenants.length,
      tenantsWithProjectedLosses: tenants.filter((tenant) => tenant.projectedLosses.length).length,
      lossesByModule,
      tenants,
    }
  }
}
