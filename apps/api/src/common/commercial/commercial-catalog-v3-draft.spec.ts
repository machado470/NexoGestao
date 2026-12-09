import { readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import {
  COMMERCIAL_CATALOG_V3_DRAFT_CHANGES,
  COMMERCIAL_CATALOG_V3_DRAFT_VERSION,
  COMMERCIAL_CATALOG_VERSION,
  canonicalCatalogJson,
  getCommercialCatalog,
  getCommercialCatalogV3Draft,
  validateCommercialCatalog,
} from './commercial-catalog'
import { catalogContentHash, diffCatalogPrices } from './commercial-catalog.service'

const v2 = getCommercialCatalog()
const v3 = getCommercialCatalogV3Draft()

describe('proposta de catálogo v3 (A6), só em código e em rascunho', () => {
  it('é válida, tem versão própria e hash diferente da v2', () => {
    expect(validateCommercialCatalog(v3)).toEqual([])
    expect(v3.version).toBe(COMMERCIAL_CATALOG_V3_DRAFT_VERSION)
    expect(v3.version).not.toBe(COMMERCIAL_CATALOG_VERSION)
    expect(catalogContentHash(v3)).not.toBe(catalogContentHash(v2))
  })

  it('mantém todos os preços da v2 (diferença de preços vazia)', () => {
    expect(diffCatalogPrices(v2, v3)).toEqual([])
  })

  it('só muda o autorizado: Financeiro com /finances e a DB-1a em Inteligência empresarial', () => {
    const strip = (catalog: typeof v2) => JSON.parse(canonicalCatalogJson({ ...catalog, version: null }))
    const a = strip(v2)
    const b = strip(v3)
    // Fora dos módulos, nada muda: Core, complementos, composição dos planos, usuários, teste grátis.
    expect({ ...b, modules: null }).toEqual({ ...a, modules: null })
    expect(b.modules.map((m: any) => m.id)).toEqual(a.modules.map((m: any) => m.id))

    const changed: Record<string, string[]> = {}
    a.modules.forEach((before: any, index: number) => {
      const after = b.modules[index]
      const fields = Object.keys({ ...before, ...after }).filter(
        key => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
      )
      if (fields.length) changed[before.id] = fields.sort()
    })
    expect(changed).toEqual({
      financeiro: ['includes'],
      inteligencia_empresarial: ['description', 'includes'],
    })
    expect(Object.keys(COMMERCIAL_CATALOG_V3_DRAFT_CHANGES).sort()).toEqual(Object.keys(changed).sort())
  })

  it('Financeiro passa a listar a página real /finances e mantém /finance como apelido', () => {
    const financeiro = v3.modules.find(module => module.id === 'financeiro')!
    expect(financeiro.includes).toContain('/finances')
    expect(financeiro.includes).toContain('/finance')
    const before = v2.modules.find(module => module.id === 'financeiro')!
    for (const route of before.includes) expect(financeiro.includes).toContain(route)
  })

  it('DB-1a: a tela inicial não pertence a nenhum módulo; /commercial-insights continua no módulo', () => {
    for (const module of v3.modules) expect(module.includes).not.toContain('/executive-dashboard')
    const ie = v3.modules.find(module => module.id === 'inteligencia_empresarial')!
    expect(ie.includes).toEqual(['/commercial-insights'])
    expect(ie.priceCents).toBe(v2.modules.find(module => module.id === 'inteligencia_empresarial')!.priceCents)
    // A v2 em vigor continua igual: versões do catálogo são imutáveis.
    expect(v2.modules.find(module => module.id === 'inteligencia_empresarial')!.includes).toContain('/executive-dashboard')
  })

  it('é imutável', () => {
    expect(Object.isFrozen(v3)).toBe(true)
    expect(Object.isFrozen(v3.modules[0])).toBe(true)
  })

  it('não é lida pelo serviço do catálogo nem gravada por migração (sem autorização)', () => {
    const service = readFileSync(path.join(__dirname, 'commercial-catalog.service.ts'), 'utf8')
    expect(service).not.toMatch(/getCommercialCatalogV3Draft|COMMERCIAL_CATALOG_V3_DRAFT/)
    const migrationsDir = path.resolve(__dirname, '../../../../../prisma/migrations')
    expect(existsSync(migrationsDir)).toBe(true)
    for (const dir of readdirSync(migrationsDir)) {
      const file = path.join(migrationsDir, dir, 'migration.sql')
      if (!existsSync(file)) continue
      expect(readFileSync(file, 'utf8')).not.toContain('modular-v3')
    }
  })
})
