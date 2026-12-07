import {
  CommercialCatalog,
  canonicalCatalogJson,
  getCommercialCatalog,
  quoteCustomPlan,
  resolveModuleSelection,
  toPublicCommercialCatalog,
  validateCommercialCatalog,
} from './commercial-catalog'

const catalog = getCommercialCatalog()

const withModules = (patch: (modules: any[]) => any[]): CommercialCatalog =>
  ({ ...catalog, modules: patch(catalog.modules.map(module => ({ ...module }))) }) as CommercialCatalog

describe('catálogo comercial modular', () => {
  it('é estruturalmente válido e segue a proposta Nexo Modular V2 com as decisões D1–D3', () => {
    expect(validateCommercialCatalog(catalog)).toEqual([])
    expect(catalog.core).toMatchObject({ priceCents: 3990, includedUsers: 2 })
    expect(catalog.core.includes).toContain('Cadastro básico de clientes')
    expect(Object.fromEntries(catalog.modules.map(module => [module.id, module.priceCents]))).toEqual({
      comercial_crm: 1990,
      gestao_servicos: 2490,
      financeiro: 2990,
      estoque_produtos: 2490,
      compras_fornecedores: 1990,
      vendas_pdv: null,
      gestao_fiscal: null,
      ecommerce: 3990,
      gestao_equipe: 1990,
      inteligencia_empresarial: 2990,
      governanca_avancada: 2490,
      whatsapp: 1990,
    })
    expect(catalog.modules.find(module => module.id === 'comercial_crm')?.includes).not.toContain('/customers')
    expect(catalog.addons.find(addon => addon.id === 'usuario_adicional')?.priceCents).toBe(990)
    expect(catalog.addons.find(addon => addon.id === 'emissao_fiscal')).toMatchObject({ billing: 'usage', availability: 'unavailable' })
  })

  it('compõe os planos tradicionais sem validação e com dependências satisfeitas (D5)', () => {
    expect(catalog.planComposition.map(item => item.plan)).toEqual(['FREE', 'STARTER', 'PRO', 'BUSINESS'])
    expect(catalog.planComposition.every(item => item.validated === false)).toBe(true)
    const business = catalog.planComposition.find(item => item.plan === 'BUSINESS')
    expect(business?.modules).toContain('governanca_avancada')
    expect(business?.modules).not.toContain('ecommerce')
  })

  it('é imutável em tempo de execução', () => {
    expect(Object.isFrozen(catalog)).toBe(true)
    expect(Object.isFrozen(catalog.core)).toBe(true)
    expect(Object.isFrozen(catalog.modules[0])).toBe(true)
    expect(Object.isFrozen(catalog.planComposition[0].modules)).toBe(true)
  })

  it('serializa de forma canônica, independente da ordem das chaves', () => {
    expect(canonicalCatalogJson({ b: 1, a: { d: [2, { y: 1, x: 0 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"x":0,"y":1}]},"b":1}')
    expect(canonicalCatalogJson(JSON.parse(canonicalCatalogJson(catalog)))).toBe(canonicalCatalogJson(catalog))
  })

  it('detecta dependência inexistente, circular, preço inválido e composição incoerente', () => {
    const missing = withModules(modules =>
      modules.map(module => (module.id === 'whatsapp' ? { ...module, requires: ['nao_existe'] } : module)),
    )
    expect(validateCommercialCatalog(missing)).toContain('whatsapp: dependência inexistente nao_existe')

    const circular = withModules(modules =>
      modules.map(module => (module.id === 'estoque_produtos' ? { ...module, requires: ['compras_fornecedores'] } : module)),
    )
    expect(validateCommercialCatalog(circular).some(error => error.startsWith('dependência circular'))).toBe(true)

    const negative = withModules(modules =>
      modules.map(module => (module.id === 'financeiro' ? { ...module, priceCents: -1 } : module)),
    )
    expect(validateCommercialCatalog(negative)).toContain('financeiro: preço inválido')

    const incoherent = {
      ...catalog,
      planComposition: [{ plan: 'FREE', modules: ['compras_fornecedores'], validated: false }],
    } as unknown as CommercialCatalog
    expect(validateCommercialCatalog(incoherent)).toContain('FREE: compras_fornecedores exige estoque_produtos')
    expect(validateCommercialCatalog(null as any)).toEqual(['catálogo: estrutura inválida'])
  })

  it('inclui dependências obrigatórias automaticamente', () => {
    expect(resolveModuleSelection(catalog, ['governanca_avancada', 'compras_fornecedores'])).toEqual({
      ok: true,
      modules: ['estoque_produtos', 'compras_fornecedores', 'gestao_equipe', 'governanca_avancada'],
      addedDependencies: [
        { moduleId: 'gestao_equipe', requiredBy: 'governanca_avancada' },
        { moduleId: 'estoque_produtos', requiredBy: 'compras_fornecedores' },
      ],
    })
  })

  it('recusa módulo inexistente, indisponível ou sem preço definido', () => {
    expect(resolveModuleSelection(catalog, ['modulo_fantasma'])).toEqual({ ok: false, reasonCode: 'unknown_module', moduleId: 'modulo_fantasma' })
    expect(resolveModuleSelection(catalog, ['ecommerce'])).toEqual({ ok: false, reasonCode: 'module_unavailable', moduleId: 'ecommerce' })
    expect(resolveModuleSelection(catalog, ['vendas_pdv'])).toEqual({ ok: false, reasonCode: 'module_unavailable', moduleId: 'vendas_pdv' })
  })

  it('calcula a estimativa com Core, módulos e usuários adicionais em centavos', () => {
    const quote = quoteCustomPlan(catalog, { modules: ['gestao_servicos', 'financeiro', 'financeiro'], users: 4 })
    expect(quote).toMatchObject({ ok: true, totalCents: 3990 + 2490 + 2990 + 2 * 990, users: 4 })
    if ('lines' in quote) {
      expect(quote.lines.map(line => [line.id, line.quantity, line.totalCents])).toEqual([
        ['core', 1, 3990],
        ['gestao_servicos', 1, 2490],
        ['financeiro', 1, 2990],
        ['usuario_adicional', 2, 1980],
      ])
    }
    expect(quoteCustomPlan(catalog, { modules: [], users: 2 })).toMatchObject({ ok: true, totalCents: 3990 })
  })

  it.each([1, 101, 2.5, Number.NaN])('recusa quantidade de usuários fora da faixa (%p)', users => {
    expect(quoteCustomPlan(catalog, { modules: [], users })).toEqual({ ok: false, reasonCode: 'invalid_users' })
  })

  it('não expõe composição interna nem rotas na visão pública', () => {
    const view = toPublicCommercialCatalog(catalog, 'proposal')
    const serialized = JSON.stringify(view)
    expect(view.status).toBe('proposal')
    expect(serialized).not.toContain('planComposition')
    expect(serialized).not.toContain('/sales-orders')
    expect(view.modules.find(module => module.id === 'ecommerce')).toMatchObject({ availability: 'unavailable' })
    expect(view.modules.find(module => module.id === 'vendas_pdv')).toMatchObject({ priceCents: null })
    expect(view.modules.find(module => module.id === 'whatsapp')?.excludedCosts).toMatch(/Tarifas/)
  })
})
