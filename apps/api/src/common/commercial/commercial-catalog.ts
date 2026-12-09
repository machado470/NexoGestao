/**
 * Definição do catálogo comercial modular (Nexo Modular).
 *
 * MOD-02a: fonte única do Nexo Core, módulos, adicionais e composição dos
 * planos. MOD-02b: esta definição é a semente da primeira versão persistida
 * (`CommercialCatalogVersion`); a API passa a ler o catálogo do banco, com
 * vigência, estados de publicação e histórico de preços. Mudar o conteúdo
 * aqui exige uma nova versão — a migração e o teste de integridade comparam
 * o JSON canônico.
 *
 * Valores em estado de proposta: nada aqui ativa módulo, altera assinatura ou
 * gera cobrança. Sem dependências externas.
 */

export type CommercialCatalogStatus = 'draft' | 'proposal' | 'published' | 'retired'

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
  | 'vendas_pdv'
  | 'gestao_fiscal'
  | 'ecommerce'
  | 'gestao_equipe'
  | 'inteligencia_empresarial'
  | 'governanca_avancada'
  | 'whatsapp'

export type CommercialAddonId =
  | 'usuario_adicional'
  | 'creditos_whatsapp'
  | 'emissao_fiscal'
  | 'armazenamento_adicional'
  | 'empresa_adicional'
  | 'integracoes_premium'
  | 'creditos_ia'
  | 'implantacao_assistida'

export type TraditionalPlanCode = 'FREE' | 'STARTER' | 'PRO' | 'BUSINESS'

export type CommercialCoreDefinition = {
  id: 'core'
  name: string
  description: string
  priceCents: number
  includedUsers: number
  includes: readonly string[]
}

export type CommercialModuleDefinition = {
  id: CommercialModuleId
  name: string
  description: string
  /** `null` = preço ainda não definido; o módulo não pode ser selecionado. */
  priceCents: number | null
  availability: CommercialAvailability
  availabilityNote?: string
  /** Módulos que precisam estar contratados para este funcionar. */
  requires: readonly CommercialModuleId[]
  /** Áreas do sistema cobertas pelo módulo (auditoria MOD-01). */
  includes: readonly string[]
  /** Custos que não estão no valor mensal do módulo. */
  excludedCosts?: string
}

export type CommercialAddonDefinition = {
  id: CommercialAddonId
  name: string
  unit: string
  /** Recorrente (mensal) ou consumo (por uso, sempre com limite e autorização). */
  billing: 'recurring' | 'usage'
  /** `null` enquanto o valor não foi definido. */
  priceCents: number | null
  availability: CommercialAvailability
}

/**
 * Composição proposta dos planos tradicionais (D5). Interna: não é publicada
 * nem aplicada até a validação (MOD-03/MOD-08). O Nexo Core — segurança,
 * isolamento, permissões e auditoria — está em todos os planos.
 */
export type TraditionalPlanComposition = {
  plan: TraditionalPlanCode
  modules: readonly CommercialModuleId[]
  validated: false
}

export type CommercialCatalog = {
  version: string
  currency: 'BRL'
  billingInterval: 'month'
  trialDays: number
  core: CommercialCoreDefinition
  modules: readonly CommercialModuleDefinition[]
  addons: readonly CommercialAddonDefinition[]
  planComposition: readonly TraditionalPlanComposition[]
  users: { min: number; max: number }
}

export const COMMERCIAL_CATALOG_VERSION = '2026-12-07.modular-v2'

const CATALOG: CommercialCatalog = {
  version: COMMERCIAL_CATALOG_VERSION,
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
      'Cadastro básico de clientes',
    ],
  },
  modules: [
    {
      id: 'comercial_crm',
      name: 'Comercial e CRM',
      description: 'Orçamentos, indicações e relacionamento com clientes.',
      priceCents: 1990,
      availability: 'partial',
      availabilityNote: 'Funil de oportunidades e leads ainda não disponível.',
      requires: [],
      includes: ['/quotes', '/referrals'],
    },
    {
      id: 'gestao_servicos',
      name: 'Gestão de serviços',
      description: 'Agenda, ordens de serviço, aceite, retornos e catálogo de serviços.',
      priceCents: 2490,
      availability: 'available',
      requires: [],
      includes: ['/appointments', '/calendar', '/service-orders', '/service-catalog'],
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
    },
    {
      id: 'estoque_produtos',
      name: 'Estoque e produtos',
      description: 'Produtos, variações, kits, contagens, movimentações e histórico de preço e custo.',
      priceCents: 2490,
      availability: 'available',
      requires: [],
      includes: ['/inventory'],
    },
    {
      id: 'compras_fornecedores',
      name: 'Compras e fornecedores',
      description: 'Fornecedores, pedidos de compra e recebimentos.',
      priceCents: 1990,
      availability: 'available',
      requires: ['estoque_produtos'],
      includes: ['/purchases'],
    },
    {
      id: 'vendas_pdv',
      name: 'Vendas e PDV',
      description: 'Pedidos de venda, caixa, separação, expedição, devoluções e monitor de vendas.',
      priceCents: null,
      availability: 'available',
      availabilityNote: 'Validado em ambiente local; homologação pendente. Cobrança do pedido usa o Financeiro, se contratado.',
      requires: ['estoque_produtos'],
      includes: ['/sales-orders', '/pos', '/picking'],
    },
    {
      id: 'gestao_fiscal',
      name: 'Gestão fiscal',
      description: 'Organização de documentos fiscais: rascunhos e notas de entrada vinculadas às compras.',
      priceCents: null,
      availability: 'partial',
      availabilityNote: 'Sem emissão: a emissão por provedor é cobrada por consumo, à parte.',
      requires: [],
      includes: ['/fiscal'],
    },
    {
      id: 'ecommerce',
      name: 'E-commerce',
      description: 'Anúncios e integração com marketplaces e lojas virtuais.',
      priceCents: 3990,
      availability: 'unavailable',
      availabilityNote: 'Em preparação. Ainda não há anúncios, canais nem integração com marketplaces.',
      requires: ['vendas_pdv', 'financeiro'],
      includes: [],
    },
    {
      id: 'gestao_equipe',
      name: 'Gestão de equipe',
      description: 'Pessoas, atribuições, trilhas, avaliações e disponibilidade.',
      priceCents: 1990,
      availability: 'available',
      requires: [],
      includes: ['/people'],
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
    },
    {
      id: 'governanca_avancada',
      name: 'Governança avançada',
      description: 'Rotinas de governança, risco e ações corretivas.',
      priceCents: 2490,
      availability: 'available',
      requires: ['gestao_equipe'],
      includes: ['/governance'],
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
    },
  ],
  addons: [
    { id: 'usuario_adicional', name: 'Usuário adicional', unit: 'usuário/mês', billing: 'recurring', priceCents: 990, availability: 'available' },
    { id: 'creditos_whatsapp', name: 'Créditos de WhatsApp', unit: 'pacote', billing: 'usage', priceCents: null, availability: 'unavailable' },
    { id: 'emissao_fiscal', name: 'Emissão fiscal', unit: 'documento', billing: 'usage', priceCents: null, availability: 'unavailable' },
    { id: 'armazenamento_adicional', name: 'Armazenamento adicional', unit: 'GB/mês', billing: 'recurring', priceCents: null, availability: 'unavailable' },
    { id: 'empresa_adicional', name: 'Empresa adicional', unit: 'empresa/mês', billing: 'recurring', priceCents: null, availability: 'unavailable' },
    { id: 'integracoes_premium', name: 'Integrações premium', unit: 'integração/mês', billing: 'recurring', priceCents: null, availability: 'unavailable' },
    { id: 'creditos_ia', name: 'Créditos de inteligência artificial', unit: 'pacote', billing: 'usage', priceCents: null, availability: 'unavailable' },
    { id: 'implantacao_assistida', name: 'Implantação assistida', unit: 'projeto', billing: 'usage', priceCents: null, availability: 'unavailable' },
  ],
  planComposition: [
    { plan: 'FREE', modules: ['comercial_crm', 'gestao_servicos'], validated: false },
    {
      plan: 'STARTER',
      modules: ['comercial_crm', 'gestao_servicos', 'financeiro', 'estoque_produtos', 'gestao_equipe'],
      validated: false,
    },
    {
      plan: 'PRO',
      modules: [
        'comercial_crm', 'gestao_servicos', 'financeiro', 'estoque_produtos', 'compras_fornecedores',
        'vendas_pdv', 'gestao_fiscal', 'gestao_equipe', 'inteligencia_empresarial', 'whatsapp',
      ],
      validated: false,
    },
    {
      plan: 'BUSINESS',
      modules: [
        'comercial_crm', 'gestao_servicos', 'financeiro', 'estoque_produtos', 'compras_fornecedores',
        'vendas_pdv', 'gestao_fiscal', 'gestao_equipe', 'inteligencia_empresarial', 'governanca_avancada', 'whatsapp',
      ],
      validated: false,
    },
  ],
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

/** Definição semente (código). Em execução, prefira o catálogo vigente do banco (`CommercialCatalogService`). */
export function getCommercialCatalog(): CommercialCatalog {
  return CATALOG
}

/**
 * Proposta de catálogo v3 (A6 da sequência A1–A7), **só em código e em rascunho**.
 *
 * - Não é lida por `CommercialCatalogService` (o fallback de código continua sendo a v2),
 *   não tem migração e não é gravada no banco. Registrar a versão como `DRAFT` é uma
 *   escrita de dados e exige autorização explícita do proprietário, em entrega própria.
 * - Publicar é outra decisão (MOD-07b, `COMMERCIAL_CATALOG_PUBLISHING_ENABLED`).
 * - Preços idênticos aos da v2: a diferença de preços (`diffCatalogPrices`) é vazia.
 *
 * Mudanças em relação à v2, e só estas (o teste confere campo a campo):
 * 1. Financeiro: `/finances`, a página real, entra no `includes`; `/finance` fica como apelido.
 * 2. DB-1a: `/executive-dashboard` sai de Inteligência empresarial, e a tela inicial passa a
 *    ser Core. A descrição do módulo acompanha. **Depende da aprovação formal da DB-1 (7.1 e 7.2).**
 */
export const COMMERCIAL_CATALOG_V3_DRAFT_VERSION = '2026-12-09.modular-v3'

export const COMMERCIAL_CATALOG_V3_DRAFT_CHANGES: Readonly<Record<string, { includes?: readonly string[]; description?: string }>> = {
  financeiro: {
    includes: ['/finances', '/finance', '/expenses', '/invoices', '/financial-ledger', '/financial-health'],
  },
  inteligencia_empresarial: {
    includes: ['/commercial-insights'],
    description: 'Curva ABC e indicadores comerciais.',
  },
}

const CATALOG_V3_DRAFT: CommercialCatalog = deepFreeze({
  ...CATALOG,
  version: COMMERCIAL_CATALOG_V3_DRAFT_VERSION,
  modules: CATALOG.modules.map(module => ({ ...module, ...(COMMERCIAL_CATALOG_V3_DRAFT_CHANGES[module.id] ?? {}) })),
})

/** Proposta v3 em rascunho. Uso restrito a testes e à preparação da entrega de registro. */
export function getCommercialCatalogV3Draft(): CommercialCatalog {
  return CATALOG_V3_DRAFT
}

/** JSON com chaves ordenadas: mesma saída para o objeto do código e para o JSONB lido do banco. */
export function canonicalCatalogJson(value: unknown): string {
  const sort = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sort)
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input as Record<string, unknown>)
          .sort()
          .filter(key => (input as Record<string, unknown>)[key] !== undefined)
          .map(key => [key, sort((input as Record<string, unknown>)[key])]),
      )
    }
    return input
  }
  return JSON.stringify(sort(value))
}

const isPositiveCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** Módulo pode entrar numa seleção: tem preço definido e não está indisponível. */
export function isSellableModule(module: CommercialModuleDefinition): boolean {
  return module.availability !== 'unavailable' && module.priceCents !== null
}

/** Retorna os problemas estruturais do catálogo (lista vazia = válido). */
export function validateCommercialCatalog(catalog: CommercialCatalog): string[] {
  if (!catalog || typeof catalog !== 'object' || !catalog.core || !Array.isArray(catalog.modules)) {
    return ['catálogo: estrutura inválida']
  }
  const errors: string[] = []
  const moduleIds = new Set<string>()

  if (!catalog.version) errors.push('versão ausente')
  if (!isPositiveCents(catalog.core.priceCents)) errors.push('core: preço inválido')
  if (!Number.isSafeInteger(catalog.core.includedUsers) || catalog.core.includedUsers < 1) {
    errors.push('core: usuários incluídos inválidos')
  }
  if (!catalog.users || catalog.users.min !== catalog.core.includedUsers || catalog.users.max < catalog.users.min) {
    errors.push('users: faixa incompatível com o Core')
  }

  for (const module of catalog.modules) {
    if (moduleIds.has(module.id)) errors.push(`${module.id}: id duplicado`)
    moduleIds.add(module.id)
    if (module.priceCents !== null && !isPositiveCents(module.priceCents)) errors.push(`${module.id}: preço inválido`)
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
  for (const addon of catalog.addons ?? []) {
    if (addonIds.has(addon.id)) errors.push(`${addon.id}: id duplicado`)
    addonIds.add(addon.id)
    if (addon.availability !== 'unavailable' && !isPositiveCents(addon.priceCents)) errors.push(`${addon.id}: adicional à venda sem preço`)
    if (addon.priceCents !== null && !isPositiveCents(addon.priceCents)) errors.push(`${addon.id}: preço inválido`)
  }

  const plans = new Set<string>()
  for (const composition of catalog.planComposition ?? []) {
    if (plans.has(composition.plan)) errors.push(`${composition.plan}: composição duplicada`)
    plans.add(composition.plan)
    for (const id of composition.modules) {
      const module = byId.get(id)
      if (!module) errors.push(`${composition.plan}: módulo inexistente ${id}`)
      for (const dependency of module?.requires ?? []) {
        if (!composition.modules.includes(dependency)) errors.push(`${composition.plan}: ${id} exige ${dependency}`)
      }
    }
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

/** Completa a seleção com as dependências obrigatórias e recusa módulos inexistentes ou não vendáveis. */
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
    if (!isSellableModule(module)) return { ok: false, reasonCode: 'module_unavailable', moduleId: id }
    selected.add(module.id)
  }

  const pending = [...selected]
  while (pending.length) {
    const current = byId.get(pending.shift() as string) as CommercialModuleDefinition
    for (const dependency of current.requires) {
      if (selected.has(dependency)) continue
      const required = byId.get(dependency) as CommercialModuleDefinition
      if (!isSellableModule(required)) {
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
    const price = module.priceCents as number
    lines.push({ kind: 'module', id, name: module.name, quantity: 1, unitCents: price, totalCents: price })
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
    lines,
    totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
    users: input.users,
    addedDependencies: selection.addedDependencies,
  }
}

/** Visão pública: sem composição interna dos planos nem rotas. */
export function toPublicCommercialCatalog(catalog: CommercialCatalog, status: CommercialCatalogStatus) {
  return {
    version: catalog.version,
    status,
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
      billing: addon.billing,
      priceCents: addon.priceCents,
      availability: addon.availability,
    })),
  }
}
