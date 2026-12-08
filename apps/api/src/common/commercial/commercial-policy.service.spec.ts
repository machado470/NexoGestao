import { PlanName, SubscriptionStatus } from '@prisma/client'
import { CommercialPolicyService } from './commercial-policy.service'
import { TenantOperationsService } from '../tenant-ops/tenant-ops.service'

describe('CommercialPolicyService', () => {
  const baseNow = new Date('2026-04-10T00:00:00.000Z')

  function makeService(params?: {
    status?: SubscriptionStatus
    featuresJson?: Record<string, boolean>
    overrides?: Array<{ featureKey: string; enabled: boolean }>
  }) {
    const tenantOps = new TenantOperationsService()
    tenantOps.increment('org-1', 'automation_execution', 210)

    const prisma = {
      timelineEvent: { count: jest.fn().mockResolvedValue(210) },
      whatsAppMessage: { count: jest.fn().mockResolvedValue(0) },
      charge: { count: jest.fn().mockResolvedValue(0) },
      payment: { count: jest.fn().mockResolvedValue(0) },
      subscription: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'sub-1',
          orgId: 'org-1',
          status: params?.status ?? SubscriptionStatus.ACTIVE,
          currentPeriodStart: new Date(baseNow.getTime() - 86_400_000),
          currentPeriodEnd: new Date(baseNow.getTime() + 86_400_000),
          plan: {
            id: 'plan-1',
            name: PlanName.FREE,
            displayName: 'Free',
            limitsJson: {
              automation_executions: 200,
              message_sends: 300,
              finance_critical_actions: 100,
              configurable_automations: 3,
            },
            featuresJson: params?.featuresJson ?? {
              advanced_automation: false,
              premium_integrations: false,
              high_limits: false,
              priority_support: false,
            },
          },
        }),
        create: jest.fn(),
      },
      plan: {
        findUnique: jest.fn(),
      },
      tenantFeatureOverride: {
        findMany: jest.fn().mockResolvedValue(params?.overrides ?? []),
        upsert: jest.fn(),
      },
      organization: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    }

    const service = new CommercialPolicyService(prisma as any, tenantOps)
    return { service, prisma, tenantOps }
  }

  it('aplica bloqueio comercial por limite de plano sem confundir com throttling técnico', async () => {
    const { service } = makeService()
    const decision = await service.enforceMeter('org-1', 'automation_executions')

    expect(decision.allowed).toBe(false)
    if (!decision.allowed && 'reasonCode' in decision) {
      expect(decision.reasonCode).toBe('plan_limit_reached')
      expect(decision.policyType).toBe('commercial_block')
    }
  })

  it('respeita override por tenant em feature flag no backend', async () => {
    const { service } = makeService({
      overrides: [{ featureKey: 'advanced_automation', enabled: true }],
    })

    const decision = await service.canUseFeature('org-1', 'advanced_automation')
    expect(decision.allowed).toBe(true)
  })

  it('bloqueia tenant suspenso para capacidade premium', async () => {
    const { service } = makeService({ status: SubscriptionStatus.SUSPENDED })
    const decision = await service.canUseFeature('org-1', 'advanced_automation')

    expect(decision.allowed).toBe(false)
    if (!decision.allowed && 'reasonCode' in decision) {
      expect(decision.reasonCode).toBe('tenant_subscription_suspended')
    }
  })
})

describe('CommercialPolicyService.getContext — modo somente leitura (MOD-03a)', () => {
  const freePlan = { id: 'plan-free', name: PlanName.FREE, displayName: 'Free', priceCents: 0, limitsJson: null, featuresJson: null }
  const prisma = () => ({
    subscription: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
    plan: { findUnique: jest.fn().mockResolvedValue(freePlan) },
    tenantFeatureOverride: { findMany: jest.fn().mockResolvedValue([]) },
  })

  it('sem assinatura, resolve o FREE em memória e não grava nada', async () => {
    const db = prisma()
    const context = await new CommercialPolicyService(db as any, new TenantOperationsService()).getContext('org-x', undefined, { readOnly: true })
    expect(db.subscription.upsert).not.toHaveBeenCalled()
    expect(context.planName).toBe(PlanName.FREE)
    expect(context.subscription).toMatchObject({ id: '', orgId: 'org-x', status: SubscriptionStatus.ACTIVE })
  })

  it('o comportamento padrão continua criando a assinatura FREE (compatibilidade)', async () => {
    const db = prisma()
    db.subscription.upsert.mockResolvedValue({ id: 'sub-new', orgId: 'org-x', status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date(), plan: freePlan })
    await new CommercialPolicyService(db as any, new TenantOperationsService()).getContext('org-x')
    expect(db.subscription.upsert).toHaveBeenCalledTimes(1)
  })
})

describe('CommercialPolicyService.getContextsReadOnly — contexto em lote (MOD-03a, relatório de impacto)', () => {
  const freePlan = { id: 'plan-free', name: PlanName.FREE, displayName: 'Free', priceCents: 0, limitsJson: null, featuresJson: null }
  const proPlan = { id: 'plan-pro', name: PlanName.PRO, displayName: 'Pro', priceCents: 19900, limitsJson: null, featuresJson: null }
  const prisma = () => ({
    subscription: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ id: 'sub-a', orgId: 'a', status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date('2099-01-01'), plan: proPlan }]),
    },
    plan: { findUnique: jest.fn().mockResolvedValue(freePlan) },
    tenantFeatureOverride: {
      findMany: jest.fn().mockResolvedValue([
        { orgId: 'a', featureKey: 'advanced_automation', enabled: false },
        { orgId: 'b', featureKey: 'module:financeiro', enabled: true },
      ]),
    },
  })

  it('mesmo resultado de getContext(readOnly) com consultas fixas e sem gravar', async () => {
    const db = prisma()
    const service = new CommercialPolicyService(db as any, new TenantOperationsService())
    const contexts = await service.getContextsReadOnly(['a', 'b', 'a'])
    expect(db.subscription.findMany).toHaveBeenCalledTimes(1)
    expect(db.tenantFeatureOverride.findMany).toHaveBeenCalledTimes(1)
    expect(db.plan.findUnique).toHaveBeenCalledTimes(1)
    expect(db.subscription.findUnique).not.toHaveBeenCalled()
    expect(db.subscription.upsert).not.toHaveBeenCalled()
    expect(contexts.get('a')).toMatchObject({ planName: PlanName.PRO, features: expect.objectContaining({ advanced_automation: false }) })
    expect(contexts.get('a')!.featureOverrides).toHaveLength(1)
    expect(contexts.get('b')).toMatchObject({ planName: PlanName.FREE, subscription: { id: '', orgId: 'b' } })
    expect(contexts.get('b')!.featureOverrides).toEqual([{ orgId: 'b', featureKey: 'module:financeiro', enabled: true }])
  })

  it('não consulta o plano FREE quando todas têm assinatura; lista vazia não consulta nada', async () => {
    const db = prisma()
    const service = new CommercialPolicyService(db as any, new TenantOperationsService())
    await service.getContextsReadOnly(['a'])
    expect(db.plan.findUnique).not.toHaveBeenCalled()
    expect((await service.getContextsReadOnly([])).size).toBe(0)
    expect(db.subscription.findMany).toHaveBeenCalledTimes(1)
  })
})

describe('CommercialPolicyService.getAdminTenantCommercialOverview — leitura da plataforma (isolamento multi-tenant)', () => {
  const freePlan = { id: 'plan-free', name: PlanName.FREE, displayName: 'Free', priceCents: 0, limitsJson: null, featuresJson: null }
  const proPlan = { id: 'plan-pro', name: PlanName.PRO, displayName: 'Pro', priceCents: 19900, limitsJson: null, featuresJson: null }
  const db = (n: number) => {
    const orgs = Array.from({ length: n }, (_, i) => ({ id: `org-${i}`, name: `Org ${i}`, slug: `org-${i}` }))
    const groupBy = (rows: Array<{ orgId: string; _count: { _all: number } }> = []) => jest.fn().mockResolvedValue(rows)
    return {
      organization: { findMany: jest.fn().mockResolvedValue(orgs) },
      subscription: {
        findUnique: jest.fn(),
        upsert: jest.fn(),
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{ id: 'sub-0', orgId: 'org-0', status: SubscriptionStatus.ACTIVE, currentPeriodStart: new Date(), currentPeriodEnd: new Date('2099-01-01'), plan: proPlan }]),
      },
      plan: { findUnique: jest.fn().mockResolvedValue(freePlan) },
      tenantFeatureOverride: { findMany: jest.fn().mockResolvedValue([]) },
      whatsAppMessage: { count: jest.fn(), groupBy: groupBy([{ orgId: 'org-1', _count: { _all: 3 } }]) },
      charge: { count: jest.fn(), groupBy: groupBy([{ orgId: 'org-1', _count: { _all: 2 } }]) },
      payment: { count: jest.fn(), groupBy: groupBy([{ orgId: 'org-1', _count: { _all: 1 } }]) },
      timelineEvent: { count: jest.fn(), groupBy: groupBy() },
    }
  }
  const httpCls = (values: Record<string, unknown>) => ({ isActive: () => true, get: (key: string) => values[key] }) as any

  it('em requisição HTTP sem o contexto da plataforma, falha fechada sem consultar nada', async () => {
    const database = db(2)
    const service = new CommercialPolicyService(database as any, new TenantOperationsService(), httpCls({ isHttpRequest: true, orgId: 'org-0' }))
    await expect(service.getAdminTenantCommercialOverview()).rejects.toThrow('Leitura entre organizações')
    expect(database.organization.findMany).not.toHaveBeenCalled()
  })

  it('nunca cria assinatura: sem assinatura, FREE em memória', async () => {
    const database = db(3)
    const service = new CommercialPolicyService(database as any, new TenantOperationsService(), httpCls({ isHttpRequest: true, orgId: 'org-0', platformCrossTenantRead: true }))
    const overview = await service.getAdminTenantCommercialOverview()
    expect(database.subscription.upsert).not.toHaveBeenCalled()
    expect(database.subscription.create).not.toHaveBeenCalled()
    expect(overview.tenants.map((t) => t.subscription.planCode)).toEqual([PlanName.PRO, PlanName.FREE, PlanName.FREE])
    expect(overview.tenants[1].usage).toEqual({ automation_executions: 0, message_sends: 3, finance_critical_actions: 3, configurable_automations: 0 })
    expect(overview.tenants[2].usage).toEqual({ automation_executions: 0, message_sends: 0, finance_critical_actions: 0, configurable_automations: 0 })
  })

  it('número fixo de consultas, qualquer que seja o número de organizações', async () => {
    const calls = async (n: number) => {
      const database = db(n)
      await new CommercialPolicyService(database as any, new TenantOperationsService()).getAdminTenantCommercialOverview()
      return {
        perOrg: database.subscription.findUnique.mock.calls.length + database.whatsAppMessage.count.mock.calls.length + database.charge.count.mock.calls.length,
        subscriptions: database.subscription.findMany.mock.calls.length,
        overrides: database.tenantFeatureOverride.findMany.mock.calls.length,
        messages: database.whatsAppMessage.groupBy.mock.calls.length,
      }
    }
    const expected = { perOrg: 0, subscriptions: 1, overrides: 1, messages: 1 }
    expect(await calls(2)).toEqual(expected)
    expect(await calls(300)).toEqual(expected)
  })
})
