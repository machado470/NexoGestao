/**
 * Lote F — a OS funciona sem o módulo Estoque.
 *
 * Do lado da API, a OS não depende do Estoque: o módulo de OS não importa nada de `commerce`
 * (onde ficam produtos, reservas e baixas), e nenhuma rota do fluxo da OS (criar, atribuir,
 * executar, concluir, gerar e receber a cobrança) pertence ao Estoque. A dependência é só no
 * sentido contrário (reservas apontam para a OS). No web, a seção de materiais degrada sem
 * Estoque (commercial-module-gate). Com o MOD-03b ligado, a guarda de módulo nunca recusaria uma
 * etapa da OS por falta de Estoque.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { routeMetadataInventory } from '../auth/permissions-inventory'
import { classifyRoutePath } from '../common/commercial/commercial-entitlements'

describe('Lote F: OS sem o módulo Estoque', () => {
  const routes = routeMetadataInventory(join(__dirname, '..'))

  it('o módulo de OS não importa produtos, reservas ou baixas de estoque', () => {
    const offenders: string[] = []
    for (const file of readdirSync(__dirname).filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'))) {
      const source = readFileSync(join(__dirname, file), 'utf8')
      for (const m of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        if (/(^|\/)commerce(\/|$)/.test(m[1])) offenders.push(`${file}: ${m[1]}`)
      }
      if (/stockReservation|stockMovement|productStock/i.test(source)) offenders.push(`${file}: acesso direto ao estoque`)
    }
    expect(offenders).toEqual([])
  })

  it('nenhuma rota de /service-orders pertence ao Estoque', () => {
    const os = routes.filter((r) => r.path.startsWith('/service-orders'))
    expect(os.length).toBeGreaterThan(5)
    expect(os.filter((r) => classifyRoutePath(r.path) !== 'gestao_servicos').map((r) => r.route)).toEqual([])
  })

  it('o fluxo da OS até o recebimento só usa Gestão de serviços e Core', () => {
    const flow = routes.filter((r) =>
      ['/service-orders', '/finance/charges', '/finance/payments', '/people/assignees', '/customers'].some((prefix) => r.path === prefix || r.path.startsWith(`${prefix}/`)),
    )
    const areas = new Set(flow.map((r) => classifyRoutePath(r.path)))
    // /finance/charges/stats|export|automation|revenue-by-month são relatórios do Financeiro, fora do fluxo da OS.
    areas.delete('financeiro')
    expect([...areas].sort()).toEqual(['core', 'gestao_servicos'])
  })

  it('as reservas de material apontam para a OS, nunca o contrário', () => {
    const reservations = routes.filter((r) => r.path.includes('reservation'))
    expect(reservations.length).toBeGreaterThan(0)
    expect([...new Set(reservations.map((r) => classifyRoutePath(r.path)))]).toEqual(['estoque_produtos'])
  })
})
