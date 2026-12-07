/**
 * Catálogo comercial modular oficial (Nexo Modular, MOD-02a).
 *
 * Fonte única dos preços do plano personalizado: Nexo Core, módulos e
 * adicionais. Os planos tradicionais continuam em `default-plan-definitions`
 * (persistidos em `Plan`) até a persistência do catálogo (MOD-02b).
 *
 * Status `proposal`: os valores ainda dependem da auditoria econômica
 * (MOD-08). Nada aqui ativa módulo, altera assinatura ou gera cobrança.
 * Sem dependências externas, para que API, testes e scripts usem a mesma
 * definição.
 */

export type CommercialCatalogStatus = 'proposal' | 'active' | 'retired'

/**
 * - available: rotas, dados, API e tela existem.
 * - partial: existe parte relevante do que o módulo promete.
 * - unavailable: não implementado; não pode ser contratado.
 * - external_provider: depende de conta, contrato ou tarifa de terceiros.
 */
export type CommercialAvailability = 'available' | 'partial' | 'unavailable' | 'external_provider'

export type CommercialModuleId =
  | 'comercial_crm'
  | 'gestao_servicos'
  | 'financeiro'
  | 'estoque_produtos'
  | 'compras_fornecedores'
  | 'ecommerce'
  | 'gestao_equipe'
  | 'inteligencia_empresarial'
  | 'governanca_avancada'
  | 'whatsapp'

export type CommercialAddonId =
  | 'usuario_adicional'
  | 'creditos_whatsapp'
  | 'documentos_fiscais'
  | 'armazenamento_adicional'
  | 'empresa_adicional'
  | 'integracoes_premium'
  | 'creditos_ia'
  | 'implantacao_assistida'

export type CommercialPriceRevision = {
  catalogVersion: string
  amountCents: number
  /** Data (AAAA-MM-DD, BRT) em que o valor foi proposto ou passou a valer. */
  since: string
  status: CommercialCatalogStatus
  source: string
}

export type CommercialCoreDefinition = {
  id: 'core'
  name: string
  description: string
  priceCents: number
  includedUsers: number
  includes: readonly string[]
  priceHistory: readonly CommercialPriceRevision[]
}

export type CommercialModuleDefinition = {
  id: CommercialModuleId
  name: string
  description: string
  priceCents: number
  availability: CommercialAvailability
  availabilityNote?: string
  /** Módulos que precisam estar contratados para este funcionar. */
  requires: readonly CommercialModuleId[]
  /** Áreas do sistema cobertas pelo módulo (auditoria MOD-01). */
  includes: readonly string[]
  /** Custos que não estão no valor mensal do módulo. */
  excludedCosts?: string
  priceHistory: readonly CommercialPriceRevision[]
}

export type CommercialAddonDefinition = {
  id: CommercialAddonId
  name: string
  unit: string
  /** `null` enquanto o valor não foi definido. */
  priceCents: number | null
  availability: CommercialAvailability
  availabilityNote?: string
  priceHistory: readonly CommercialPriceRevision[]
}

export type CommercialDiscountDefinition = {
  id: string
  name: string
  percentOff: number
  appliesTo: readonly (CommercialModuleId | 'core')[]
  status: CommercialCatalogStatus
}

export type CommercialCatalog = {
  version: string
  status: CommercialCatalogStatus
  currency: 'BRL'
  billingInterval: 'month'
  trialDays: number
  core: CommercialCoreDefinition
  modules: readonly CommercialModuleDefinition[]
  addons: readonly CommercialAddonDefinition[]
  discounts: readonly CommercialDiscountDefinition[]
  users: { min: number; max: number }
}

export const COMMERCIAL_CATALOG_VERSION = '2026-12-07.modular-v2'

const PROPOSAL_SOURCE = 'Nexo Modular V2 — proposta comercial de 06/12/2026, sujeita ao MOD-08'

const proposed = (amountCents: number): readonly CommercialPriceRevision[] => [
  {
    catalogVersion: COMMERCIAL_CATALOG_VERSION,
    amountCents,
    since: '2026-12-06',
    status: 'proposal',
    source: PROPOSAL_SOURCE,
  },
]

const CATALOG: CommercialCatalog = {
  version: COMMERCIAL_CATALOG_VERSION,
  status: 'proposal',
  currency: 'BRL',
  billingInterval: 'month',
  trialDays: 15,
  core: {
    id: 'core',
    name: 'Nexo Core',
    description: 'Base obrigatória do plano personalizado.',
    priceCents: 3990,
    includedUsers: 2,
    includes: [
      'Dois usuários',
      'Infraestrutura da plataforma',
      'Segurança e autenticação',
      'Configurações da empresa',
      'Permissões fundamentais',
      'Isolamento de dados',
      'Auditoria interna',
      'Acesso à plataforma',
    ],
    priceHistory: proposed(3990),
  },
  modules: [
    {
      id: 'comercial_crm',
      name: 'Comercial e CRM',
      description: 'Clientes, orçamentos e indicações.',
      priceCents: 1990,
      availability: 'partial',
      availabilityNote: 'Funil de oportunidades e leads ainda não disponível.',
      requires: [],
      includes: ['/customers', '/quotes', '/referrals'],
      priceHistory: proposed(1990),
    },
    {
      id: 'gestao_servicos',
      name: 'Gestão de serviços',
      description: 'Agenda, ordens de serviço, aceite, retornos e catálogo de serviços.',
      priceCents: 2490,
      availability: 'available',
      requires: [],
      includes: ['/appointments', '/calendar', '/service-orders', '/service-catalog'],
      priceHistory: proposed(2490),
    },
    {
      id: 'financeiro',
      name: 'Financeiro',
      description: 'Cobranças, pagamentos, despesas, faturas, razão e saúde financeira.',
      priceCents: 2990,
      availability: 'available',
      availabilityNote: 'Pagamentos integrados dependem de provedor configurado.',
      requires: [],
      includes: ['/finance', '/expenses', '/invoices', '/financial-ledger', '/financial-health'],
      priceHistory: proposed(2990),
    },
    {
      id: 'estoque_produtos',
      name: 'Estoque e produtos',
      description: 'Produtos, categorias, kits, movimentações e histórico de preço e custo.',
      priceCents: 2490,
      availability: 'available',
      requires: [],
      includes: ['/inventory'],
      priceHistory: proposed(2490),
    },
    {
      id: 'compras_fornecedores',
      name: 'Compras e fornecedores',
      description: 'Fornecedores, pedidos de compra e recebimentos.',
      priceCents: 1990,
      availability: 'available',
      requires: ['estoque_produtos'],
      includes: ['/purchases'],
      priceHistory: proposed(1990),
    },
    {
      id: 'ecommerce',
      name: 'E-commerce',
      description: 'Loja virtual e integração com marketplaces.',
      priceCents: 3990,
      availability: 'unavailable',
      availabilityNote: 'Em preparação. Ainda não há loja virtual nem integração com marketplaces.',
      requires: ['estoque_produtos', 'financeiro'],
      includes: [],
      priceHistory: proposed(3990),
    },
    {
      id: 'gestao_equipe',
      name: 'Gestão de equipe',
      description: 'Pessoas, atribuições, trilhas, avaliações e disponibilidade.',
      priceCents: 1990,
      availability: 'available',
      requires: [],
      includes: ['/people'],
      priceHistory: proposed(1990),
    },
    {
      id: 'inteligencia_empresarial',
      name: 'Inteligência empresarial',
      description: 'Painel executivo, curva ABC e indicadores comerciais.',
      priceCents: 2990,
      availability: 'partial',
      availabilityNote: 'Os indicadores se limitam aos módulos contratados.',
      requires: [],
      includes: ['/executive-dashboard', '/commercial-insights'],
      priceHistory: proposed(2990),
    },
    {
      id: 'governanca_avancada',
      name: 'Governança avançada',
      description: 'Rotinas de governança, risco e ações corretivas.',
      priceCents: 2490,
      availability: 'available',
      requires: ['gestao_equipe'],
      includes: ['/governance'],
      priceHistory: proposed(2490),
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp',
      description: 'Conversas, modelos e mensagens ligadas à operação.',
      priceCents: 1990,
      availability: 'external_provider',
      availabilityNote: 'Exige conta no provedor oficial.',
      excludedCosts: 'Tarifas das mensagens cobradas à parte, conforme o provedor.',
      requires: [],
      includes: ['/whatsapp'],
      priceHistory: proposed(1990),
    },
  ],
  addons: [
    {
      id: 'usuario_adicional',
      name: 'Usuário adicional',
      unit: 'usuário/mês',
      priceCents: 990,
      availability: 'available',
      priceHistory: proposed(990),
    },
    { id: 'creditos_whatsapp', name: 'Créditos de WhatsApp', unit: 'pacote', priceCents: null, availability: 'unavailable', priceHistory: [] },
    { id: 'documentos_fiscais', name: 'Documentos fiscais', unit: 'documento', priceCents: null, availability: 'unavailable', priceHistory: [] },
    { id: 'armazenamento_adicional', name: 'Armazenamento adicional', unit: 'GB/mês', priceCents: null, availability: 'unavailable', priceHistory: [] },
    { id: 'empresa_adicional', name: 'Empresa adicional', unit: 'empresa/mês', priceCents: null, availability: 'unavailable', priceHistory: [] },
    { id: 'integracoes_premium', name: 'Integrações premium', unit: 'integração/mês', priceCents: null, availability: 'unavailable', priceHistory: [] },
    { id: 'creditos_ia', name: 'Créditos de inteligência artificial', unit: 'pacote', priceCents: null, availability: 'unavailable', priceHistory: [] },
    { id: 'implantacao_assistida', name: 'Implantação assistida', unit: 'projeto', priceCents: null, availability: 'unavailable', priceHistory: [] },
  ],
  discounts: [],
  users: { min: 2, max: 100 },
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested)
  }
  return value
}

deepFreeze(CATALOG)

export function getCommercialCatalog(): CommercialCatalog {
  return CATALOG
}

const isPositiveCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** Retorna os problemas estruturais do catálogo (lista vazia = válido). */
export function validateCommercialCatalog(catalog: CommercialCatalog): string[] {
  const errors: string[] = []
  const moduleIds = new Set<string>()

  if (!isPositiveCents(catalog.core.priceCents)) errors.push('core: preço inválido')
  if (!Number.isSafeInteger(catalog.core.includedUsers) || catalog.core.includedUsers < 1) {
    errors.push('core: usuários incluídos inválidos')
  }
  if (catalog.users.min !== catalog.core.includedUsers || catalog.users.max < catalog.users.min) {
    errors.push('users: faixa incompatível com o Core')
  }

  for (const module of catalog.modules) {
    if (moduleIds.has(module.id)) errors.push(`${module.id}: id duplicado`)
    moduleIds.add(module.id)
    if (!isPositiveCents(module.priceCents)) errors.push(`${module.id}: preço inválido`)
    const current = module.priceHistory[module.priceHistory.length - 1]
    if (!current || current.amountCents !== module.priceCents) {
      errors.push(`${module.id}: histórico não corresponde ao preço atual`)
    }
  }

  for (const module of catalog.modules) {
    for (const dependency of module.requires) {
      if (dependency === module.id) errors.push(`${module.id}: depende de si mesmo`)
      else if (!moduleIds.has(dependency)) errors.push(`${module.id}: dependência inexistente ${dependency}`)
    }
  }

  const byId = new Map(catalog.modules.map(module => [module.id, module]))
  const visiting = new Set<string>()
  const done = new Set<string>()
  const visit = (id: CommercialModuleId, path: string[]): void => {
    if (done.has(id)) return
    if (visiting.has(id)) {
      errors.push(`dependência circular: ${[...path, id].join(' → ')}`)
      return
    }
    visiting.add(id)
    for (const dependency of byId.get(id)?.requires ?? []) visit(dependency, [...path, id])
    visiting.delete(id)
    done.add(id)
  }
  for (const module of catalog.modules) visit(module.id, [])

  const addonIds = new Set<string>()
  for (const addon of catalog.addons) {
    if (addonIds.has(addon.id)) errors.push(`${addon.id}: id duplicado`)
    addonIds.add(addon.id)
    const sellable = addon.availability !== 'unavailable'
    if (sellable && !isPositiveCents(addon.priceCents)) errors.push(`${addon.id}: adicional à venda sem preço`)
    if (addon.priceCents !== null && !isPositiveCents(addon.priceCents)) errors.push(`${addon.id}: preço inválido`)
  }

  return errors
}

export type ModuleSelectionResult =
  | {
      ok: true
      modules: CommercialModuleId[]
      /** Dependências incluídas automaticamente, com o módulo que as exigiu. */
      addedDependencies: { moduleId: CommercialModuleId; requiredBy: CommercialModuleId }[]
    }
  | { ok: false; reasonCode: 'unknown_module' | 'module_unavailable'; moduleId: string }

/** Completa a seleção com as dependências obrigatórias e recusa módulos inexistentes ou indisponíveis. */
export function resolveModuleSelection(
  catalog: CommercialCatalog,
  requested: readonly string[],
): ModuleSelectionResult {
  const byId = new Map<string, CommercialModuleDefinition>(catalog.modules.map(module => [module.id, module]))
  const selected = new Set<CommercialModuleId>()
  const addedDependencies: { moduleId: CommercialModuleId; requiredBy: CommercialModuleId }[] = []

  for (const id of requested) {
    const module = byId.get(id)
    if (!module) return { ok: false, reasonCode: 'unknown_module', moduleId: id }
    if (module.availability === 'unavailable') return { ok: false, reasonCode: 'module_unavailable', moduleId: id }
    selected.add(module.id)
  }

  const pending = [...selected]
  while (pending.length) {
    const current = byId.get(pending.shift() as string) as CommercialModuleDefinition
    for (const dependency of current.requires) {
      if (selected.has(dependency)) continue
      const required = byId.get(dependency) as CommercialModuleDefinition
      if (required.availability === 'unavailable') {
        return { ok: false, reasonCode: 'module_unavailable', moduleId: dependency }
      }
      selected.add(dependency)
      addedDependencies.push({ moduleId: dependency, requiredBy: current.id })
      pending.push(dependency)
    }
  }

  return {
    ok: true,
    modules: catalog.modules.filter(module => selected.has(module.id)).map(module => module.id),
    addedDependencies,
  }
}

export type CustomPlanQuoteLine = {
  kind: 'core' | 'module' | 'addon'
  id: string
  name: string
  quantity: number
  unitCents: number
  totalCents: number
}

export type CustomPlanQuote =
  | {
      ok: true
      catalogVersion: string
      catalogStatus: CommercialCatalogStatus
      lines: CustomPlanQuoteLine[]
      totalCents: number
      users: number
      addedDependencies: { moduleId: CommercialModuleId; requiredBy: CommercialModuleId }[]
    }
  | { ok: false; reasonCode: 'unknown_module' | 'module_unavailable' | 'invalid_users'; moduleId?: string }

/** Estimativa mensal de um plano personalizado. Só cálculo: não contrata nem cobra. */
export function quoteCustomPlan(
  catalog: CommercialCatalog,
  input: { modules: readonly string[]; users: number },
): CustomPlanQuote {
  if (!Number.isSafeInteger(input.users) || input.users < catalog.users.min || input.users > catalog.users.max) {
    return { ok: false, reasonCode: 'invalid_users' }
  }

  const selection = resolveModuleSelection(catalog, input.modules)
  // `in` narrowing: the API compiles without strictNullChecks, where `!selection.ok` does not narrow.
  if ('reasonCode' in selection) return selection

  const lines: CustomPlanQuoteLine[] = [
    {
      kind: 'core',
      id: catalog.core.id,
      name: catalog.core.name,
      quantity: 1,
      unitCents: catalog.core.priceCents,
      totalCents: catalog.core.priceCents,
    },
  ]

  for (const id of selection.modules) {
    const module = catalog.modules.find(item => item.id === id) as CommercialModuleDefinition
    lines.push({ kind: 'module', id, name: module.name, quantity: 1, unitCents: module.priceCents, totalCents: module.priceCents })
  }

  const extraUsers = input.users - catalog.core.includedUsers
  const userAddon = catalog.addons.find(addon => addon.id === 'usuario_adicional')
  if (extraUsers > 0 && userAddon?.priceCents) {
    lines.push({
      kind: 'addon',
      id: userAddon.id,
      name: userAddon.name,
      quantity: extraUsers,
      unitCents: userAddon.priceCents,
      totalCents: userAddon.priceCents * extraUsers,
    })
  }

  return {
    ok: true,
    catalogVersion: catalog.version,
    catalogStatus: catalog.status,
    lines,
    totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
    users: input.users,
    addedDependencies: selection.addedDependencies,
  }
}

/** Visão pública: sem histórico de preços nem fontes internas. */
export function toPublicCommercialCatalog(catalog: CommercialCatalog) {
  return {
    version: catalog.version,
    status: catalog.status,
    currency: catalog.currency,
    billingInterval: catalog.billingInterval,
    trialDays: catalog.trialDays,
    users: { ...catalog.users },
    core: {
      id: catalog.core.id,
      name: catalog.core.name,
      description: catalog.core.description,
      priceCents: catalog.core.priceCents,
      includedUsers: catalog.core.includedUsers,
      includes: [...catalog.core.includes],
    },
    modules: catalog.modules.map(module => ({
      id: module.id,
      name: module.name,
      description: module.description,
      priceCents: module.priceCents,
      availability: module.availability,
      availabilityNote: module.availabilityNote ?? null,
      requires: [...module.requires],
      excludedCosts: module.excludedCosts ?? null,
    })),
    addons: catalog.addons.map(addon => ({
      id: addon.id,
      name: addon.name,
      unit: addon.unit,
      priceCents: addon.priceCents,
      availability: addon.availability,
    })),
  }
}
