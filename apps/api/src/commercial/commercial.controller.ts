import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common'
import { Org } from '../auth/decorators/org.decorator'
import { Roles } from '../auth/decorators/roles.decorator'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { PlatformAdminGuard } from '../auth/guards/platform-admin.guard'
import { PlatformCrossTenantRead } from '../auth/guards/platform-cross-tenant-read.interceptor'
import { AllowCrossTenantParam } from '../common/guards/tenant-access.guard'
import { CommercialPolicyService, commercialUsagePeriod } from '../common/commercial/commercial-policy.service'
import { CommercialEntitlementsService } from '../common/commercial/commercial-entitlements.service'
import { SessionReadThrottle } from '../common/throttling/throttling'
import { User } from '../auth/decorators/user.decorator'
import { UpsertFeatureOverrideDto } from './dto/upsert-feature-override.dto'
import { EntitlementImpactQueryDto } from './dto/entitlement-impact-query.dto'

@UseGuards(JwtAuthGuard)
@Controller('commercial')
export class CommercialController {
  constructor(
    private readonly commercial: CommercialPolicyService,
    private readonly entitlements: CommercialEntitlementsService,
  ) {}

  /**
   * MOD-03a: direitos comerciais da própria organização, cruzados com o papel da sessão.
   * Somente leitura, sem restrição aplicada e sem a composição interna dos planos.
   */
  @Get('entitlements')
  @SessionReadThrottle()
  async getEntitlements(@Org() orgId: string, @User() user: { role?: string } | null) {
    return { ok: true, data: await this.entitlements.forTenant(orgId, user?.role) }
  }

  @Get('context')
  async getCommercialContext(@Org() orgId: string) {
    const context = await this.commercial.getContext(orgId)
    return {
      ok: true,
      data: {
        plan: {
          code: context.planName,
          name: context.planDisplayName,
        },
        subscription: {
          status: context.subscription.status,
          currentPeriodStart: context.subscription.currentPeriodStart,
          currentPeriodEnd: context.subscription.currentPeriodEnd,
        },
        limits: context.limits,
        usagePeriod: commercialUsagePeriod(),
        features: context.features,
        overrides: context.featureOverrides,
      },
    }
  }
}

// Cross-tenant surface: organization ADMINs are not platform operators.
@UseGuards(JwtAuthGuard, RolesGuard, PlatformAdminGuard)
@AllowCrossTenantParam()
@Controller('admin/commercial')
export class AdminCommercialController {
  constructor(
    private readonly commercial: CommercialPolicyService,
    private readonly entitlements: CommercialEntitlementsService,
  ) {}

  /** MOD-03a: direitos completos de uma organização, com a projeção pela composição proposta (D5). */
  @Get('tenants/:orgId/entitlements')
  @Roles('ADMIN')
  @PlatformCrossTenantRead()
  async getTenantEntitlements(@Param('orgId') orgId: string) {
    return { ok: true, data: await this.entitlements.resolveForPlatform(orgId) }
  }

  /** MOD-03a: quem perderia quais módulos se a composição proposta fosse aplicada (planejamento D4), paginado. */
  @Get('entitlements/impact')
  @Roles('ADMIN')
  @PlatformCrossTenantRead()
  async getEntitlementsImpact(@Query() query: EntitlementImpactQueryDto) {
    return { ok: true, data: await this.entitlements.projectionImpact({ limit: query.limit, cursor: query.cursor }) }
  }

  /** MOD-03a: resumo do impacto em todas as organizações (por plano e por módulo), sem lista nominal. */
  @Get('entitlements/impact/summary')
  @Roles('ADMIN')
  @PlatformCrossTenantRead()
  async getEntitlementsImpactSummary() {
    return { ok: true, data: await this.entitlements.projectionImpactSummary() }
  }

  /** Visão comercial de todas as organizações: leitura entre organizações, nunca cria assinatura. */
  @Get('tenants')
  @Roles('ADMIN')
  @PlatformCrossTenantRead()
  async getTenantsCommercialOverview() {
    return {
      ok: true,
      data: await this.commercial.getAdminTenantCommercialOverview(),
    }
  }

  @Patch('tenants/:orgId/features/:featureKey')
  @Roles('ADMIN')
  async upsertFeatureOverride(
    @Param('orgId') orgId: string,
    @Param('featureKey') featureKey: string,
    @Body() body: UpsertFeatureOverrideDto,
  ) {
    const updated = await this.commercial.upsertFeatureOverride(orgId, featureKey, body.enabled, body.reason)
    return { ok: true, data: updated }
  }
}
