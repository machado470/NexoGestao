import {
  CommercialCatalog,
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
  it('é estruturalmente válido e segue a proposta Nexo Modular V2', () => {
    expect(validateCommercialCatalog(catalog)).toEqual([])
    expect(catalog.status).toBe('proposal')
    expect(catalog.core).toMatchObject({ priceCents: 3990, includedUsers: 2 })
    expect(Object.fromEntries(catalog.modules.map(module => [module.id, module.priceCents]))).toEqual({
      comercial_crm: 1990,
      gestao_servicos: 2490,
      financeiro: 2990,
      estoque_produtos: 2490,
      compras_fornecedores: 1990,
      ecommerce: 3990,
      gestao_equipe: 1990,
      inteligencia_empresarial: 2990,
      governanca_avancada: 2490,
      whatsapp: 1990,
    })
    expect(catalog.addons.find(addon => addon.id === 'usuario_adicional')?.priceCents).toBe(990)
  })

  it('é imutável em tempo de execução', () => {
    expect(() => {
      ;(catalog.core as any).priceCents = 1
    }).toThrow()
    expect(catalog.core.priceCents).toBe(3990)
  })

  it('detecta dependência inexistente, circular e histórico divergente', () => {
    const missing = withModules(modules =>
      modules.map(module => (module.id === 'whatsapp' ? { ...module, requires: ['nao_existe'] } : module)),
    )
    expect(validateCommercialCatalog(missing)).toContain('whatsapp: dependência inexistente nao_existe')

    const circular = withModules(modules =>
      modules.map(module => (module.id === 'estoque_produtos' ? { ...module, requires: ['compras_fornecedores'] } : module)),
    )
    expect(validateCommercialCatalog(circular).some(error => error.startsWith('dependência circular'))).toBe(true)

    const stale = withModules(modules =>
      modules.map(module => (module.id === 'financeiro' ? { ...module, priceCents: 3490 } : module)),
    )
    expect(validateCommercialCatalog(stale)).toContain('financeiro: histórico não corresponde ao preço atual')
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

  it('recusa módulo inexistente ou indisponível', () => {
    expect(resolveModuleSelection(catalog, ['modulo_fantasma'])).toEqual({
      ok: false,
      reasonCode: 'unknown_module',
      moduleId: 'modulo_fantasma',
    })
    expect(resolveModuleSelection(catalog, ['ecommerce'])).toEqual({
      ok: false,
      reasonCode: 'module_unavailable',
      moduleId: 'ecommerce',
    })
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

  it('não expõe histórico de preços nem fontes internas na visão pública', () => {
    const view = toPublicCommercialCatalog(catalog)
    const serialized = JSON.stringify(view)
    expect(serialized).not.toContain('priceHistory')
    expect(serialized).not.toContain('MOD-08')
    expect(view.modules.find(module => module.id === 'ecommerce')).toMatchObject({ availability: 'unavailable' })
    expect(view.modules.find(module => module.id === 'whatsapp')?.excludedCosts).toMatch(/Tarifas/)
  })
})
