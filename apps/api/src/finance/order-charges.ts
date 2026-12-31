import { BadRequestException, ConflictException } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import { writeAudit } from '../common/commercial/authorship'
import { type OrderMoney, readOrderMoney } from '../common/finance/order-money'
import type { OutboxService } from '../outbox/outbox.service'
import type { TimelineService } from '../timeline/timeline.service'

type Tx = Prisma.TransactionClient
export const PAYMENT_LINK_CLOSE_EVENT = 'CHARGE_PAYMENT_LINK_CLOSE'
export const SUSPENDED_CHARGE = {
  code: 'CHARGE_SUSPENDED',
  message: 'A cobrança está acima do que o cliente deve, por causa de um cancelamento, devolução ou pagamento. Ajuste a cobrança antes de continuar.',
}

/** Primeiro degrau da ordem de travas do Comercial: pedido, cobrança, pagamentos e, por fim, produtos. */
export async function lockSalesOrder(tx: Tx, orgId: string, id: string) {
  const [order] = await tx.$queryRaw<Array<{ status: 'OPEN' | 'FULFILLED' | 'CANCELED' }>>`
    SELECT status::text AS status FROM "SalesOrder" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE`
  return order?.status ?? null
}

/**
 * Marca os links abertos da cobrança para encerrar, na mesma transação do que mudou o valor. Quem fala com o provedor é a
 * fila, com novas tentativas; até lá nenhum link novo é emitido para a cobrança.
 */
export async function closePaymentLinks(tx: Tx, outbox: OutboxService, orgId: string, chargeId: string, actorUserId: string | null) {
  const open = await tx.chargePaymentLink.findMany({ where: { orgId, chargeId, status: 'OPEN' }, select: { id: true } })
  for (const link of open) {
    const changed = await tx.chargePaymentLink.updateMany({ where: { id: link.id, orgId, status: 'OPEN' }, data: { status: 'CLOSING' } })
    if (!changed.count) continue
    await outbox.enqueue(tx, {
      orgId, eventType: PAYMENT_LINK_CLOSE_EVENT, aggregateType: 'Charge', aggregateId: chargeId, actorId: actorUserId,
      idempotencyKey: `payment-link-close:${link.id}`, payload: { linkId: link.id },
    })
  }
}

/** O link cai assim que a cobrança passa do correto, antes de alguém confirmar o ajuste. */
export async function closeLinksIfSuspended(tx: Tx, outbox: OutboxService, orgId: string, money: OrderMoney | null, actorUserId: string | null) {
  if (money?.charge?.suspended) await closePaymentLinks(tx, outbox, orgId, money.charge.id, actorUserId)
}

/**
 * Ajusta a cobrança ativa ao que o pedido ainda permite cobrar: diminui, fecha como paga (o recebido já cobre) ou cancela
 * (nada pago e nada devido). Nunca aumenta. O pedido já está travado por quem chama.
 */
export async function adjustOrderCharge(
  tx: Tx,
  deps: { outbox: OutboxService; timeline: TimelineService },
  input: { orgId: string; orderId: string; actorUserId: string | null; reason: string; expectedChargeCents?: number },
) {
  const before = await readOrderMoney(tx, input.orgId, input.orderId)
  const charge = before?.charge
  if (input.expectedChargeCents !== undefined && input.expectedChargeCents !== charge?.correctCents) {
    throw new ConflictException({
      code: 'CHARGE_VALUE_CHANGED',
      message: 'O valor correto da cobrança mudou depois que você abriu esta tela. Nada foi registrado. Confira o novo valor.',
      details: { chargeId: charge?.id ?? null, correctCents: charge?.correctCents ?? null },
    })
  }
  if (!before || !charge?.suspended) return null
  const correctCents = charge.correctCents
  const now = new Date()
  const canceled = correctCents === 0
  const settled = !canceled && correctCents === charge.paidCents
  const lastPayment = settled
    ? await tx.payment.findFirst({ where: { orgId: input.orgId, chargeId: charge.id }, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], select: { paidAt: true } })
    : null
  const changed = await tx.charge.updateMany({
    where: { id: charge.id, orgId: input.orgId, status: charge.status, amountCents: charge.amountCents },
    data: canceled
      ? { status: 'CANCELED', canceledAt: now, canceledByUserId: input.actorUserId, cancellationReason: input.reason }
      : { amountCents: correctCents, ...(settled ? { status: 'PAID' as const, paidAt: lastPayment?.paidAt ?? now } : {}) },
  })
  if (changed.count !== 1) throw new ConflictException('A cobrança foi alterada por outra operação. Nada foi registrado. Tente novamente.')
  await closePaymentLinks(tx, deps.outbox, input.orgId, charge.id, input.actorUserId)
  const after = { status: canceled ? 'CANCELED' : settled ? 'PAID' : charge.status, amountCents: canceled ? charge.amountCents : correctCents }
  const row = await tx.charge.findFirstOrThrow({ where: { id: charge.id, orgId: input.orgId }, select: { customerId: true } })
  const metadata = {
    actorUserId: input.actorUserId, chargeId: charge.id, salesOrderId: input.orderId, reason: input.reason,
    before: { status: charge.status, amountCents: charge.amountCents }, after,
    paidCents: charge.paidCents, netCents: before.netCents,
  }
  await writeAudit(tx, {
    orgId: input.orgId, actorUserId: input.actorUserId, action: 'CHARGE_ADJUSTED', entityType: 'Charge', entityId: charge.id,
    context: 'Cobrança ajustada ao valor do pedido', metadata,
  })
  const event = {
    orgId: input.orgId, action: canceled ? 'CHARGE_CANCELED' : 'CHARGE_UPDATED',
    description: canceled ? `Cobrança ${charge.id} cancelada no ajuste do pedido` : `Cobrança ${charge.id} ajustada ao valor do pedido`,
    customerId: row.customerId, chargeId: charge.id, metadata,
  }
  const saved = await deps.timeline.logInTransaction(event, tx)
  return { chargeId: charge.id, ...after, announce: () => deps.timeline.dispatchPersistedEventWebhook(event, saved.id) }
}

/** Pagamento e lembrete de cobrança de pedido só seguem enquanto ela não passa do correto. */
export function assertNotSuspended(money: OrderMoney | null, chargeId: string) {
  if (money?.charge?.id === chargeId && money.charge.suspended) {
    throw new BadRequestException({ ...SUSPENDED_CHARGE, details: { chargeId, correctCents: money.charge.correctCents } })
  }
}
