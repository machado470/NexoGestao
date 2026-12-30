import { SubscriptionStatus } from '@prisma/client'
import { getCommercialCatalog } from './commercial-catalog'
import {
  COMMERCIAL_AREA_RULES,
  COMMERCIAL_ENTITLEMENTS_ENFORCED,
  EntitlementInput,
  LEGACY_FULL_ACCESS,
  buildAreaRoles,
  classifyRoutePath,
  classifyRoutePathWith,
  commercialGuardApplies,
  GV1_RULE_PREFIXES,
  FI1_RULE_PREFIXES,
  CO1_RULE_PREFIXES,
  COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS,
  commercialExtraRequirements,
  moduleRoleAccess,
  resolveEntitlements,
} from './commercial-entitlements'

const catalog = getCommercialCatalog()
const now = new Date('2026-12-08T12:00:00Z')
const active = { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: new Date('2027-01-08T12:00:00Z') }
const input = (overrides: Partial<EntitlementInput> = {}): EntitlementInput => ({
  catalog,
  subscription: active,
  planCode: 'FREE',
  planDisplayName: 'Free',
  capabilities: { advanced_automation: false },
  limits: { message_sends: 300 },
  overrides: [],
  policy: { key: LEGACY_FULL_ACCESS, migrationKey: 'MOD-02b/2026-12-07', source: 'snapshot', capturedAt: now },
  now,
  ...overrides,
})
const byId = (result: ReturnType<typeof resolveEntitlements>) => Object.fromEntries(result.modules.map((m) => [m.id, m]))

describe('MOD-03a: classificação das rotas por área comercial', () => {
  it('o prefixo mais específico vence dentro de /commerce', () => {
    expect(classifyRoutePath('/commerce/pos/sessions/:id/close')).toBe('vendas_pdv')
    expect(classifyRoutePath('/commerce/sales-orders')).toBe('vendas_pdv')
    expect(classifyRoutePath('/commerce/shipping/shipments/:id')).toBe('vendas_pdv')
    expect(classifyRoutePath('/commerce/purchase-orders/:id/receive')).toBe('compras_fornecedores')
    expect(classifyRoutePath('/commerce/fiscal-drafts')).toBe('gestao_fiscal')
    expect(classifyRoutePath('/commerce/insights')).toBe('inteligencia_empresarial')
    expect(classifyRoutePath('/commerce/sales-indicators/orders/:id')).toBe('inteligencia_empresarial')
    expect(classifyRoutePath('/commerce/health')).toBe('core')
    expect(classifyRoutePath('/commerce/products/:id')).toBe('estoque_produtos')
    expect(classifyRoutePath('/commerce/stock-counts')).toBe('estoque_produtos')
  })

  it('segue D1 (clientes no Core) e as áreas da auditoria MOD-01', () => {
    expect(classifyRoutePath('/customers/:id')).toBe('core')
    expect(classifyRoutePath('/service-quotes')).toBe('comercial_crm')
    expect(classifyRoutePath('/service-orders/:id/checklist')).toBe('gestao_servicos')
    expect(classifyRoutePath('/finance/ledger/entries')).toBe('financeiro')
    expect(classifyRoutePath('/people')).toBe('gestao_equipe')
    expect(classifyRoutePath('/governance/runs')).toBe('governanca_avancada')
    expect(classifyRoutePath('/whatsapp/conversations')).toBe('whatsapp')
  })

  it('não confunde prefixos parecidos e normaliza barras e query string', () => {
    expect(classifyRoutePath('/payments-history')).toBeNull()
    expect(classifyRoutePath('finance/')).toBe('financeiro')
    expect(classifyRoutePath('/me?x=1')).toBe('core')
    expect(classifyRoutePath('')).toBeNull()
  })

  it('toda área de regra é Core ou um módulo do catálogo', () => {
    const modules = new Set<string>(catalog.modules.map((m) => m.id))
    expect(COMMERCIAL_AREA_RULES.filter((rule) => rule.area !== 'core' && !modules.has(rule.area))).toEqual([])
  })
})

describe('MOD-03a: resolução de direitos', () => {
  it('nada é aplicado: o interruptor está desligado e a resolução declara modo inativo', () => {
    expect(COMMERCIAL_ENTITLEMENTS_ENFORCED).toBe(false)
    expect(resolveEntitlements(input()).enforcement).toEqual({ active: false, mode: 'inactive' })
  })

  it.each(['FREE', 'STARTER', 'PRO', 'BUSINESS'] as const)('política legada preserva todo módulo existente no plano %s', (planCode) => {
    const modules = byId(resolveEntitlements(input({ planCode })))
    for (const module of catalog.modules) {
      if (module.availability === 'unavailable') {
        expect(modules[module.id].effective).toEqual({ granted: false, source: 'unavailable' })
      } else {
        expect(modules[module.id].effective).toEqual({ granted: true, source: 'legacy_full_access' })
      }
    }
  })

  it('projeção segue a composição proposta e marca o que seria perdido, sem afetar o efetivo', () => {
    const result = resolveEntitlements(input({ planCode: 'FREE' }))
    const modules = byId(result)
    expect(modules.comercial_crm.projected).toEqual({ granted: true, source: 'plan_composition' })
    expect(modules.financeiro.projected).toEqual({ granted: false, source: 'not_in_plan' })
    expect(modules.financeiro.effective.granted).toBe(true)
    expect(result.projectedLosses).toEqual(expect.arrayContaining(['financeiro', 'estoque_produtos', 'whatsapp']))
    expect(result.projectedLosses).not.toContain('comercial_crm')
    expect(result.projectedLosses).not.toContain('ecommerce') // indisponível: nada a perder
    expect(result.catalog).toEqual({ version: catalog.version, compositionValidated: false })
  })

  it('BUSINESS na composição proposta não perde nenhum módulo existente', () => {
    expect(resolveEntitlements(input({ planCode: 'BUSINESS' })).projectedLosses).toEqual([])
  })

  it('overrides de módulo mexem só na projeção e trazem as dependências obrigatórias', () => {
    const result = resolveEntitlements(input({
      planCode: 'FREE',
      overrides: [
        { featureKey: 'module:compras_fornecedores', enabled: true },
        { featureKey: 'module:comercial_crm', enabled: false },
        { featureKey: 'module:inexistente', enabled: true },
        { featureKey: 'advanced_automation', enabled: true },
      ],
    }))
    const modules = byId(result)
    expect(modules.compras_fornecedores.projected).toEqual({ granted: true, source: 'override' })
    expect(modules.estoque_produtos.projected).toEqual({ granted: true, source: 'dependency' })
    expect(modules.comercial_crm.projected).toEqual({ granted: false, source: 'override_revoked' })
    // Compatibilidade: override negativo não retira acesso enquanto a política for legada.
    expect(modules.comercial_crm.effective).toEqual({ granted: true, source: 'legacy_full_access' })
    expect(modules.comercial_crm.override).toBe(false)
    expect(result.modules.some((m) => (m.id as string) === 'inexistente')).toBe(false)
  })

  it('dependências transitivas entram na projeção (governança exige equipe)', () => {
    const modules = byId(resolveEntitlements(input({ planCode: 'FREE', overrides: [{ featureKey: 'module:governanca_avancada', enabled: true }] })))
    expect(modules.gestao_equipe.projected).toEqual({ granted: true, source: 'dependency' })
  })

  it('sem snapshot, usa a política padrão legada; política desconhecida não bloqueia', () => {
    const fallback = resolveEntitlements(input({ policy: null }))
    expect(fallback.policy).toMatchObject({ key: LEGACY_FULL_ACCESS, source: 'default', supported: true })
    const unknown = resolveEntitlements(input({ policy: { key: 'MODULAR_V3', migrationKey: 'futuro', source: 'snapshot' } }))
    expect(unknown.policy.supported).toBe(false)
    expect(unknown.modules.filter((m) => m.availability !== 'unavailable').every((m) => m.effective.granted)).toBe(true)
  })

  it('a admissão da assinatura reaproveita subscriptionAccess, sem mudar os módulos', () => {
    const pastDue = resolveEntitlements(input({ subscription: { ...active, status: SubscriptionStatus.PAST_DUE } }))
    expect(pastDue.subscription.admission).toMatchObject({ allowed: false, reasonCode: 'tenant_subscription_past_due' })
    const expiredTrial = resolveEntitlements(input({ subscription: { status: SubscriptionStatus.TRIALING, currentPeriodEnd: new Date('2026-12-01T00:00:00Z') } }))
    expect(expiredTrial.subscription.admission).toMatchObject({ allowed: false, reasonCode: 'tenant_trial_expired' })
    expect(resolveEntitlements(input()).subscription.admission).toEqual({ allowed: true })
    expect(byId(pastDue).financeiro.effective.granted).toBe(true)
  })

  it('capacidades e limites do plano vêm do contexto comercial existente, copiados', () => {
    const capabilities = { advanced_automation: true }
    const result = resolveEntitlements(input({ capabilities, planCode: 'PRO', planDisplayName: 'Pro' }))
    expect(result.plan).toEqual({ code: 'PRO', name: 'Pro', capabilities: { advanced_automation: true }, limits: { message_sends: 300 } })
    result.plan.capabilities.advanced_automation = false
    expect(capabilities.advanced_automation).toBe(true)
  })

  it('é determinística', () => {
    expect(resolveEntitlements(input())).toEqual(resolveEntitlements(input()))
  })
})

describe('MOD-03a: direito comercial ∩ papel', () => {
  const areaRoles = buildAreaRoles([
    { path: '/finance/operational-queue', roles: ['ADMIN', 'MANAGER'] }, // Financeiro (antes da FI-1 o exemplo era /finance/charges)
    { path: '/finance/overview', roles: ['ADMIN'] },
    { path: '/service-orders', roles: [] },
    { path: '/desconhecida', roles: ['ADMIN'] },
  ])

  it('lê os papéis das rotas de cada área; rota sem @Roles vale para todo papel autenticado', () => {
    expect([...areaRoles.get('financeiro')!.roles].sort()).toEqual(['ADMIN', 'MANAGER'])
    expect(areaRoles.get('gestao_servicos')!.anyRole).toBe(true)
    expect(areaRoles.has('core')).toBe(false)
  })

  it('combina o direito comercial com o papel', () => {
    const granted = { id: 'financeiro' as const, effective: { granted: true, source: 'legacy_full_access' as const } }
    expect(moduleRoleAccess(granted, 'MANAGER', areaRoles)).toEqual({ commercial: true, role: true, allowed: true })
    expect(moduleRoleAccess(granted, 'STAFF', areaRoles)).toEqual({ commercial: true, role: false, allowed: false })
    expect(moduleRoleAccess(granted, null, areaRoles).allowed).toBe(false)
    const notGranted = { id: 'gestao_servicos' as const, effective: { granted: false, source: 'unavailable' as const } }
    expect(moduleRoleAccess(notGranted, 'STAFF', areaRoles)).toEqual({ commercial: false, role: true, allowed: false })
    expect(moduleRoleAccess({ id: 'whatsapp', effective: granted.effective }, 'ADMIN', areaRoles).role).toBe(false)
  })

  it('rota sem @Roles não libera CONTRACTOR (regra do JwtAuthGuard); CONTRACTOR listado explicitamente libera', () => {
    const services = { id: 'gestao_servicos' as const, effective: { granted: true, source: 'legacy_full_access' as const } }
    expect(moduleRoleAccess(services, 'CONTRACTOR', areaRoles).role).toBe(false)
    expect(moduleRoleAccess(services, 'VIEWER', areaRoles).role).toBe(true)
    const withContractor = buildAreaRoles([{ path: '/service-orders/:id', roles: ['CONTRACTOR', 'STAFF'] }])
    expect(moduleRoleAccess(services, 'CONTRACTOR', withContractor).role).toBe(true)
  })
})

describe('A7: rotas sem sessão nunca recebem guarda de módulo (commercialGuardApplies)', () => {
  it('rota sem sessão nunca é elegível, mesmo caindo em área de módulo', () => {
    for (const path of ['/payments/webhook/stripe', '/quote-approval/respond', '/service-acceptance/view', '/whatsapp/webhook']) {
      const decision = commercialGuardApplies({ path, authenticated: false })
      expect(decision.applies).toBe(false)
      expect(decision.reason).toBe('unauthenticated')
      expect(decision.area).not.toBe('core')
    }
  })

  it('rota sem sessão do Core também é recusada pelo motivo de autenticação', () => {
    expect(commercialGuardApplies({ path: '/auth/login', authenticated: false })).toEqual({ applies: false, area: 'core', reason: 'unauthenticated' })
  })

  it('rota autenticada do Core nunca é elegível', () => {
    for (const path of ['/me', '/customers/1', '/admin/commercial/catalog', '/dashboard/kpis', '/billing/plans']) {
      expect(commercialGuardApplies({ path, authenticated: true })).toEqual({ applies: false, area: 'core', reason: 'core' })
    }
  })

  it('rota autenticada de módulo é elegível, com a área do módulo', () => {
    expect(commercialGuardApplies({ path: '/finance/overview', authenticated: true })).toEqual({ applies: true, area: 'financeiro', reason: 'module' })
    expect(commercialGuardApplies({ path: '/governance/runs', authenticated: true })).toEqual({ applies: true, area: 'governanca_avancada', reason: 'module' })
    expect(commercialGuardApplies({ path: '/commerce/pos/sessions', authenticated: true })).toEqual({ applies: true, area: 'vendas_pdv', reason: 'module' })
  })

  it('rota não classificada não é elegível', () => {
    expect(commercialGuardApplies({ path: '/rota-inexistente', authenticated: true })).toEqual({ applies: false, area: null, reason: 'unclassified' })
  })

  it('valor de autenticação ausente ou inválido é tratado como sem sessão (falha fechada para a guarda)', () => {
    expect(commercialGuardApplies({ path: '/finance/charges', authenticated: undefined as unknown as boolean }).applies).toBe(false)
  })

  it('nada é aplicado: o interruptor continua desligado', () => {
    expect(COMMERCIAL_ENTITLEMENTS_ENFORCED).toBe(false)
  })
})

describe('GV-1 (aprovada em 08/12/2026): estado operacional no Core e explicação de risco em Gestão de equipe', () => {
  it('as duas rotas autorizadas mudam de área', () => {
    expect(classifyRoutePath('/governance/operational-state')).toBe('core')
    expect(classifyRoutePath('/risk/explain/person/:personId')).toBe('gestao_equipe')
    expect(classifyRoutePath('/risk/explain/person/p1')).toBe('gestao_equipe')
  })

  it('as vizinhas continuam em Governança avançada', () => {
    for (const path of [
      '/governance/summary', '/governance/runs', '/governance/runs/latest', '/governance/auto-score', '/governance/actions/execute',
      '/risk/people/:personId', '/risk/customers/:customerId', '/corrective-actions/person/:personId', '/corrective-actions/:id/resolve',
      '/corrective-actions/person/:personId/reassess',
    ]) {
      expect([path, classifyRoutePath(path)]).toEqual([path, 'governanca_avancada'])
    }
  })

  it('compara por segmento: prefixos parecidos não herdam a nova área', () => {
    expect(classifyRoutePath('/governance/operational-state-x')).toBe('governanca_avancada')
    expect(classifyRoutePath('/risk/explain')).toBe('governanca_avancada')
    expect(classifyRoutePath('/risk/explain/personas')).toBe('governanca_avancada')
  })

  it('as regras da GV-1 vêm antes das regras gerais de /governance e /risk (a primeira que casa vence)', () => {
    const index = (prefix: string) => COMMERCIAL_AREA_RULES.findIndex((rule) => rule.prefix === prefix)
    expect(index('/governance/operational-state')).toBeGreaterThanOrEqual(0)
    expect(index('/governance/operational-state')).toBeLessThan(index('/governance'))
    expect(index('/risk/explain/person')).toBeGreaterThanOrEqual(0)
    expect(index('/risk/explain/person')).toBeLessThan(index('/risk'))
    expect(GV1_RULE_PREFIXES).toEqual(['/governance/operational-state', '/risk/explain/person'])
  })

  it('sem as regras da GV-1, a classificação volta à anterior (Governança avançada)', () => {
    const before = COMMERCIAL_AREA_RULES.filter((rule) => !(GV1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))
    expect(classifyRoutePathWith(before, '/governance/operational-state')).toBe('governanca_avancada')
    expect(classifyRoutePathWith(before, '/risk/explain/person/p1')).toBe('governanca_avancada')
  })

  it('guarda (A7): estado operacional nunca recebe guarda de módulo; explicação de risco é do módulo de equipe', () => {
    expect(commercialGuardApplies({ path: '/governance/operational-state', authenticated: true })).toEqual({ applies: false, area: 'core', reason: 'core' })
    expect(commercialGuardApplies({ path: '/risk/explain/person/:personId', authenticated: true })).toEqual({ applies: true, area: 'gestao_equipe', reason: 'module' })
  })
})

describe('FI-1 (aprovada em 08/12/2026): ciclo da cobrança da OS em Gestão de serviços', () => {
  it('o ciclo da cobrança passa para Gestão de serviços', () => {
    for (const path of [
      '/finance/charges', '/finance/charges/:id', '/finance/charges/:id/cancel', '/finance/charges/:chargeId/pay',
      '/finance/charges/:chargeId/remind', '/finance/payments/:id', '/payments/charges', '/payments/charges/:chargeId/pay',
    ]) {
      expect([path, classifyRoutePath(path)]).toEqual([path, 'gestao_servicos'])
    }
  })

  it('relatórios, exportação, automação e o restante do Financeiro continuam no módulo Financeiro', () => {
    for (const path of [
      '/finance/charges/stats', '/finance/charges/revenue-by-month', '/finance/charges/export', '/finance/charges/automation/overdue',
      '/finance/overview', '/finance/operational-queue', '/finance/ledger/entries', '/expenses', '/launches', '/invoices/:id',
      '/payments/checkout', '/payments/webhook/stripe', '/commerce/expenses',
    ]) {
      expect([path, classifyRoutePath(path)]).toEqual([path, 'financeiro'])
    }
  })

  it('compara por segmento: prefixos parecidos não herdam a nova área', () => {
    expect(classifyRoutePath('/finance/charges-legacy')).toBe('financeiro')
    expect(classifyRoutePath('/finance/payments-report')).toBe('financeiro')
    expect(classifyRoutePath('/payments/charges-summary')).toBe('financeiro')
    expect(classifyRoutePath('/finance/charges/statsx')).toBe('gestao_servicos') // um id qualquer, não a exceção
  })

  it('ordem: exceções antes de /finance/charges, e todas as regras FI-1 antes de /finance e /payments', () => {
    const index = (prefix: string) => COMMERCIAL_AREA_RULES.findIndex((rule) => rule.prefix === prefix)
    for (const exception of ['/finance/charges/stats', '/finance/charges/revenue-by-month', '/finance/charges/export', '/finance/charges/automation']) {
      expect(index(exception)).toBeGreaterThanOrEqual(0)
      expect(index(exception)).toBeLessThan(index('/finance/charges'))
    }
    for (const prefix of FI1_RULE_PREFIXES) {
      expect(index(prefix)).toBeLessThan(index('/finance'))
      expect(index(prefix)).toBeLessThan(index('/payments'))
    }
  })

  it('sem as regras da FI-1, a classificação volta à anterior (tudo no Financeiro)', () => {
    const before = COMMERCIAL_AREA_RULES.filter((rule) => !(FI1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))
    expect(classifyRoutePathWith(before, '/finance/charges/:chargeId/pay')).toBe('financeiro')
    expect(classifyRoutePathWith(before, '/payments/charges')).toBe('financeiro')
  })

  it('guarda (A7): o webhook da Stripe continua sem guarda; o ciclo é do módulo Gestão de serviços', () => {
    expect(commercialGuardApplies({ path: '/payments/webhook/stripe', authenticated: false }).reason).toBe('unauthenticated')
    expect(commercialGuardApplies({ path: '/finance/charges/:chargeId/pay', authenticated: true })).toEqual({ applies: true, area: 'gestao_servicos', reason: 'module' })
  })

  it('decisão 5.2: o lembrete exige também o WhatsApp (planejado; nada aplicado)', () => {
    expect(commercialExtraRequirements('POST /finance/charges/:chargeId/remind')).toEqual(['whatsapp'])
    expect(commercialExtraRequirements('POST /finance/charges/:chargeId/pay')).toEqual([])
    const modules = new Set<string>(catalog.modules.map((m) => m.id))
    expect(COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS.flatMap((entry) => entry.requires).filter((id) => !modules.has(id))).toEqual([])
    expect(COMMERCIAL_ENTITLEMENTS_ENFORCED).toBe(false)
  })
})

describe('CO-1 (Lote F): leitura mínima de responsáveis no Nexo Core', () => {
  it('só a leitura de responsáveis vai para o Core; o restante de /people segue na Gestão de equipe', () => {
    expect(CO1_RULE_PREFIXES).toEqual(['/people/assignees'])
    expect(classifyRoutePath('/people/assignees')).toBe('core')
    for (const path of ['/people', '/people/:id', '/people/operational-summary', '/people/stats/linked', '/people/:personId/availability-exceptions', '/people/:personId/agenda-availability']) {
      expect([path, classifyRoutePath(path)]).toEqual([path, 'gestao_equipe'])
    }
    expect(classifyRoutePath('/people/assignees-report')).toBe('gestao_equipe') // compara por segmento
  })

  it('a regra vem antes de /people e, sem ela, a classificação volta à anterior', () => {
    const index = (prefix: string) => COMMERCIAL_AREA_RULES.findIndex((rule) => rule.prefix === prefix)
    expect(index('/people/assignees')).toBeGreaterThanOrEqual(0)
    expect(index('/people/assignees')).toBeLessThan(index('/people'))
    const before = COMMERCIAL_AREA_RULES.filter((rule) => !(CO1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))
    expect(classifyRoutePathWith(before, '/people/assignees')).toBe('gestao_equipe')
  })
})
