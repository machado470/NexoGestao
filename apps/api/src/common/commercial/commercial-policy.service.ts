import { BadRequestException, Injectable, Optional } from '@nestjs/common'
import { ClsService } from 'nestjs-cls'
import { assertPlatformCrossTenantRead } from '../../prisma/tenant-scope'
import { PlanName, Prisma, SubscriptionStatus } from '@prisma/client'
import { PrismaService } from '../../prisma/prisma.service'
import { TenantOperationsService } from '../tenant-ops/tenant-ops.service'
import { CommercialDecision, subscriptionAccess } from './subscription-access'
import { listDefaultPlanDefinitions } from './default-plan-definitions'
export type { CommercialDecision } from './subscription-access'

export type CommercialMeterKey =
  | 'automation_executions'
  | 'message_sends'
  | 'finance_critical_actions'
  | 'configurable_automations'

export type CommercialFeatureKey =
  | 'advanced_automation'
  | 'premium_integrations'
  | 'high_limits'
  | 'priority_support'

type PlanPolicy = {
  displayName: string
  limits: Record<CommercialMeterKey, number>
  features: Record<CommercialFeatureKey, boolean>
}

export function isCommercialBlocked(
  decision: CommercialDecision | (CommercialDecision & { limit?: number; used?: number }),
): decision is Extract<CommercialDecision, { allowed: false }> & { limit?: number; used?: number } {
  return decision.allowed === false
}

@Injectable()
export class CommercialPolicyService {
  /** Fallback derivado da definição oficial dos planos (sem segunda cópia de limites ou nomes). */
  private readonly defaultPolicies = Object.fromEntries(
    listDefaultPlanDefinitions().map((definition) => [
      definition.name,
      {
        displayName: definition.displayName,
        limits: definition.limitsJson as unknown as Record<CommercialMeterKey, number>,
        features: definition.featuresJson as unknown as Record<CommercialFeatureKey, boolean>,
      },
    ]),
  ) as Record<PlanName, PlanPolicy>

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantOps: TenantOperationsService,
    @Optional() private readonly cls?: ClsService,
  ) {}

  /**
   * `readOnly` (MOD-03a): sem assinatura, usa em memória o mesmo FREE que seria criado,
   * sem gravar nada. O comportamento padrão (criar a assinatura FREE) não muda.
   */
  async getContext(orgId: string, database: Prisma.TransactionClient = this.prisma, options: { readOnly?: boolean } = {}) {
    const subscription =
      (await database.subscription.findUnique({
        where: { orgId },
        include: { plan: true },
      })) ??
      (options.readOnly
        ? await this.virtualDefaultSubscription(orgId, database)
        : await this.ensureDefaultSubscription(orgId, database))

    const overrides = await database.tenantFeatureOverride.findMany({
      where: { orgId },
    })

    return this.buildContext(subscription, overrides)
  }

  /**
   * Contextos de várias organizações com número fixo de consultas (assinaturas, overrides e,
   * se faltar assinatura, o plano FREE uma vez). Sempre somente leitura: organização sem
   * assinatura recebe o FREE em memória, como `getContext(..., { readOnly: true })`.
   */
  async getContextsReadOnly(orgIds: readonly string[], database: Prisma.TransactionClient = this.prisma) {
    const contexts = new Map<string, ReturnType<CommercialPolicyService['buildContext']>>()
    if (!orgIds.length) return contexts
    const ids = [...new Set(orgIds)]
    const [subscriptions, overrides] = await Promise.all([
      database.subscription.findMany({ where: { orgId: { in: ids } }, include: { plan: true } }),
      database.tenantFeatureOverride.findMany({ where: { orgId: { in: ids } } }),
    ])
    const subscriptionByOrg = new Map(subscriptions.map((subscription) => [subscription.orgId, subscription]))
    const overridesByOrg = new Map<string, typeof overrides>()
    for (const override of overrides) {
      const list = overridesByOrg.get(override.orgId) ?? []
      list.push(override)
      overridesByOrg.set(override.orgId, list)
    }
    const missing = ids.filter((orgId) => !subscriptionByOrg.has(orgId))
    const freePlan = missing.length ? await this.findFreePlan(database) : null
    for (const orgId of ids) {
      const subscription = subscriptionByOrg.get(orgId) ?? this.virtualSubscription(orgId, freePlan!)
      contexts.set(orgId, this.buildContext(subscription, overridesByOrg.get(orgId) ?? []))
    }
    return contexts
  }

  private buildContext(
    subscription: Prisma.SubscriptionGetPayload<{ include: { plan: true } }>,
    overrides: Prisma.TenantFeatureOverrideGetPayload<object>[],
  ) {
    const planName = subscription.plan.name
    const defaultPolicy = this.defaultPolicies[planName]

    const planLimits = this.coerceNumberRecord<CommercialMeterKey>(
      subscription.plan.limitsJson,
      defaultPolicy.limits,
    )

    const planFeatures = this.coerceBooleanRecord<CommercialFeatureKey>(
      subscription.plan.featuresJson,
      defaultPolicy.features,
    )

    const effectiveFeatures = { ...planFeatures }
    for (const item of overrides) {
      const key = item.featureKey as CommercialFeatureKey
      if (key in effectiveFeatures) {
        effectiveFeatures[key] = item.enabled
      }
    }

    return {
      subscription,
      planName,
      planDisplayName: subscription.plan.displayName || defaultPolicy.displayName,
      limits: planLimits,
      features: effectiveFeatures,
      featureOverrides: overrides,
    }
  }

  async canUseFeature(orgId: string, feature: CommercialFeatureKey): Promise<CommercialDecision> {
    return this.featureDecision(await this.getContext(orgId), feature)
  }

  /** A mesma decisão de `canUseFeature` para várias organizações, com número fixo de consultas e sem gravar nada. */
  async canUseFeatureBatch(orgIds: readonly string[], feature: CommercialFeatureKey): Promise<Map<string, CommercialDecision>> {
    const contexts = await this.getContextsReadOnly(orgIds)
    return new Map([...contexts].map(([orgId, context]) => [orgId, this.featureDecision(context, feature)]))
  }

  private featureDecision(context: ReturnType<CommercialPolicyService['buildContext']>, feature: CommercialFeatureKey): CommercialDecision {
    const access = subscriptionAccess(context.subscription)
    if (isCommercialBlocked(access)) return access

    if (!context.features[feature]) {
      if (process.env.NODE_ENV === 'development') {
        return { allowed: true }
      }
      return {
        allowed: false,
        policyType: 'commercial_block',
        reasonCode: 'feature_not_in_plan',
        reasonMessage: `Recurso indisponível no plano ${context.planDisplayName}.`,
      }
    }

    return { allowed: true }
  }

  async enforceMeter(orgId: string, meter: CommercialMeterKey, options?: { admissionOnly?: boolean }): Promise<CommercialDecision & { limit?: number; used?: number }> {
    const context = await this.getContext(orgId)
    const access = subscriptionAccess(context.subscription)
    if (isCommercialBlocked(access)) return access
    const limit = context.limits[meter]
    if (meter === 'configurable_automations' && !(this.prisma as any).automationRule?.count) return { allowed: false, policyType: 'commercial_block', reasonCode: 'commercial_meter_unavailable', reasonMessage: 'Configuração de automações indisponível nesta versão.' }
    if (options?.admissionOnly) return { allowed: true }
    const used = await this.readUsage(this.prisma, orgId, meter)

    if (used >= limit) {
      return {
        allowed: false,
        policyType: 'commercial_block',
        reasonCode: 'plan_limit_reached',
        reasonMessage: `Limite do plano ${context.planDisplayName} atingido para ${meter}.`,
        limit,
        used,
      }
    }

    return { allowed: true, limit, used }
  }

  /**
   * Visão comercial de todas as organizações (plataforma). Somente leitura: organização sem
   * assinatura aparece com o FREE em memória, **nada é criado**. Em HTTP, exige o contexto
   * autorizado da plataforma (`@PlatformCrossTenantRead()`); sem ele, o Prisma prenderia as
   * consultas à organização do operador. Número fixo de consultas, qualquer que seja o total.
   */
  async getAdminTenantCommercialOverview() {
    assertPlatformCrossTenantRead(this.cls)
    const tenants = await this.prisma.organization.findMany({
      select: { id: true, name: true, slug: true },
      orderBy: { createdAt: 'asc' },
    })
    const orgIds = tenants.map((tenant) => tenant.id)
    const [contexts, usageByOrg] = await Promise.all([
      this.getContextsReadOnly(orgIds),
      this.readUsageBatch(this.prisma, orgIds),
    ])
    const meterAvailability = { configurable_automations: Boolean((this.prisma as any).automationRule?.count) }
    const usagePeriod = commercialUsagePeriod()

    const items = tenants.map((tenant) => {
      const context = contexts.get(tenant.id)!
      const usage = usageByOrg.get(tenant.id)!

      const nearLimit = Object.entries(context.limits).some(([key, value]) => {
        const current = usage[key as CommercialMeterKey] ?? 0
        return Number(value) > 0 && current / Number(value) >= 0.8
      })

      const commerciallyBlocked = !subscriptionAccess(context.subscription).allowed

      return {
        tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
        subscription: {
          status: context.subscription.status,
          currentPeriodStart: context.subscription.currentPeriodStart,
          currentPeriodEnd: context.subscription.currentPeriodEnd,
          plan: context.planDisplayName,
          planCode: context.planName,
        },
        limits: context.limits,
        usage,
        features: context.features,
        nearLimit,
        commerciallyBlocked,
        usagePeriod,
        meterAvailability,
      }
    })

    return {
      tenantCount: items.length,
      nearLimitTenants: items.filter((item) => item.nearLimit).length,
      blockedTenants: items.filter((item) => item.commerciallyBlocked).length,
      tenants: items,
    }
  }

  /**
   * Mesmo consumo de `readUsage`, para várias organizações de uma vez (uma consulta por fonte,
   * agrupada por organização). Organizações sem registros ficam com zero.
   */
  private async readUsageBatch(database: Prisma.TransactionClient, orgIds: readonly string[]): Promise<Map<string, Record<CommercialMeterKey, number>>> {
    const usage = new Map<string, Record<CommercialMeterKey, number>>(
      orgIds.map((orgId) => [orgId, { automation_executions: 0, message_sends: 0, finance_critical_actions: 0, configurable_automations: 0 }]),
    )
    if (!orgIds.length) return usage
    const period = commercialUsagePeriod(), createdAt = { gte: period.start, lt: period.end }
    const orgId = { in: [...orgIds] }
    const add = (meter: CommercialMeterKey, rows: Array<{ orgId: string; _count: { _all: number } }>) => {
      for (const row of rows) {
        const current = usage.get(row.orgId)
        if (current) current[meter] += row._count._all
      }
    }
    const db = database as any
    const [messages, charges, payments, executionEvents, automationExecutions, automationRules] = await Promise.all([
      db.whatsAppMessage.groupBy({ by: ['orgId'], where: { orgId, direction: 'OUTBOUND', createdAt }, _count: { _all: true } }),
      db.charge.groupBy({ by: ['orgId'], where: { orgId, createdAt }, _count: { _all: true } }),
      db.payment.groupBy({ by: ['orgId'], where: { orgId, createdAt, OR: [{ externalRef: null }, { NOT: { externalRef: { startsWith: 'stripe:' } } }] }, _count: { _all: true } }),
      db.timelineEvent.groupBy({ by: ['orgId'], where: { orgId, action: 'EXECUTION_EVENT', createdAt, metadata: { path: ['eventType'], equals: 'EXECUTION_STARTED' } }, _count: { _all: true } }),
      db.automationExecution?.groupBy ? db.automationExecution.groupBy({ by: ['orgId'], where: { orgId, createdAt }, _count: { _all: true } }) : [],
      db.automationRule?.groupBy ? db.automationRule.groupBy({ by: ['orgId'], where: { orgId }, _count: { _all: true } }) : [],
    ])
    add('message_sends', messages)
    add('finance_critical_actions', charges)
    add('finance_critical_actions', payments)
    add('automation_executions', executionEvents)
    add('automation_executions', automationExecutions)
    add('configurable_automations', automationRules)
    return usage
  }

  async upsertFeatureOverride(
    orgId: string,
    featureKey: string,
    enabled: boolean,
    reason?: string,
  ) {
    return this.prisma.tenantFeatureOverride.upsert({
      where: {
        orgId_featureKey: {
          orgId,
          featureKey,
        },
      },
      update: {
        enabled,
        reason: reason?.trim() || null,
      },
      create: {
        orgId,
        featureKey,
        enabled,
        reason: reason?.trim() || null,
      },
    })
  }

  async lockMeterInTransaction(tx: Prisma.TransactionClient, orgId: string, meter: CommercialMeterKey) {
    // One tenant/meter lock across periods also serializes operations crossing midnight.
    await tx.$queryRaw`SELECT 1::int AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${`commercial:v1:${orgId}:${meter}`}, 0))`
  }

  async assertMeterInTransaction(tx: Prisma.TransactionClient, orgId: string, meter: CommercialMeterKey) {
    await this.lockMeterInTransaction(tx, orgId, meter)
    const context = await this.getContext(orgId, tx)
    const access = subscriptionAccess(context.subscription)
    if (isCommercialBlocked(access)) throw new BadRequestException({ message: access.reasonMessage, reasonCode: access.reasonCode, policyType: access.policyType })
    if (meter === 'configurable_automations' && !(tx as any).automationRule?.count) throw new BadRequestException({ message: 'Configuração de automações indisponível nesta versão.', reasonCode: 'commercial_meter_unavailable' })
    const used = await this.readUsage(tx, orgId, meter), limit = context.limits[meter]
    if (used >= limit) throw new BadRequestException({ message: `Limite do plano ${context.planDisplayName} atingido.`, reasonCode: 'plan_limit_reached', policyType: 'commercial_block', used, limit })
    return { used, limit, period: commercialUsagePeriod() }
  }

  private async readUsage(database: Prisma.TransactionClient, orgId: string, meter: CommercialMeterKey): Promise<number> {
    const period = commercialUsagePeriod(), createdAt = { gte: period.start, lt: period.end }
    switch (meter) {
      case 'message_sends': return database.whatsAppMessage.count({ where: { orgId, direction: 'OUTBOUND', createdAt } })
      case 'finance_critical_actions': {
        const [charges, payments] = await Promise.all([
          database.charge.count({ where: { orgId, createdAt } }),
          database.payment.count({ where: { orgId, createdAt, OR: [{ externalRef: null }, { NOT: { externalRef: { startsWith: 'stripe:' } } }] } }),
        ])
        return charges + payments
      }
      case 'automation_executions': {
        const started = await database.timelineEvent.count({ where: { orgId, action: 'EXECUTION_EVENT', createdAt, metadata: { path: ['eventType'], equals: 'EXECUTION_STARTED' } } })
        return started + ((database as any).automationExecution?.count ? await (database as any).automationExecution.count({ where: { orgId, createdAt } }) : 0)
      }
      case 'configurable_automations': return (database as any).automationRule?.count ? (database as any).automationRule.count({ where: { orgId } }) : 0
    }
  }

  private coerceNumberRecord<T extends string>(value: unknown, fallback: Record<T, number>) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ...fallback }
    }

    const payload = value as Record<string, unknown>
    const output: Record<string, number> = { ...fallback }

    for (const key of Object.keys(fallback)) {
      if (typeof payload[key] === 'number' && Number.isSafeInteger(payload[key]) && Number(payload[key]) >= 0) {
        output[key] = payload[key] as number
      }
    }

    return output as Record<T, number>
  }

  private coerceBooleanRecord<T extends string>(value: unknown, fallback: Record<T, boolean>) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ...fallback }
    }

    const payload = value as Record<string, unknown>
    const output: Record<string, boolean> = { ...fallback }

    for (const key of Object.keys(fallback)) {
      if (typeof payload[key] === 'boolean') {
        output[key] = payload[key] as boolean
      }
    }

    return output as Record<T, boolean>
  }

  private async findFreePlan(database: Prisma.TransactionClient) {
    const freePlan = await database.plan.findUnique({ where: { name: PlanName.FREE } })
    if (!freePlan) {
      throw new Error('Plano FREE não encontrado. Inicialização de planos é obrigatória.')
    }
    return freePlan
  }

  private async virtualDefaultSubscription(orgId: string, database: Prisma.TransactionClient) {
    return this.virtualSubscription(orgId, await this.findFreePlan(database))
  }

  private virtualSubscription(orgId: string, freePlan: Prisma.PlanGetPayload<object>) {
    const now = new Date()
    const periodEnd = new Date(now)
    periodEnd.setMonth(periodEnd.getMonth() + 1)
    // Mesmo formato de `Subscription & { plan }`; `id` vazio sinaliza que não existe no banco.
    const virtual: Prisma.SubscriptionGetPayload<{ include: { plan: true } }> = {
      id: '',
      orgId,
      planId: freePlan.id,
      status: SubscriptionStatus.ACTIVE,
      billingProvider: null,
      billingCustomerRef: null,
      billingExternalRef: null,
      billingProviderEventAt: null,
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      canceledAt: null,
      createdAt: now,
      plan: freePlan,
    }
    return virtual
  }

  private async ensureDefaultSubscription(orgId: string, database: Prisma.TransactionClient) {
    const freePlan = await database.plan.findUnique({ where: { name: PlanName.FREE } })
    if (!freePlan) {
      throw new Error('Plano FREE não encontrado. Inicialização de planos é obrigatória.')
    }

    const now = new Date()
    const periodEnd = new Date(now)
    periodEnd.setMonth(periodEnd.getMonth() + 1)

    try {
      return await database.subscription.upsert({
        where: { orgId }, update: {},
        create: {
          orgId,
          planId: freePlan.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
        include: { plan: true },
      })
    } catch (error) {
      // F2 · Lote 12: várias pessoas abrindo o sistema ao mesmo tempo numa empresa ainda sem assinatura criavam a
      // FREE em paralelo; a segunda gravação violava a chave única e a leitura respondia 500. Fora de transação,
      // a assinatura que venceu é relida (dentro de uma transação o erro segue, porque ela já foi abortada).
      if ((error as { code?: string })?.code === 'P2002' && database === (this.prisma as unknown)) {
        const winner = await database.subscription.findUnique({ where: { orgId }, include: { plan: true } })
        if (winner) return winner
      }
      throw error
    }
  }
}

/** Consumption is monthly by UTC calendar, independent of provider invoice/proration dates. */
export function commercialUsagePeriod(now = new Date()) {
  return { start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)), timezone: 'UTC' as const }
}
