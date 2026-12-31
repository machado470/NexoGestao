import { join } from 'path'
import { permissionsInventory, routeMetadataInventory } from './permissions-inventory'
import { FINANCE_READER_ROLES } from './finance-roles'
import { COMMERCIAL_AREA_RULES, COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS, CO1_RULE_PREFIXES, FI1_RULE_PREFIXES, GV1_RULE_PREFIXES, buildAreaRoles, classifyRoutePath, classifyRoutePathWith, commercialGuardApplies, moduleRoleAccess } from '../common/commercial/commercial-entitlements'

/**
 * §35 — regressão de permissões de TODAS as rotas HTTP da API (metadados reais dos controladores). Qualquer mudança de
 * papel ou guarda aparece na fotografia (`__snapshots__`) e precisa ser revista; as regras abaixo não podem quebrar.
 */
const CANONICAL = ['ADMIN', 'CONTRACTOR', 'MANAGER', 'STAFF', 'VIEWER']
// Rotas sem login: autenticação, saúde, catálogos públicos de planos e módulos, primeiro administrador e webhooks assinados.
const PUBLIC = [
  'GET /auth/google', 'GET /auth/google/callback', 'GET /auth/google/status', 'GET /billing/catalog', 'GET /billing/plans', 'GET /health',
  'GET /health/liveness', 'GET /health/readiness', 'POST /auth/accept-invite', 'POST /auth/forgot-password',
  'POST /auth/google/bff-login', 'POST /auth/login', 'POST /auth/register', 'POST /auth/resend-email-verification',
  'POST /auth/reset-password', 'POST /auth/verify-email', 'POST /billing/webhook', 'POST /bootstrap/first-admin',
  'POST /payments/webhook/stripe',
  // §36: customer-facing approval links (token in the body, @Public, throttled) — found once every controller file is scanned.
  'POST /quote-approval/respond', 'POST /quote-approval/view', 'POST /service-acceptance/respond', 'POST /service-acceptance/view',
]
const FINANCE_PREFIXES = ['finance', 'expenses', 'launches', 'payments']

describe('API permissions inventory (§35)', () => {
  const inventory = permissionsInventory(join(__dirname, '..'))
  const isJwt = (guards: string[]) => guards.includes('JwtAuthGuard')

  it('covers every controller route', () => {
    expect(inventory.length).toBeGreaterThan(250)
    expect(new Set(inventory.map((r) => `${r.route}|${r.controller}`)).size).toBe(inventory.length)
  })

  it('only canonical roles exist (no OPERADOR/FINANCEIRO or any other alias)', () => {
    const used = new Set(inventory.flatMap((r) => r.roles))
    expect([...used].filter((role) => !CANONICAL.includes(role))).toEqual([])
  })

  it('declared roles are enforced: a route with @Roles has RolesGuard (unless it lists every role)', () => {
    const decorative = inventory.filter((r) => r.roles.length && r.roles.length < CANONICAL.length && !r.guards.includes('RolesGuard'))
    expect(decorative.map((r) => r.route)).toEqual([])
  })

  it('only the known public routes skip authentication', () => {
    const open = inventory.filter((r) => !isJwt(r.guards))
    expect(open.map((r) => r.route).filter((route) => !PUBLIC.includes(route))).toEqual([])
    expect(inventory.filter((r) => PUBLIC.includes(r.route)).every((r) => !r.roles.length)).toBe(true)
  })

  it('commercial catalog administration (MOD-07a) is platform-only: every route needs a session, ADMIN and the platform allowlist', () => {
    const routes = inventory.filter((r) => r.route.includes(' /admin/commercial/catalog'))
    expect(routes.length).toBe(5)
    const weak = routes.filter((r) => !isJwt(r.guards) || !r.guards.includes('PlatformAdminGuard') || !r.guards.includes('ActiveUserGuard') || r.roles.join(',') !== 'ADMIN')
    expect(weak.map((r) => r.route)).toEqual([])
  })

  it('MOD-03a: every API route belongs to a commercial area (Nexo Core or a catalog module)', () => {
    const unclassified = inventory.filter((r) => !classifyRoutePath(r.route.split(' ')[1]))
    expect(unclassified.map((r) => r.route)).toEqual([])
  })

  it('MOD-03a: entitlement projection is platform-only; the tenant view needs a session and takes no organization parameter', () => {
    const admin = inventory.filter((r) => /^GET \/admin\/commercial\/(tenants\/:orgId\/entitlements|entitlements\/impact(\/summary)?)$/.test(r.route))
    expect(admin).toHaveLength(3)
    expect(admin.filter((r) => !r.guards.includes('PlatformAdminGuard') || r.roles.join(',') !== 'ADMIN').map((r) => r.route)).toEqual([])
    const tenant = inventory.filter((r) => r.route === 'GET /commercial/entitlements')
    expect(tenant).toHaveLength(1)
    expect(isJwt(tenant[0].guards)).toBe(true)
  })

  it('P2 da #1316: leitura entre organizações só em rota da plataforma; as rotas de projeção e a visão comercial a usam', () => {
    const routes = routeMetadataInventory(join(__dirname, '..'))
    const crossTenant = routes.filter((r) => r.interceptors.includes('PlatformCrossTenantReadInterceptor'))
    expect(crossTenant.filter((r) => !r.guards.includes('PlatformAdminGuard') || !r.authenticated || r.roles.join(',') !== 'ADMIN' || !r.route.startsWith('GET ')).map((r) => r.route)).toEqual([])
    expect(crossTenant.map((r) => r.route).sort()).toEqual([
      'GET /admin/commercial/entitlements/impact',
      'GET /admin/commercial/entitlements/impact/summary',
      'GET /admin/commercial/tenants',
      'GET /admin/commercial/tenants/:orgId/entitlements',
    ])
  })

  it('MOD-03a (Codex P2 na #1315): rotas sem sessão (@Public, webhooks, links de clientes) não dão permissão a papel nenhum', () => {
    const routes = routeMetadataInventory(join(__dirname, '..'))
    const unauthenticated = routes.filter((r) => !r.authenticated)
    // Os callbacks do WhatsApp e o webhook da Stripe são públicos e caem em módulos.
    expect(unauthenticated.map((r) => r.route)).toEqual(expect.arrayContaining(['POST /payments/webhook/stripe']))
    expect(unauthenticated.some((r) => r.route.startsWith('POST /whatsapp/') || r.route.startsWith('GET /whatsapp/'))).toBe(true)

    const areaRoles = buildAreaRoles(routes)
    const granted = (id: string) => ({ id: id as any, effective: { granted: true, source: 'legacy_full_access' as const } })
    // WhatsApp autenticado é só ADMIN; financeiro é ADMIN/MANAGER.
    expect(['ADMIN', 'MANAGER', 'STAFF', 'VIEWER'].filter((role) => moduleRoleAccess(granted('whatsapp'), role, areaRoles).role)).toEqual(['ADMIN'])
    expect(['ADMIN', 'MANAGER', 'STAFF', 'VIEWER'].filter((role) => moduleRoleAccess(granted('financeiro'), role, areaRoles).role)).toEqual(['ADMIN', 'MANAGER'])

    // Invariante: o cálculo com todas as rotas é igual ao cálculo só com as autenticadas.
    const onlyAuthenticated = buildAreaRoles(routes.filter((r) => r.authenticated))
    const serialize = (m: ReturnType<typeof buildAreaRoles>) => JSON.stringify([...m].map(([k, v]) => [k, v.anyRole, [...v.roles].sort()]).sort())
    expect(serialize(areaRoles)).toBe(serialize(onlyAuthenticated))
  })

  describe('A7: guarda comercial por módulo só em rota autenticada de módulo (commercialGuardApplies)', () => {
    const routes = routeMetadataInventory(join(__dirname, '..'))

    it('autenticação: nenhuma rota sem sessão é elegível, e as conhecidas (webhooks, links de clientes, WhatsApp) estão cobertas', () => {
      const unauthenticated = routes.filter((r) => !r.authenticated)
      expect(unauthenticated.filter((r) => commercialGuardApplies(r).applies).map((r) => r.route)).toEqual([])
      expect(unauthenticated.every((r) => commercialGuardApplies(r).reason === 'unauthenticated')).toBe(true)
      const names = unauthenticated.map((r) => r.route)
      expect(names).toEqual(expect.arrayContaining([
        'POST /payments/webhook/stripe', 'POST /billing/webhook',
        'POST /quote-approval/respond', 'POST /quote-approval/view', 'POST /service-acceptance/respond', 'POST /service-acceptance/view',
      ]))
      expect(names.some((r) => / \/whatsapp\//.test(r))).toBe(true)
      // Toda rota @Public() fica fora, qualquer que seja a área de módulo em que caia.
      expect(routes.filter((r) => r.isPublic && commercialGuardApplies(r).applies)).toEqual([])
    })

    it('autenticação: toda rota elegível exige sessão (JwtAuthGuard) e não é @Public', () => {
      const eligible = routes.filter((r) => commercialGuardApplies(r).applies)
      expect(eligible.length).toBeGreaterThan(0)
      expect(eligible.filter((r) => !r.authenticated || r.isPublic || !r.guards.includes('JwtAuthGuard')).map((r) => r.route)).toEqual([])
    })

    it('autorização: rotas da plataforma (PlatformAdminGuard), /admin e o restante do Core nunca são elegíveis', () => {
      const platform = routes.filter((r) => r.guards.includes('PlatformAdminGuard'))
      expect(platform.length).toBeGreaterThan(0)
      expect(platform.filter((r) => commercialGuardApplies(r).applies).map((r) => r.route)).toEqual([])
      const core = routes.filter((r) => r.authenticated && classifyRoutePath(r.path) === 'core')
      expect(core.every((r) => commercialGuardApplies(r).reason === 'core')).toBe(true)
    })

    it('autorização: a guarda comercial não muda o RBAC — os papéis por módulo são os das rotas elegíveis', () => {
      const serialize = (m: ReturnType<typeof buildAreaRoles>) => JSON.stringify([...m].filter(([k]) => k !== 'core').map(([k, v]) => [k, v.anyRole, [...v.roles].sort()]).sort())
      const eligibleOnly = buildAreaRoles(routes.filter((r) => commercialGuardApplies(r).applies))
      expect(serialize(eligibleOnly)).toBe(serialize(buildAreaRoles(routes)))
    })

    it('regressão: toda rota tem decisão, nenhuma não classificada, e as razões são só as quatro previstas', () => {
      const reasons = new Set(routes.map((r) => commercialGuardApplies(r).reason))
      expect(routes.filter((r) => commercialGuardApplies(r).reason === 'unclassified').map((r) => r.route)).toEqual([])
      expect([...reasons].every((reason) => ['unauthenticated', 'core', 'module'].includes(reason))).toBe(true)
    })
  })

  describe('GV-1 (aprovada em 08/12/2026): só as duas rotas autorizadas mudam de área', () => {
    const routes = routeMetadataInventory(join(__dirname, '..'))
    const rulesBefore = COMMERCIAL_AREA_RULES.filter((rule) => !(GV1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))

    it('a diferença entre a classificação anterior e a atual, sobre TODAS as rotas reais, é exatamente a autorizada', () => {
      const changed = routes
        .filter((r) => classifyRoutePathWith(rulesBefore, r.path) !== classifyRoutePath(r.path))
        .map((r) => `${r.route}: ${classifyRoutePathWith(rulesBefore, r.path)} -> ${classifyRoutePath(r.path)}`)
        .sort()
      expect(changed).toEqual([
        'GET /governance/operational-state: governanca_avancada -> core',
        'GET /risk/explain/person/:personId: governanca_avancada -> gestao_equipe',
      ])
    })

    it('papéis e guardas das duas rotas continuam os mesmos (RBAC intacto)', () => {
      const pick = (route: string) => inventory.filter((r) => r.route === route).map((r) => `${r.roles.join(',')} | ${r.guards.join(',')}`)
      expect(pick('GET /governance/operational-state')).toEqual(['ADMIN,MANAGER,STAFF,VIEWER | ActiveUserGuard,JwtAuthGuard,RolesGuard'])
      expect(pick('GET /risk/explain/person/:personId')).toEqual(['ADMIN,MANAGER | JwtAuthGuard,RolesGuard'])
    })

    it('papéis por área (buildAreaRoles) são iguais antes e depois da GV-1', () => {
      const areaRolesWith = (rules: typeof COMMERCIAL_AREA_RULES) => {
        const areas = new Map<string, { anyRole: boolean; roles: Set<string> }>()
        for (const r of routes) {
          if (!r.authenticated) continue
          const area = classifyRoutePathWith(rules, r.path)
          if (!area) continue
          const entry = areas.get(area) ?? { anyRole: false, roles: new Set<string>() }
          if (!r.roles.length) entry.anyRole = true
          r.roles.forEach((role) => entry.roles.add(role))
          areas.set(area, entry)
        }
        return JSON.stringify([...areas].map(([k, v]) => [k, v.anyRole, [...v.roles].sort()]).sort())
      }
      // A CO-1 (Lote F) muda a área de outra rota; fica fora desta comparação, que é só da sua própria mudança.
      const withoutCo1 = (rules: typeof COMMERCIAL_AREA_RULES) => rules.filter((rule) => !(CO1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))
      expect(areaRolesWith(withoutCo1(rulesBefore))).toBe(areaRolesWith(withoutCo1(COMMERCIAL_AREA_RULES)))
      // e o cálculo de produção (buildAreaRoles) é o mesmo cálculo com as regras atuais
      const current = JSON.stringify([...buildAreaRoles(routes)].map(([k, v]) => [k, v.anyRole, [...v.roles].sort()]).sort())
      expect(current).toBe(areaRolesWith(COMMERCIAL_AREA_RULES))
    })

    it('Governança avançada continua com o restante de /governance, /risk e /corrective-actions', () => {
      const governance = routes.filter((r) => classifyRoutePath(r.path) === 'governanca_avancada').map((r) => r.route).sort()
      expect(governance).toEqual([
        'GET /corrective-actions/person/:personId',
        'GET /governance/auto-score',
        'GET /governance/runs',
        'GET /governance/runs/latest',
        'GET /governance/summary',
        'GET /risk/customers/:customerId',
        'GET /risk/people/:personId',
        'POST /corrective-actions/:id/resolve',
        'POST /corrective-actions/person/:personId/reassess',
        'POST /governance/actions/execute',
      ])
    })
  })

  describe('FI-1 (aprovada em 08/12/2026): só as 11 rotas do ciclo da cobrança mudam de área', () => {
    const routes = routeMetadataInventory(join(__dirname, '..'))
    const rulesBefore = COMMERCIAL_AREA_RULES.filter((rule) => !(FI1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))
    const CYCLE = [
      'DELETE /finance/charges/:id',
      'GET /finance/charges',
      'GET /finance/charges/:id',
      'GET /finance/payments/:id',
      'GET /payments/charges',
      'PATCH /finance/charges/:id',
      'POST /finance/charges',
      'POST /finance/charges/:chargeId/pay',
      'POST /finance/charges/:chargeId/remind',
      'POST /finance/charges/:id/cancel',
      'POST /payments/charges/:chargeId/pay',
    ]
    // Comercial · Lote A: rotas novas do mesmo ciclo. Nascem na mesma área da cobrança, para que ver, ajustar, reembolsar e desfazer andem juntos.
    const ORDER_CLOSING = [
      'GET /finance/charges/order-settlements/:orderId',
      'GET /finance/charges/suspended',
      'POST /finance/charges/:id/reconcile',
      'POST /finance/payments/:id/refunds',
      'POST /finance/payments/refunds/:id/reverse',
    ]

    it('a diferença sobre TODAS as rotas reais é exatamente o ciclo aprovado (financeiro -> gestao_servicos)', () => {
      const changed = routes
        .filter((r) => classifyRoutePathWith(rulesBefore, r.path) !== classifyRoutePath(r.path))
        .map((r) => `${r.route}: ${classifyRoutePathWith(rulesBefore, r.path)} -> ${classifyRoutePath(r.path)}`)
        .sort()
      expect(changed).toEqual([...CYCLE, ...ORDER_CLOSING].map((route) => `${route}: financeiro -> gestao_servicos`).sort())
    })

    it('papéis e guardas do ciclo continuam os mesmos (ADMIN/MANAGER; OperationalStateGuard onde já havia)', () => {
      const rows = inventory.filter((r) => CYCLE.includes(r.route)).map((r) => `${r.route} | ${r.roles.join(',')} | ${r.guards.join(',')}`).sort()
      expect(rows).toEqual([
        // F2 · Lote 12.1: exclusão (desativada, 405) alinhada ao administrador, como na tela.
        'DELETE /finance/charges/:id | ADMIN | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'GET /finance/charges | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'GET /finance/charges/:id | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'GET /finance/payments/:id | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'GET /payments/charges | ADMIN,MANAGER | JwtAuthGuard,RolesGuard',
        'PATCH /finance/charges/:id | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'POST /finance/charges | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'POST /finance/charges/:chargeId/pay | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'POST /finance/charges/:chargeId/remind | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'POST /finance/charges/:id/cancel | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
        'POST /payments/charges/:chargeId/pay | ADMIN,MANAGER | JwtAuthGuard,OperationalStateGuard,RolesGuard',
      ])
    })

    it('papéis por área são iguais antes e depois da FI-1', () => {
      const areaRolesWith = (rules: typeof COMMERCIAL_AREA_RULES) => {
        const areas = new Map<string, { anyRole: boolean; roles: Set<string> }>()
        for (const r of routes) {
          if (!r.authenticated) continue
          const area = classifyRoutePathWith(rules, r.path)
          if (!area) continue
          const entry = areas.get(area) ?? { anyRole: false, roles: new Set<string>() }
          if (!r.roles.length) entry.anyRole = true
          r.roles.forEach((role) => entry.roles.add(role))
          areas.set(area, entry)
        }
        return JSON.stringify([...areas].map(([k, v]) => [k, v.anyRole, [...v.roles].sort()]).sort())
      }
      // A CO-1 (Lote F) muda a área de outra rota; fica fora desta comparação, que é só da sua própria mudança.
      const withoutCo1 = (rules: typeof COMMERCIAL_AREA_RULES) => rules.filter((rule) => !(CO1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))
      expect(areaRolesWith(withoutCo1(rulesBefore))).toBe(areaRolesWith(withoutCo1(COMMERCIAL_AREA_RULES)))
    })

    it('fluxo OS -> cobrança -> recebimento: nenhuma rota do fluxo fica no Financeiro', () => {
      const flow = ['POST /service-orders/:id/generate-charge', 'GET /finance/charges', 'GET /finance/charges/:id', 'POST /finance/charges/:chargeId/pay', 'POST /finance/charges/:id/cancel', 'GET /finance/payments/:id']
      const areas = flow.map((route) => {
        const found = routes.find((r) => r.route === route)
        expect(found).toBeDefined()
        return `${route}: ${classifyRoutePath(found!.path)}`
      })
      expect(areas.filter((line) => !line.endsWith(': gestao_servicos') && !line.endsWith(': core'))).toEqual([])
    })

    it('decisão 5.2: cada dependência extra aponta para uma rota real e autenticada', () => {
      for (const entry of COMMERCIAL_ROUTE_EXTRA_REQUIREMENTS) {
        const found = routes.find((r) => r.route === entry.route)
        expect([entry.route, Boolean(found?.authenticated)]).toEqual([entry.route, true])
      }
    })
  })

  it('financial routes (finance, expenses, launches, payments) are only for finance readers (ADMIN/MANAGER)', () => {
    const financial = inventory.filter((r) => FINANCE_PREFIXES.includes(r.route.split(' /')[1].split('/')[0]) && !PUBLIC.includes(r.route))
    expect(financial.length).toBeGreaterThan(25)
    const wide = financial.filter((r) => !r.roles.length || r.roles.some((role) => !FINANCE_READER_ROLES.has(role)) || !isJwt(r.guards) || !r.guards.includes('RolesGuard'))
    expect(wide.map((r) => `${r.route} ${r.roles.join(',')}`)).toEqual([])
  })

  it('governance reads match /governance/* (§34): CONTRACTOR never reads governance or executive reports', () => {
    const gov = inventory.filter((r) => /^GET \/(governance|reports)(\/|$)/.test(r.route))
    expect(gov.length).toBeGreaterThan(5)
    expect(gov.filter((r) => !r.roles.length || r.roles.includes('CONTRACTOR')).map((r) => r.route)).toEqual([])
  })

  it('customer data (§37): /customers/* and /risk/customers/* declare roles and never include CONTRACTOR', () => {
    const customer = inventory.filter((r) => /^[A-Z]+ \/(customers|risk\/customers)(\/|$)/.test(r.route))
    expect(customer.length).toBeGreaterThan(8)
    expect(customer.filter((r) => !r.roles.length || r.roles.includes('CONTRACTOR') || !r.guards.includes('RolesGuard')).map((r) => r.route)).toEqual([])
  })

  describe('CO-1 (Lote F): leitura mínima de responsáveis no Core', () => {
    const routes = routeMetadataInventory(join(__dirname, '..'))
    const rulesBefore = COMMERCIAL_AREA_RULES.filter((rule) => !(CO1_RULE_PREFIXES as readonly string[]).includes(rule.prefix))
    const areaRolesWith = (rules: typeof COMMERCIAL_AREA_RULES) => {
      const areas = new Map<string, { anyRole: boolean; roles: Set<string> }>()
      for (const r of routes) {
        if (!r.authenticated) continue
        const area = classifyRoutePathWith(rules, r.path)
        if (!area) continue
        const entry = areas.get(area) ?? { anyRole: false, roles: new Set<string>() }
        if (!r.roles.length) entry.anyRole = true
        r.roles.forEach((role) => entry.roles.add(role))
        areas.set(area, entry)
      }
      return new Map([...areas].map(([k, v]) => [k, `${v.anyRole}|${[...v.roles].sort().join(',')}`]))
    }

    it('a diferença sobre TODAS as rotas reais é exatamente GET /people/assignees (gestao_equipe -> core)', () => {
      const changed = routes
        .filter((r) => classifyRoutePathWith(rulesBefore, r.path) !== classifyRoutePath(r.path))
        .map((r) => `${r.route}: ${classifyRoutePathWith(rulesBefore, r.path)} -> ${classifyRoutePath(r.path)}`)
      expect(changed).toEqual(['GET /people/assignees: gestao_equipe -> core'])
    })

    it('RBAC intacto: papéis e guardas da leitura continuam os mesmos; o CRUD de /people segue só ADMIN', () => {
      const pick = (route: string) => inventory.filter((r) => r.route === route).map((r) => `${r.roles.join(',')} | ${r.guards.join(',')}`)
      expect(pick('GET /people/assignees')).toEqual(['ADMIN,MANAGER,STAFF,VIEWER | JwtAuthGuard,RolesGuard'])
      expect(pick('GET /people')).toEqual(['ADMIN | JwtAuthGuard,RolesGuard'])
      // F2 · Lote 9 (aprovado em 23/12): gestores leem o resumo operacional, com dados administrativos retirados.
      expect(pick('GET /people/operational-summary')).toEqual(['ADMIN,MANAGER | JwtAuthGuard,RolesGuard'])
      expect(pick('GET /people/:personId/agenda-availability')).toEqual(['ADMIN | JwtAuthGuard,RolesGuard'])
      const equipe = routes.filter((r) => classifyRoutePath(r.path) === 'gestao_equipe' && r.path.startsWith('/people'))
      expect(equipe.length).toBeGreaterThan(0)
      expect(equipe.map((r) => r.route)).not.toContain('GET /people/assignees')
    })

    it('papéis por área: o Core já atendia os quatro papéis; só a Gestão de equipe deixa de listar papéis vindos da leitura', () => {
      const before = areaRolesWith(rulesBefore)
      const after = areaRolesWith(COMMERCIAL_AREA_RULES)
      expect(after.get('core')).toBe(before.get('core'))
      for (const [area, roles] of before) {
        if (area === 'gestao_equipe') continue
        expect([area, after.get(area)]).toEqual([area, roles])
      }
      // STAFF e VIEWER vinham só da leitura; o módulo continua aberto a todos os papéis (anyRole) e o direito efetivo não muda (teste abaixo).
      // F2 · Lote 12: o resumo da própria pessoa (Meu perfil) fica na Gestão de equipe e atende os quatro papéis.
      expect(after.get('gestao_equipe')).toBe('true|ADMIN,MANAGER,STAFF,VIEWER')
    })

    it('direito efetivo por papel (moduleRoleAccess) é o mesmo antes e depois, em todos os módulos e papéis', () => {
      const build = (rules: typeof COMMERCIAL_AREA_RULES) => {
        const areas = new Map<string, { anyRole: boolean; roles: Set<string> }>()
        for (const r of routes) {
          if (!r.authenticated) continue
          const area = classifyRoutePathWith(rules, r.path)
          if (!area) continue
          const entry = areas.get(area) ?? { anyRole: false, roles: new Set<string>() }
          if (!r.roles.length) entry.anyRole = true
          r.roles.forEach((role) => entry.roles.add(role))
          areas.set(area, entry)
        }
        return areas
      }
      const before = build(rulesBefore)
      const after = build(COMMERCIAL_AREA_RULES)
      const decisions = (areaRoles: ReturnType<typeof build>) =>
        [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((id) =>
          ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR'].map((role) => `${id}:${role}:${moduleRoleAccess({ id, effective: { granted: true } } as never, role, areaRoles as never).role}`),
        )
      expect(decisions(after)).toEqual(decisions(before))
    })

    it('guarda (A7): a leitura de responsáveis nunca recebe guarda de módulo', () => {
      expect(commercialGuardApplies({ path: '/people/assignees', authenticated: true })).toEqual({ applies: false, area: 'core', reason: 'core' })
      expect(commercialGuardApplies({ path: '/people/operational-summary', authenticated: true })).toEqual({ applies: true, area: 'gestao_equipe', reason: 'module' })
    })
  })

  it('matches the reviewed inventory snapshot', () => {
    expect(inventory.map((r) => `${r.route} | ${r.roles.join(',') || '-'} | ${r.guards.join(',') || '-'}`)).toMatchSnapshot()
  })
})
