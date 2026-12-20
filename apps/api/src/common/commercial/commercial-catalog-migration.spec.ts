import { readFileSync } from 'fs'
import { join } from 'path'
import { canonicalCatalogJson, getCommercialCatalog } from './commercial-catalog'
import { catalogContentHash } from './commercial-catalog.service'

/**
 * MOD-02b: a versão semente gravada pela migração precisa ser exatamente a
 * definição do código. Se alguém mudar o catálogo sem criar nova versão, este
 * teste falha (e o serviço recusaria a linha por hash divergente).
 */
const sql = readFileSync(
  join(__dirname, '../../../../../prisma/migrations/20261221090000_commercial_catalog_persistence/migration.sql'),
  'utf8',
)

describe('migração do catálogo comercial (MOD-02b)', () => {
  const catalog = getCommercialCatalog()
  const seed = /\$catalog\$([\s\S]*?)\$catalog\$::jsonb,\s*'([0-9a-f]{64})'/.exec(sql)

  it('grava a definição canônica do código e o hash correspondente', () => {
    expect(seed).not.toBeNull()
    const [, json, hash] = seed as RegExpExecArray
    expect(json).toBe(canonicalCatalogJson(catalog))
    expect(hash).toBe(catalogContentHash(catalog))
    expect(sql).toContain(`'${catalog.version}'`)
  })

  it('registra no histórico o preço de cada item da versão, com nulo para preço a definir', () => {
    const rows = [...sql.matchAll(/\('(CORE|MODULE|ADDON)'(?:::"CommercialItemKind")?, '([a-z_]+)', (NULL|\d+)\)/g)].map(
      ([, kind, key, amount]) => [kind, key, amount === 'NULL' ? null : Number(amount)],
    )
    expect(rows).toEqual([
      ['CORE', 'core', catalog.core.priceCents],
      ...catalog.modules.map(module => ['MODULE', module.id, module.priceCents]),
      ...catalog.addons.map(addon => ['ADDON', addon.id, addon.priceCents]),
    ])
  })

  it('preserva Plan e Subscription: nenhum UPDATE ou DELETE nessas tabelas', () => {
    expect(sql).not.toMatch(/UPDATE\s+"Plan"/i)
    expect(sql).not.toMatch(/UPDATE\s+"Subscription"/i)
    expect(sql).not.toMatch(/DELETE\s+FROM/i)
    expect(sql).toContain("'PLAN_BASELINE'")
    expect(sql).toContain("'LEGACY_BASELINE'")
  })
})
