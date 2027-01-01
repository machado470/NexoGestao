import { join } from 'path'
import type { UserRole } from '@prisma/client'
import { routeMetadataInventory } from './permissions-inventory'
import { grantsAccess } from './role-access'

const ROLES: UserRole[] = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR']
/** Decisão escrita à mão, para não usar a função como prova dela mesma. */
const REDUCTIONS = ['ADMIN>MANAGER', 'ADMIN>STAFF', 'ADMIN>VIEWER', 'MANAGER>STAFF']
const PAIRS = ROLES.flatMap(from => ROLES.map(to => [from, to] as const))

describe('role changes that grant access (CFG-01)', () => {
  it.each(PAIRS)('%s -> %s follows the reviewed decision', (from, to) => {
    expect(grantsAccess(from, to)).toBe(from !== to && !REDUCTIONS.includes(`${from}>${to}`))
  })

  // Reproduz os guardas reais: o RolesGuard aceita ADMIN em toda rota; o JwtAuthGuard recusa CONTRACTOR onde ele não é
  // declarado; rota sem papel aceita os demais. A regra pode ser mais severa que isto, nunca mais frouxa.
  const routes = routeMetadataInventory(join(__dirname, '..')).filter(route => route.authenticated)
  const admits = (role: UserRole, route: (typeof routes)[number]) => {
    if (role === 'CONTRACTOR') return route.roles.includes('CONTRACTOR')
    if (!route.roles.length || !route.guards.includes('RolesGuard')) return true
    return role === 'ADMIN' || route.roles.includes(role)
  }
  it.each(PAIRS.filter(([from, to]) => from !== to && !grantsAccess(from, to)))('%s -> %s opens no route', (from, to) => {
    expect(routes.filter(route => admits(to, route) && !admits(from, route)).map(route => route.route)).toEqual([])
  })
})
