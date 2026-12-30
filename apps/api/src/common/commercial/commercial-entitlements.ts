/**
 * Nexo Modular — MOD-03a: fundação dos direitos comerciais (entitlements).
 *
 * Três peças, todas sem efeito sobre o acesso de hoje:
 *
 * 1. **Áreas da API por módulo.** Cada rota HTTP pertence ao Nexo Core ou a um módulo
 *    do catálogo (`COMMERCIAL_AREA_RULES`). O teste de inventário garante que nenhuma
 *    rota nova fique sem classificação.
 * 2. **Resolução de direitos.** `resolveEntitlements` combina o que já existe — situação
 *    da assinatura (`subscriptionAccess`), capacidades e limites do plano
 *    (`CommercialPolicyService`), overrides por organização (`TenantFeatureOverride`,
 *    chave `module:<id>`), política de migração do snapshot (MOD-02b) e catálogo — e
 *    devolve dois resultados:
 *    - **efetivo:** o que vale agora. Com a política `LEGACY_FULL_ACCESS`, todo módulo
 *      existente continua liberado (D4: sem bloqueio retroativo);
 *    - **projetado:** o que valeria pela composição proposta dos planos (D5, não
 *      validada). Só para a plataforma planejar a migração; nunca aplicado aqui.
 * 3. **Direito efetivo = direito comercial ∩ permissão do papel.** O papel continua
 *    decidido pelo RBAC existente (`@Roles` + `RolesGuard`); aqui só se lê esse
 *    metadado, sem uma segunda tabela de permissões.
 *
 * `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`: nada aqui bloqueia requisições.
 * A aplicação (MOD-03b) exige nova `migrationKey` e aprovação do proprietário.
 */
import type { SubscriptionStatus } from '@prisma/client'
import { CommercialDecision, subscriptionAccess } from './subscription-access'
import type { CommercialCatalog, CommercialAvailability, CommercialModuleId, TraditionalPlanCode } from './commercial-catalog'

/** Interruptor documental. Enquanto `false`, nenhuma decisão comercial por módulo bloqueia acesso. */
export const COMMERCIAL_ENTITLEMENTS_ENFORCED = false

export const LEGACY_FULL_ACCESS = 'LEGACY_FULL_ACCESS'
/** Política vigente quando a assinatura ainda não tem snapshot (ex.: criada antes do MOD-02b em ambiente sem a migração). */
export const DEFAULT_ENTITLEMENT_POLICY = { key: LEGACY_FULL_ACCESS, migrationKey: 'MOD-02b/2026-12-07' } as const

/**
 * Lote G — políticas de acesso conhecidas e ativação gradual do MOD-03b (nada ativo).
 *
 * - `LEGACY_FULL_ACCESS`: **cliente legado protegido.** Nunca recebe restrição por módulo, em
 *   nenhum estágio. É a política de todos os clientes hoje e o destino de todo rollback.
 * - `MODULAR_ENFORCED`: a organização aceitou a cobrança modular. Só recebe restrição quando o
 *   estágio global for `enforce`; em `shadow`, as recusas são apenas calculadas e registradas.
 *
 * A troca de política de uma organização é feita pela função do banco
 * `commercial_append_policy_snapshot` (migração 20261223090000), que só aceita estas chaves.
 * O teste confere que as duas listas são iguais.
 */
export const MODULAR_ENFORCED = 'MODULAR_ENFORCED'
export const COMMERCIAL_ENTITLEMENT_POLICIES = {
  [LEGACY_FULL_ACCESS]: { enforceable: false, description: 'Cliente legado: acesso integral preservado (D4).' },
  [MODULAR_ENFORCED]: { enforceable: true, description: 'Cobrança modular aceita: direitos pelo plano e pelos módulos contratados.' },
} as const satisfies Record<string, { enforceable: boolean; description: string }>

export type CommercialEnforcementStage = 'off' | 'shadow' | 'enforce'

/**
 * Estágio global **pedido** no código. `off` até a validação do O1 e a autorização do proprietário.
 * Ordem prevista: `off` → `shadow` (só registra) → `enforce` (só para `MODULAR_ENFORCED`).
 * Rollback global: voltar a `off`. Rollback de uma organização: política `LEGACY_FULL_ACCESS`.
 *
 * Lote O: o estágio que vale (`COMMERCIAL_ENFORCEMENT_STAGE`) é este **filtrado pelo ambiente**
 * (`effectiveCommercialStage`). Como homologação e produção recebem o mesmo código, mudar esta constante
 * para `shadow` (I-4) sem o filtro levaria a sombra à produção no próximo deploy manual.
 */
export const COMMERCIAL_ENFORCEMENT_STAGE_CODE: CommercialEnforcementStage = 'off'

/**
 * Lote O — onde cada estágio diferente de `off` pode valer: ambiente da Railway identificado pelo **nome e
 * pelo id** (`RAILWAY_ENVIRONMENT_NAME` e `RAILWAY_ENVIRONMENT_ID`, fornecidos pela própria Railway). Fora
 * da lista (produção, ambiente desconhecido, máquina local, CI), o estágio efetivo é `off`, qualquer que
 * seja o pedido. Ampliar a lista é mudança de código revisada em PR; o teste
 * `commercial-stage-environment.spec.ts` recusa a produção em qualquer estágio.
 */
export const COMMERCIAL_STAGE_ENVIRONMENTS: Readonly<Record<Exclude<CommercialEnforcementStage, 'off'>, ReadonlyArray<{ name: string; id: string }>>> = {
  shadow: [{ name: 'homologacao', id: '0fc45621-e49d-412b-a292-100c4f5f4985' }],
  enforce: [],
}

export type EffectiveCommercialStage = {
  requested: CommercialEnforcementStage
  stage: CommercialEnforcementStage
  environment: string | null
  /** Motivo do bloqueio quando o pedido não vale neste ambiente; `null` quando vale (ou é `off`). */
  blocked: null | 'environment_not_allowed' | 'environment_unknown'
}

/** Estágio efetivo para o ambiente. Puro: recebe o ambiente, nunca lê variável de estágio. */
export function effectiveCommercialStage(requested: CommercialEnforcementStage, env: Record<string, string | undefined>): EffectiveCommercialStage {
  const name = String(env.RAILWAY_ENVIRONMENT_NAME ?? '').trim()
  const id = String(env.RAILWAY_ENVIRONMENT_ID ?? '').trim()
  const environment = name || null
  if (requested === 'off') return { requested, stage: 'off', environment, blocked: null }
  if (!name || !id) return { requested, stage: 'off', environment, blocked: 'environment_unknown' }
  const allowed = (COMMERCIAL_STAGE_ENVIRONMENTS[requested] ?? []).some((entry) => entry.name === name && entry.id === id)
  return allowed ? { requested, stage: requested, environment, blocked: null } : { requested, stage: 'off', environment, blocked: 'environment_not_allowed' }
}

export const COMMERCIAL_STAGE_RESOLUTION: EffectiveCommercialStage = effectiveCommercialStage(COMMERCIAL_ENFORCEMENT_STAGE_CODE, process.env)

/** Estágio que vale neste processo: o pedido no código, filtrado pelo ambiente (ver acima). */
export const COMMERCIAL_ENFORCEMENT_STAGE: CommercialEnforcementStage = COMMERCIAL_STAGE_RESOLUTION.stage

/**
 * Só para testes: o estágio vem da constante versionada, nunca de variável de ambiente. Nenhum módulo o
 * fornece (teste estático). Lido pela guarda HTTP, pela porta assíncrona (Lote K) e pelo `forTenant` (Lote L).
 */
export const COMMERCIAL_ENFORCEMENT_STAGE_TOKEN = Symbol('COMMERCIAL_ENFORCEMENT_STAGE')

export type CommercialEnforcementMode =
  | { mode: 'off'; reason: 'stage_off' | 'legacy_protected' | 'unknown_policy' }
  | { mode: 'shadow'; reason: 'stage_shadow' }
  | { mode: 'enforce'; reason: 'stage_enforce' }

/**
 * Como a guarda futura (MOD-03b) trataria uma organização. Função pura e sem uso em execução.
 * Falha segura para o cliente: política desconhecida ou legado nunca são restringidos.
 */
export function commercialEnforcementMode(
  policyKey: string | null | undefined,
  stage: CommercialEnforcementStage = COMMERCIAL_ENFORCEMENT_STAGE,
): CommercialEnforcementMode {
  if (stage === 'off') return { mode: 'off', reason: 'stage_off' }
  // Só chaves próprias do registro (nunca `constructor`, `__proto__` ou outra herdada do protótipo).
  const known = typeof policyKey === 'string' && Object.prototype.hasOwnProperty.call(COMMERCIAL_ENTITLEMENT_POLICIES, policyKey)
  const policy = known ? (COMMERCIAL_ENTITLEMENT_POLICIES as Record<string, { enforceable: boolean }>)[policyKey] : undefined
  if (!policy) return { mode: 'off', reason: 'unknown_policy' }
  if (!policy.enforceable) return { mode: 'off', reason: 'legacy_protected' }
  return stage === 'shadow' ? { mode: 'shadow', reason: 'stage_shadow' } : { mode: 'enforce', reason: 'stage_enforce' }
}

export const MODULE_OVERRIDE_PREFIX = 'module:'

export type CommercialArea = 'core' | CommercialModuleId

/**
 * Classificação das rotas da API por área comercial, do prefixo mais específico ao mais
 * geral. Base: auditoria MOD-01 (§3), decisões D1–D3 e o inventário de rotas (§35).
 */
export const COMMERCIAL_AREA_RULES: ReadonlyArray<{ prefix: string; area: CommercialArea }> = [
  // Comércio: o controlador /commerce reúne vários módulos.
  { prefix: '/commerce/pos', area: 'vendas_pdv' },
  { prefix: '/commerce/sales-orders', area: 'vendas_pdv' },
  { prefix: '/commerce/shipping', area: 'vendas_pdv' }, // Comercial · Lote 5: fila, bancada e envios
  { prefix: '/commerce/sales-monitor', area: 'vendas_pdv' },
  { prefix: '/commerce/purchase-orders', area: 'compras_fornecedores' },
  { prefix: '/commerce/purchase-payables', area: 'compras_fornecedores' }, // F2 · Lote 8: regularização das contas a pagar
  { prefix: '/commerce/suppliers', area: 'compras_fornecedores' },
  { prefix: '/commerce/fiscal-drafts', area: 'gestao_fiscal' },
  { prefix: '/commerce/insights', area: 'inteligencia_empresarial' },
  { prefix: '/commerce/sales-indicators', area: 'inteligencia_empresarial' }, // Comercial · Lote 6: tela de Indicadores
  { prefix: '/commerce/expenses', area: 'financeiro' },
  { prefix: '/commerce/health', area: 'core' }, // saúde da Outbox (ECOM-21) é Core
  { prefix: '/commerce', area: 'estoque_produtos' }, // produtos, marcas, categorias, kits, estoque, reservas, reposição

  // Comercial e CRM (D1: cadastro básico de clientes fica no Core).
  { prefix: '/service-quotes', area: 'comercial_crm' },
  { prefix: '/quote-approval', area: 'comercial_crm' },
  { prefix: '/referrals', area: 'comercial_crm' },

  // Gestão de serviços.
  { prefix: '/appointments', area: 'gestao_servicos' },
  { prefix: '/service-orders', area: 'gestao_servicos' },
  { prefix: '/service-catalog', area: 'gestao_servicos' },
  { prefix: '/service-acceptance', area: 'gestao_servicos' },
  { prefix: '/executions', area: 'gestao_servicos' },

  // FI-1 (aprovada pelo proprietário em 08/12/2026; ver FI1_RULE_PREFIXES): o ciclo da cobrança da OS
  // (criar, consultar, editar, cancelar, lembrar, registrar recebimento) pertence a Gestão de serviços.
  // Ordem obrigatória (a primeira regra que casa vence): as exceções do Financeiro vêm antes de
  // `/finance/charges`, e todas antes de `/finance` e `/payments`. Só a área comercial muda.
  { prefix: '/finance/charges/stats', area: 'financeiro' }, // relatório
  { prefix: '/finance/charges/revenue-by-month', area: 'financeiro' }, // relatório
  { prefix: '/finance/charges/export', area: 'financeiro' }, // exportação
  { prefix: '/finance/charges/automation', area: 'financeiro' }, // automação de vencidos
  { prefix: '/finance/charges', area: 'gestao_servicos' }, // inclui `/:chargeId/remind` (ver COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS)
  { prefix: '/finance/payments', area: 'gestao_servicos' },
  { prefix: '/payments/charges', area: 'gestao_servicos' },

  // Financeiro.
  { prefix: '/finance', area: 'financeiro' },
  { prefix: '/expenses', area: 'financeiro' },
  { prefix: '/launches', area: 'financeiro' },
  { prefix: '/payments', area: 'financeiro' },
  { prefix: '/invoices', area: 'financeiro' },

  // CO-1 (Lote F, 09/12/2026; ver CO1_RULE_PREFIXES): a leitura mínima de responsáveis (id e nome das pessoas
  // ativas) é do Nexo Core, porque OS e agenda escolhem responsável sem depender da Gestão de equipe.
  // Precisa vir ANTES de `/people` (a primeira regra que casa vence). Só a área comercial muda:
  // rota, papéis (ADMIN, MANAGER, STAFF, VIEWER), guardas e resposta continuam os mesmos.
  { prefix: '/people/assignees', area: 'core' },
  // Gestão de equipe.
  { prefix: '/people', area: 'gestao_equipe' },
  { prefix: '/persons', area: 'gestao_equipe' },
  { prefix: '/tracks', area: 'gestao_equipe' },
  { prefix: '/track-items', area: 'gestao_equipe' },
  { prefix: '/assignments', area: 'gestao_equipe' },
  { prefix: '/assessments', area: 'gestao_equipe' },
  { prefix: '/exceptions', area: 'gestao_equipe' },

  // GV-1 (aprovada pelo proprietário em 08/12/2026; ver GV1_RULE_PREFIXES): duas leituras usadas fora da Governança avançada.
  // Precisam vir ANTES de `/governance` e `/risk` (a primeira regra que casa vence). Só a área
  // comercial muda: rota, papéis, guardas e resposta continuam os mesmos.
  { prefix: '/governance/operational-state', area: 'core' }, // estado operacional (painel inicial, A2)
  { prefix: '/risk/explain/person', area: 'gestao_equipe' }, // explicação de risco de pessoa da equipe (A5)
  // Governança avançada (motor de risco e ações corretivas).
  { prefix: '/governance', area: 'governanca_avancada' },
  { prefix: '/risk', area: 'governanca_avancada' },
  { prefix: '/corrective-actions', area: 'governanca_avancada' },

  // Inteligência empresarial.
  { prefix: '/reports', area: 'inteligencia_empresarial' },

  // WhatsApp.
  { prefix: '/whatsapp', area: 'whatsapp' },

  // Nexo Core: identidade, organização, clientes (D1), plano, auditoria, timeline, notificações,
  // painel inicial, webhooks, operação interna e da plataforma, livro de uso da Luma (§15).
  ...[
    '/auth', '/me', '/health', '/bootstrap', '/onboarding', '/organization-settings', '/customers', '/notifications',
    '/timeline', '/audit', '/billing', '/plans', '/subscriptions', '/commercial', '/admin', '/internal', '/v1',
    '/queue', '/demo', '/pending', '/analytics', '/dashboard', '/webhooks', '/automation', '/luma',
  ].map((prefix) => ({ prefix, area: 'core' as const })),
]

/** Prefixos introduzidos pela GV-1 (aprovada em 08/12/2026). Os testes provam que só eles mudaram áreas. */
export const GV1_RULE_PREFIXES = ['/governance/operational-state', '/risk/explain/person'] as const

/** Prefixo introduzido pela CO-1 (Lote F): leitura mínima de responsáveis no Core. */
export const CO1_RULE_PREFIXES = ['/people/assignees'] as const

/** Prefixos introduzidos pela FI-1 (aprovada em 08/12/2026), exceções do Financeiro incluídas. */
export const FI1_RULE_PREFIXES = [
  '/finance/charges/stats', '/finance/charges/revenue-by-month', '/finance/charges/export', '/finance/charges/automation',
  '/finance/charges', '/finance/payments', '/payments/charges',
] as const

/**
 * Dependências comerciais ALÉM da área da rota (FI-1, decisão 5.2). Planejamento: nada aqui é aplicado
 * enquanto `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`. Quando o MOD-03b ativar restrições, uma rota daqui
 * exige o módulo da sua área **e** cada módulo de `requires`.
 *
 * O lembrete de cobrança envia WhatsApp (`FinanceService.remindChargeInOrg` → `sendPaymentReminderWhatsApp`):
 * pertence ao ciclo da cobrança (Gestão de serviços), mas o envio exige também o direito ao WhatsApp.
 * O mesmo envio é disparado sem rota HTTP (`OperationalActionsService`, `GovernanceActionService`): por isso
 * a verificação, quando ativada, deve ficar no ponto de envio, não só na guarda HTTP.
 */
export const COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS: ReadonlyArray<{ route: string; requires: readonly CommercialModuleId[]; reason: string }> = [
  { route: 'POST /finance/charges/:chargeId/remind', requires: ['whatsapp'], reason: 'O lembrete de cobrança é enviado pelo WhatsApp.' },
]

/** Módulos exigidos além da área da rota (`'POST /x/:id'`). Lista vazia na maioria das rotas. Sem efeito hoje. */
export function commercialExtraRequirements(route: string): readonly CommercialModuleId[] {
  return COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS.find((entry) => entry.route === route)?.requires ?? []
}

/** Área comercial de um caminho (`/commerce/pos/sessions` → `vendas_pdv`). `null` = não classificado. */
export function classifyRoutePath(path: string): CommercialArea | null {
  return classifyRoutePathWith(COMMERCIAL_AREA_RULES, path)
}

/** Mesma classificação sobre um conjunto de regras dado (usado para provar o efeito de uma mudança de regras). */
export function classifyRoutePathWith(rules: ReadonlyArray<{ prefix: string; area: CommercialArea }>, path: string): CommercialArea | null {
  const normalized = `/${String(path ?? '').split('?')[0].replace(/^\/+|\/+$/g, '')}`
  for (const rule of rules) {
    if (normalized === rule.prefix || normalized.startsWith(`${rule.prefix}/`)) return rule.area
  }
  return null
}

export type ModuleGrantSource =
  | 'legacy_full_access'
  | 'plan_composition'
  | 'dependency'
  | 'override'
  | 'not_in_plan'
  | 'override_revoked'
  | 'unavailable'

export type ModuleEntitlement = {
  id: CommercialModuleId
  name: string
  availability: CommercialAvailability
  /** Rotas do web que pertencem ao módulo, segundo o catálogo (`includes`). Usadas pela navegação (MOD-06). */
  routes: readonly string[]
  /** Vale agora. */
  effective: { granted: boolean; source: ModuleGrantSource }
  /** Valeria pela composição proposta (D5). Não aplicado. */
  projected: { granted: boolean; source: ModuleGrantSource }
  /** Override `module:<id>` registrado para a organização, se houver. Com a política legada, não restringe. */
  override: boolean | null
}

export type EntitlementInput = {
  catalog: CommercialCatalog
  subscription: { status: SubscriptionStatus; currentPeriodEnd: Date } | null
  planCode: TraditionalPlanCode
  planDisplayName: string
  capabilities: Record<string, boolean>
  limits: Record<string, number>
  overrides: ReadonlyArray<{ featureKey: string; enabled: boolean }>
  policy: { key: string; migrationKey: string; source: 'snapshot' | 'default'; capturedAt?: Date | null } | null
  now?: Date
}

export type ResolvedEntitlements = {
  enforcement: { active: false; mode: 'inactive' }
  policy: { key: string; migrationKey: string; source: 'snapshot' | 'default'; capturedAt: Date | null; supported: boolean }
  subscription: { admission: CommercialDecision }
  plan: { code: TraditionalPlanCode; name: string; capabilities: Record<string, boolean>; limits: Record<string, number> }
  catalog: { version: string; compositionValidated: boolean }
  modules: ModuleEntitlement[]
  /** Módulos liberados hoje que a composição proposta deixaria de fora (planejamento da migração D4). */
  projectedLosses: CommercialModuleId[]
}

function moduleOverrides(overrides: EntitlementInput['overrides']): Map<string, boolean> {
  const map = new Map<string, boolean>()
  for (const item of overrides) {
    if (item.featureKey.startsWith(MODULE_OVERRIDE_PREFIX)) map.set(item.featureKey.slice(MODULE_OVERRIDE_PREFIX.length), item.enabled)
  }
  return map
}

/**
 * Calcula os direitos comerciais de uma organização. Função pura: sem banco, sem relógio
 * implícito (usa `now`), determinística. Não decide papel (ver `moduleRoleAccess`).
 */
export function resolveEntitlements(input: EntitlementInput): ResolvedEntitlements {
  const now = input.now ?? new Date()
  const policy = input.policy ?? { ...DEFAULT_ENTITLEMENT_POLICY, source: 'default' as const, capturedAt: null }
  // Política desconhecida: preserva acesso (falha segura para o cliente, nunca bloqueio inesperado).
  const supported = Object.prototype.hasOwnProperty.call(COMMERCIAL_ENTITLEMENT_POLICIES, policy.key)
  const overrides = moduleOverrides(input.overrides)
  const byId = new Map(input.catalog.modules.map((module) => [module.id, module]))

  const composition = input.catalog.planComposition.find((item) => item.plan === input.planCode)
  const projected = new Map<CommercialModuleId, ModuleGrantSource>()
  for (const id of composition?.modules ?? []) projected.set(id, 'plan_composition')
  for (const [id, enabled] of overrides) {
    if (!byId.has(id as CommercialModuleId)) continue
    if (enabled) projected.set(id as CommercialModuleId, 'override')
    else projected.delete(id as CommercialModuleId)
  }
  // Dependências obrigatórias entram junto (fecho transitivo).
  let changed = true
  while (changed) {
    changed = false
    for (const id of [...projected.keys()]) {
      for (const dependency of byId.get(id)?.requires ?? []) {
        if (!projected.has(dependency)) {
          projected.set(dependency, 'dependency')
          changed = true
        }
      }
    }
  }

  const modules: ModuleEntitlement[] = input.catalog.modules.map((module) => {
    const unavailable = module.availability === 'unavailable'
    const override = overrides.has(module.id) ? overrides.get(module.id)! : null
    const effective: ModuleEntitlement['effective'] = unavailable
      ? { granted: false, source: 'unavailable' }
      : { granted: true, source: 'legacy_full_access' }
    const projectedSource = projected.get(module.id)
    const projectedGrant: ModuleEntitlement['projected'] = unavailable
      ? { granted: false, source: 'unavailable' }
      : projectedSource
        ? { granted: true, source: projectedSource }
        : { granted: false, source: override === false ? 'override_revoked' : 'not_in_plan' }
    const routes = module.includes.filter((item) => item.startsWith('/'))
    return { id: module.id, name: module.name, availability: module.availability, routes, effective, projected: projectedGrant, override }
  })

  return {
    enforcement: { active: false, mode: 'inactive' },
    policy: { key: policy.key, migrationKey: policy.migrationKey, source: policy.source, capturedAt: policy.capturedAt ?? null, supported },
    subscription: { admission: subscriptionAccess(input.subscription, now) },
    plan: { code: input.planCode, name: input.planDisplayName, capabilities: { ...input.capabilities }, limits: { ...input.limits } },
    catalog: { version: input.catalog.version, compositionValidated: Boolean(composition?.validated) },
    modules,
    projectedLosses: modules.filter((m) => m.effective.granted && !m.projected.granted).map((m) => m.id),
  }
}

/**
 * A7 — onde uma futura guarda comercial por módulo (MOD-03b) poderia atuar. Regra única, consultada
 * pela guarda quando ela existir, para não haver segunda implementação:
 *
 * - rota **sem sessão de usuário** (`@Public()`, webhooks da Stripe, callbacks do WhatsApp, links de
 *   aprovação e aceite do cliente) **nunca** recebe guarda de módulo: não há organização autenticada
 *   cujo direito comercial se possa avaliar, e bloquear um webhook perderia eventos de pagamento;
 * - rota do **Nexo Core** nunca recebe guarda de módulo;
 * - rota **não classificada** também não (o inventário §35 garante que não exista nenhuma);
 * - só rota **autenticada de módulo** é elegível, e ainda assim nada é bloqueado enquanto
 *   `COMMERCIAL_ENTITLEMENTS_ENFORCED = false`.
 *
 * Função pura, sem efeito em execução: nenhuma guarda a usa hoje.
 */
export type CommercialGuardDecision =
  | { applies: false; area: CommercialArea | null; reason: 'unauthenticated' | 'core' | 'unclassified' }
  | { applies: true; area: CommercialModuleId; reason: 'module' }

export function commercialGuardApplies(route: { path: string; authenticated: boolean }): CommercialGuardDecision {
  const area = classifyRoutePath(route.path)
  if (route.authenticated !== true) return { applies: false, area, reason: 'unauthenticated' }
  if (!area) return { applies: false, area: null, reason: 'unclassified' }
  if (area === 'core') return { applies: false, area, reason: 'core' }
  return { applies: true, area, reason: 'module' }
}

/**
 * Papéis com ao menos uma rota de cada área, lidos do RBAC existente. Rota sem `@Roles` vale para
 * todo papel autenticado **exceto CONTRACTOR**: o `JwtAuthGuard` só admite CONTRACTOR onde ele é
 * listado explicitamente.
 *
 * Rotas sem sessão de usuário (`authenticated: false`: `@Public()`, callbacks de provedores, links
 * de clientes, webhooks) não dão permissão a papel nenhum e ficam fora do cálculo.
 */
export type AreaRoles = Map<CommercialArea, { anyRole: boolean; roles: Set<string> }>

export function buildAreaRoles(routes: ReadonlyArray<{ path: string; roles: readonly string[]; authenticated?: boolean }>): AreaRoles {
  const areas: AreaRoles = new Map()
  for (const route of routes) {
    if (route.authenticated === false) continue
    const area = classifyRoutePath(route.path)
    if (!area) continue
    const entry = areas.get(area) ?? { anyRole: false, roles: new Set<string>() }
    if (!route.roles.length) entry.anyRole = true
    for (const role of route.roles) entry.roles.add(role)
    areas.set(area, entry)
  }
  return areas
}

/** Direito efetivo de um papel num módulo: direito comercial ∩ permissão do papel. */
export function moduleRoleAccess(module: Pick<ModuleEntitlement, 'id' | 'effective'>, role: string | null | undefined, areaRoles: AreaRoles) {
  const area = areaRoles.get(module.id)
  const roleAllowed = Boolean(role) && Boolean(area) && ((area!.anyRole && role !== 'CONTRACTOR') || area!.roles.has(role!))
  return { commercial: module.effective.granted, role: roleAllowed, allowed: module.effective.granted && roleAllowed }
}
