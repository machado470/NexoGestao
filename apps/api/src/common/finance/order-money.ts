import type { Prisma } from '@prisma/client'
import type { PrismaService } from '../../prisma/prisma.service'

type Db = Pick<PrismaService | Prisma.TransactionClient, '$queryRaw'>

/** O que aconteceu com o pedido, sem nenhuma conta: é daqui que saem os seis valores. */
export type OrderMoneyFacts = {
  status: 'OPEN' | 'FULFILLED' | 'CANCELED'
  totalCents: number
  returnedCents: number
  canceledItemsCents: number
  charges: Array<{ id: string; status: 'PENDING' | 'PAID' | 'OVERDUE' | 'CANCELED'; amountCents: number; paidCents: number; refundedCents: number }>
}

/**
 * Comercial · Lote A — os seis valores de um pedido, sempre calculados dos fatos. É a única conta: pedido, Financeiro,
 * lembretes, link e telas leem daqui. As travas do banco repetem só o limite da cobrança (sales_order_charge_limit).
 */
export function orderMoney(order: OrderMoneyFacts) {
  const originalCents = order.totalCents
  const returnedCents = order.returnedCents
  const netCents = order.status === 'CANCELED' ? 0 : originalCents - returnedCents - order.canceledItemsCents
  // Pedido todo cancelado: o frete também saiu, então o cancelado é tudo o que não vale mais.
  const canceledCents = originalCents - returnedCents - netCents
  const receivedCents = order.charges.reduce((sum, charge) => sum + charge.paidCents, 0)
  const refundedCents = order.charges.reduce((sum, charge) => sum + charge.refundedCents, 0)

  const active = order.charges.find((charge) => charge.status !== 'CANCELED') ?? null
  const paidCents = active?.paidCents ?? 0
  const open = active !== null && active.status !== 'PAID'
  // Quanto a cobrança ativa pode valer: o que falta do pedido, sem o que outras cobranças receberam, e nunca menos do que ela recebeu.
  const correctCents = Math.max(netCents - (receivedCents - paidCents), paidCents)
  const chargeable = Math.max(0, netCents - receivedCents)
  return {
    originalCents, canceledCents, returnedCents, netCents, receivedCents, refundedCents,
    toChargeCents: !active ? chargeable : open ? Math.max(0, Math.min(active.amountCents, correctCents) - paidCents) : 0,
    toReturnCents: Math.max(0, receivedCents - refundedCents - netCents),
    /** Reembolsado no Stripe antes de a devolução ser registrada: "reembolso a conferir". */
    refundToCheckCents: Math.max(0, netCents - receivedCents + refundedCents) - chargeable,
    charge: active && { id: active.id, status: active.status, amountCents: active.amountCents, paidCents, correctCents, suspended: open && active.amountCents > correctCents },
  }
}
export type OrderMoney = ReturnType<typeof orderMoney>

/** Uma consulta para qualquer número de pedidos. Venda do PDV fica de fora: ela é recebida e reembolsada no caixa. */
export async function readOrdersFacts(db: Db, orgId: string, ids: string[]) {
  if (!ids.length) return new Map<string, OrderMoneyFacts>()
  const rows = await db.$queryRaw<Array<OrderMoneyFacts & { id: string }>>`
    SELECT o.id, o.status::text AS status, o."totalCents",
      (SELECT COALESCE(sum(r."creditCents"), 0)::int FROM "SalesReturn" r WHERE r."salesOrderId" = o.id AND r."orgId" = o."orgId") AS "returnedCents",
      (SELECT COALESCE(sum(x."valueCents"), 0)::int FROM "SalesOrderCancellation" x WHERE x."salesOrderId" = o.id AND x."orgId" = o."orgId") AS "canceledItemsCents",
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'amountCents', c."amountCents", 'paidCents', m.paid, 'refundedCents', m.refunded)), '[]'::jsonb)
        FROM "Charge" c
        CROSS JOIN LATERAL (
          SELECT COALESCE(sum(p."amountCents"), 0) AS paid,
            COALESCE(sum((SELECT sum(f."amountCents") FROM "PaymentRefund" f WHERE f."paymentId" = p.id AND f."orgId" = p."orgId" AND f."reversedAt" IS NULL)), 0) AS refunded
          FROM "Payment" p WHERE p."chargeId" = c.id AND p."orgId" = c."orgId"
        ) m
        WHERE c."salesOrderId" = o.id AND c."orgId" = o."orgId") AS charges
    FROM "SalesOrder" o
    WHERE o."orgId" = ${orgId} AND o.id = ANY(${[...new Set(ids)]}::text[]) AND o.channel <> 'POS'`
  return new Map(rows.map(({ id, ...facts }) => [id, facts]))
}

export async function readOrdersMoney(db: Db, orgId: string, ids: string[]) {
  const facts = await readOrdersFacts(db, orgId, ids)
  return new Map([...facts].map(([id, order]) => [id, orderMoney(order)]))
}

export async function readOrderMoney(db: Db, orgId: string, id: string): Promise<OrderMoney | null> {
  return (await readOrdersMoney(db, orgId, [id])).get(id) ?? null
}
