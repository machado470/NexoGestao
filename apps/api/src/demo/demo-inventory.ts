/**
 * Lote D — inventário SOMENTE LEITURA das empresas que geraram a demonstração oficial
 * (`POST /demo/bootstrap/live`, §38/AUD-02). Serve para escolher, na homologação, uma empresa
 * de demonstração já existente para validar a jornada da OS (cobrar, receber e cancelar pela OS)
 * sem criar empresa, usuário ou cobrança nova.
 *
 * Só lê: `idempotencyRecord` (escopo DEMO_BOOTSTRAP), `user`, `serviceOrder` e `charge`, por
 * agregação. Devolve apenas identificadores e contagens — nenhum nome, e-mail, telefone ou valor.
 * Usado por `scripts/commercial/entitlements-impact.mjs --demo`, dentro da transação READ ONLY.
 */

export const DEMO_BOOTSTRAP_SCOPE = 'DEMO_BOOTSTRAP'
export const DEMO_BOOTSTRAP_KEY = 'live'

/** Cobranças que ainda podem ser recebidas ou canceladas pela OS. */
const OPEN_CHARGE_STATUSES = ['PENDING', 'OVERDUE'] as const
/** OS que ainda aceitam operação (as concluídas também geram cobrança; as canceladas não). */
const ACTIVE_SERVICE_ORDER_STATUSES = ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'DONE'] as const

type GroupCount = { orgId: string; status?: string; _count: { _all: number } }

/** Parte do cliente Prisma usada aqui (o cliente da transação também serve). */
export interface DemoInventoryClient {
  idempotencyRecord: { findMany(args: unknown): Promise<Array<{ orgId: string; status: string; createdAt: Date; updatedAt: Date }>> }
  user: { groupBy(args: unknown): Promise<GroupCount[]> }
  serviceOrder: { groupBy(args: unknown): Promise<GroupCount[]> }
  charge: { groupBy(args: unknown): Promise<GroupCount[]> }
}

export interface DemoOrganizationInventory {
  orgId: string
  /** Estado do registro de idempotência: COMPLETED, FAILED (parcial) ou PROCESSING. */
  demoStatus: string
  generatedAt: string
  /** Usuários ADMIN ou MANAGER ativos: quem pode entrar e operar a jornada (só a contagem). */
  activeManagers: number
  activeServiceOrders: number
  serviceOrderCharges: { open: number; paid: number; canceled: number }
  /** Demonstração concluída, alguém para entrar e ao menos uma cobrança de OS em aberto. */
  reusableForServiceOrderJourney: boolean
}

export interface DemoInventory {
  scope: typeof DEMO_BOOTSTRAP_SCOPE
  organizations: number
  reusable: number
  items: DemoOrganizationInventory[]
}

const countBy = (rows: GroupCount[], status?: string) => {
  const map = new Map<string, number>()
  for (const row of rows) {
    if (status !== undefined && row.status !== status) continue
    map.set(row.orgId, (map.get(row.orgId) ?? 0) + row._count._all)
  }
  return map
}

export async function demoInventory(db: DemoInventoryClient): Promise<DemoInventory> {
  const records = await db.idempotencyRecord.findMany({
    where: { scope: DEMO_BOOTSTRAP_SCOPE, key: DEMO_BOOTSTRAP_KEY },
    select: { orgId: true, status: true, createdAt: true, updatedAt: true },
    orderBy: { createdAt: 'desc' },
  })
  if (records.length === 0) return { scope: DEMO_BOOTSTRAP_SCOPE, organizations: 0, reusable: 0, items: [] }
  const orgIds = records.map((r) => r.orgId)
  const [managers, orders, charges] = await Promise.all([
    db.user.groupBy({ by: ['orgId'], where: { orgId: { in: orgIds }, active: true, role: { in: ['ADMIN', 'MANAGER'] } }, _count: { _all: true } }),
    db.serviceOrder.groupBy({ by: ['orgId'], where: { orgId: { in: orgIds }, status: { in: [...ACTIVE_SERVICE_ORDER_STATUSES] } }, _count: { _all: true } }),
    db.charge.groupBy({ by: ['orgId', 'status'], where: { orgId: { in: orgIds }, serviceOrderId: { not: null } }, _count: { _all: true } }),
  ])
  const managerCount = countBy(managers)
  const orderCount = countBy(orders)
  const open = new Map<string, number>()
  for (const status of OPEN_CHARGE_STATUSES) for (const [org, n] of countBy(charges, status)) open.set(org, (open.get(org) ?? 0) + n)
  const paid = countBy(charges, 'PAID')
  const canceled = countBy(charges, 'CANCELED')

  const items = records.map((record): DemoOrganizationInventory => {
    const item = {
      orgId: record.orgId,
      demoStatus: record.status,
      generatedAt: record.createdAt.toISOString(),
      activeManagers: managerCount.get(record.orgId) ?? 0,
      activeServiceOrders: orderCount.get(record.orgId) ?? 0,
      serviceOrderCharges: { open: open.get(record.orgId) ?? 0, paid: paid.get(record.orgId) ?? 0, canceled: canceled.get(record.orgId) ?? 0 },
    }
    return {
      ...item,
      reusableForServiceOrderJourney: item.demoStatus === 'COMPLETED' && item.activeManagers > 0 && item.serviceOrderCharges.open > 0,
    }
  })
  return { scope: DEMO_BOOTSTRAP_SCOPE, organizations: items.length, reusable: items.filter((i) => i.reusableForServiceOrderJourney).length, items }
}
