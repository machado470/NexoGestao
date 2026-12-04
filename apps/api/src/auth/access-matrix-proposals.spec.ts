import { execSync } from 'child_process'
import { join } from 'path'
import { Reflector } from '@nestjs/core'
import { RolesGuard } from './guards/roles.guard'
import { permissionsInventory } from './permissions-inventory'
import { FINANCE_READER_ROLES } from './finance-roles'
import {
  ACCESS_MATRIX, ACCESS_PROPOSALS_ACTIVE, CANONICAL_ROLES, DATA_CLASS_READERS, RESTRICTED_LABEL, canRead, notificationVisibilityWhere,
  recommendedRoles, redactChargeSignals, redactCommercialPrices, redactServiceOrderChargeState,
} from './access-matrix-proposals'
import { ExceptionsController } from '../exceptions/exceptions.controller'
import { FINANCIAL_NOTIFICATION_TYPES } from '../notifications/notifications.service'

/** §38 — matriz P1–P6: contratos das regras recomendadas, coerência com o inventário real e garantia de que nada está ativo. */
describe('Access matrix P1–P6 (§38, proposals not active)', () => {
  const inventory = permissionsInventory(join(__dirname, '..'))
  const byRoute = new Map(inventory.map((r) => [r.route, r]))
  /** Papéis que a rota aceita hoje ('-' = qualquer usuário autenticado). */
  const acceptedToday = (route: string) => {
    const r = byRoute.get(route)!
    return r.roles.length ? [...r.roles].sort() : [...CANONICAL_ROLES].sort()
  }

  it('nothing is active and no production code imports the proposals', () => {
    expect(ACCESS_PROPOSALS_ACTIVE).toBe(false)
    const importers = execSync(`grep -rl "access-matrix-proposals" ${join(__dirname, '..')} --include=*.ts || true`).toString()
      .split('\n').filter((f) => f && !/\.spec\.ts$/.test(f) && !f.endsWith('access-matrix-proposals.ts'))
    expect(importers).toEqual([])
  })

  it('FINANCIAL readers are exactly the rule in force (§34); every class is a subset of the canonical roles', () => {
    expect([...DATA_CLASS_READERS.FINANCIAL].sort()).toEqual([...FINANCE_READER_ROLES].sort())
    for (const roles of Object.values(DATA_CLASS_READERS)) expect(roles.every((r) => (CANONICAL_ROLES as readonly string[]).includes(r))).toBe(true)
    expect(canRead('FINANCIAL', 'STAFF')).toBe(false)
    expect(canRead('COMMERCIAL', 'STAFF')).toBe(true)
    expect(canRead('COMMERCIAL', 'VIEWER')).toBe(false)
    expect(canRead('OPERATIONAL', 'CONTRACTOR')).toBe(false)
    expect(canRead('FINANCIAL', 'OPERADOR')).toBe(false)
    expect(canRead('FINANCIAL', undefined)).toBe(false)
  })

  it('every route in the matrix exists in the inventory and the "today" column matches what the API accepts', () => {
    for (const item of ACCESS_MATRIX) {
      for (const route of item.routes) {
        expect(byRoute.has(route)).toBe(true)
        // P1/P2/P6 are about payload content (redaction), not route access: the route must accept at least "today".
        expect(item.today.every((role) => acceptedToday(route).includes(role))).toBe(true)
      }
      // The recommendation never widens access.
      expect(item.recommended.every((role) => item.today.includes(role))).toBe(true)
    }
    // P3–P5 are route-access decisions: today the route accepts every authenticated role.
    for (const id of ['P3', 'P4', 'P5']) {
      for (const route of ACCESS_MATRIX.find((i) => i.id === id)!.routes) {
        expect(byRoute.get(route)!.roles).toEqual([])
        expect(recommendedRoles(route)).toEqual(ACCESS_MATRIX.find((i) => i.id === id)!.recommended)
        expect(recommendedRoles(route)).not.toContain('CONTRACTOR')
      }
    }
    // The app's plan gating stays open to every role (P5 recommendation only touches the detail routes).
    for (const route of ['GET /billing/status', 'GET /billing/limits', 'GET /billing/availability']) expect(recommendedRoles(route as any)).toBeUndefined()
  })

  it('P1 contract: charge counts, states and finance actions are removed; aggregated score/state/priority stay', () => {
    const summary = {
      customerId: 'c1', riskScore: 70, riskState: 'RESTRICTED', priority: 'P0', operationalStatus: 'RISCO',
      contributors: ['OVERDUE_CHARGES', 'HIGH_OVERDUE_AMOUNT', 'OVERDUE_SERVICE_ORDERS'],
      breakdown: [
        { code: 'OVERDUE_CHARGES', label: 'Cobranças vencidas', description: '2 cobranças vencidas', points: 30, value: 2, threshold: 1 },
        { code: 'HIGH_OVERDUE_AMOUNT', label: 'Valor vencido alto', description: 'R$ 1.500,00 vencidos', points: 20, value: 150_000, threshold: 100_000 },
        { code: 'OVERDUE_SERVICE_ORDERS', label: 'O.S. atrasadas', description: '1 O.S. atrasada', points: 20, value: 1, threshold: 1 },
      ],
      factors: { overdueCharges: 2, overdueAmountCents: 150_000, pendingChargesWithoutPayment: 1, recentPaymentsReceived: 3, completedServiceOrdersWithoutCharge: 1, overdueServiceOrders: 1 },
      explanation: ['Score final 70, estado operacional RESTRICTED.', 'Cobranças vencidas: +30 pontos.', 'Valor vencido alto: +20 pontos.', 'O.S. atrasadas: +20 pontos.'],
      riskSignal: 'Cobranças vencidas', interventionReason: '2 cobranças vencidas', recommendedActionLabel: 'Revisar cobrança', recommendedActionTarget: 'FINANCES',
    }
    const out = redactChargeSignals(summary)
    expect(out).toMatchObject({ riskScore: 70, riskState: 'RESTRICTED', priority: 'P0', operationalStatus: 'RISCO' })
    expect(out.contributors).toEqual(['OVERDUE_SERVICE_ORDERS'])
    expect(out.breakdown.map((b) => b.code)).toEqual(['OVERDUE_SERVICE_ORDERS'])
    expect(out.factors).toEqual({ overdueCharges: null, overdueAmountCents: null, pendingChargesWithoutPayment: null, recentPaymentsReceived: null, completedServiceOrdersWithoutCharge: null, overdueServiceOrders: 1 })
    expect(out.explanation).toEqual(['Score final 70, estado operacional RESTRICTED.', 'O.S. atrasadas: +20 pontos.'])
    expect(out).toMatchObject({ riskSignal: 'O.S. atrasadas', interventionReason: '1 O.S. atrasada', recommendedActionLabel: null, recommendedActionTarget: null })
    expect(JSON.stringify(out)).not.toMatch(/Cobran|1\.500|150000/)
    // Only financial factors → generic label (the aggregated score already says "something"; no count, no amount).
    const onlyFinance = redactChargeSignals({ ...summary, breakdown: summary.breakdown.slice(0, 1), contributors: ['OVERDUE_CHARGES'] })
    expect(onlyFinance).toMatchObject({ riskSignal: RESTRICTED_LABEL, interventionReason: RESTRICTED_LABEL, breakdown: [] })
    expect(summary.factors.overdueCharges).toBe(2) // input not mutated
  })

  it('P1 contract: the service order keeps "already billed" and loses charge status, dates and the charge action', () => {
    const order = {
      id: 'so1', amountCents: 250_000, status: 'DONE',
      financialSummary: { hasCharge: true, chargeId: 'ch1', chargeStatus: 'OVERDUE', chargeAmountCents: 150_000, chargeDueDate: new Date(), paidAt: null },
      operationalDecision: { chargeOverdue: true, priority: 'P0', operationalStatus: 'RISCO', riskLabel: 'Cobrança vencida vinculada', nextAction: { type: 'select', label: 'Cobrar cliente', reason: 'Cobrança vencida vinculada' } },
    }
    const out: any = redactServiceOrderChargeState(order)
    expect(out.financialSummary).toEqual({ hasCharge: true, chargeId: null, chargeStatus: null, chargeAmountCents: null, chargeDueDate: null, paidAt: null })
    expect(out.operationalDecision).toMatchObject({ chargeOverdue: null, priority: 'P0', riskLabel: RESTRICTED_LABEL, nextAction: { label: 'Abrir detalhe', reason: RESTRICTED_LABEL } })
    expect(order.financialSummary.chargeStatus).toBe('OVERDUE')
  })

  it('P2 contract: VIEWER (and unknown roles) lose prices; ADMIN/MANAGER/STAFF keep them', () => {
    const quote = { id: 'q1', amountCents: 9_900, items: [{ description: 'Item', unitPriceCents: 4_950, quantity: 2 }] }
    for (const role of ['ADMIN', 'MANAGER', 'STAFF']) expect(redactCommercialPrices(quote, role)).toBe(quote)
    for (const role of ['VIEWER', 'CONTRACTOR', '', 'OPERADOR', undefined]) {
      expect(redactCommercialPrices(quote, role)).toEqual({ id: 'q1', amountCents: null, items: [{ description: 'Item', unitPriceCents: null, quantity: 2 }], commercialDataRestricted: true })
    }
  })

  it('P6 contract: non-finance roles filter the finance notification category by the CURRENT role', () => {
    expect(notificationVisibilityWhere('ADMIN')).toEqual({})
    expect(notificationVisibilityWhere('MANAGER')).toEqual({})
    for (const role of ['STAFF', 'VIEWER', 'CONTRACTOR', undefined]) expect(notificationVisibilityWhere(role)).toEqual({ type: { notIn: [...FINANCIAL_NOTIFICATION_TYPES] } })
    expect(FINANCIAL_NOTIFICATION_TYPES).toEqual(expect.arrayContaining(['FINANCIAL_REPORT', 'FINANCIAL_LEDGER_ALERT', 'CHARGE_OVERDUE', 'PAYMENT_RECEIVED']))
  })
})

/** §38 — correção desbloqueada: `POST /exceptions` (pausa a governança da pessoa) só para ADMIN, como a rota canônica. */
describe('POST /exceptions roles (§38)', () => {
  const guard = new RolesGuard(new Reflector())
  const ctx = (method: keyof ExceptionsController, role: string) => ({
    getHandler: () => ExceptionsController.prototype[method], getClass: () => ExceptionsController,
    switchToHttp: () => ({ getRequest: () => ({ user: { role, orgId: 'org-1' } }) }),
  }) as any
  const allows = (method: keyof ExceptionsController, role: string) => {
    try { return guard.canActivate(ctx(method, role)) === true } catch { return false }
  }

  it('only ADMIN creates; VIEWER, CONTRACTOR, STAFF, MANAGER and aliases are refused', () => {
    expect(allows('create', 'ADMIN')).toBe(true)
    for (const role of ['MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR', 'OPERADOR', '']) expect(allows('create', role)).toBe(false)
  })

  it('the read keeps its current access (P4 is an owner decision)', () => {
    for (const role of ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR']) expect(allows('list', role)).toBe(true)
  })

  it('the canonical route has the same rule', () => {
    const inventory = permissionsInventory(join(__dirname, '..'))
    const roles = (route: string) => inventory.find((r) => r.route === route)?.roles
    expect(roles('POST /exceptions')).toEqual(['ADMIN'])
    expect(roles('POST /people/:personId/availability-exceptions')).toEqual(['ADMIN'])
  })
})
