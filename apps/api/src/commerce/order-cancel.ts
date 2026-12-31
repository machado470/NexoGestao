import { BadRequestException, ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { writeAudit } from "../common/commercial/authorship";
import { type OrderMoney, readOrderMoney } from "../common/finance/order-money";
import type { FinanceService } from "../finance/finance.service";
import { lineParts } from "./kit-revisions";
import { returnCredits } from "./order-credits";
import { releaseReservations } from "./order-reservations";

type Tx = Prisma.TransactionClient;
type Actor = { orgId: string; actorUserId: string; orderId: string };

export function checkReason(value: string, message: string) {
  const reason = value.trim();
  if (reason.length < 3) throw new BadRequestException(message);
  return reason;
}

/** Os valores que a Auditoria guarda antes e depois de cada operação. */
export const auditedMoney = (money: OrderMoney | null) => money && {
  netCents: money.netCents, receivedCents: money.receivedCents, refundedCents: money.refundedCents, toChargeCents: money.toChargeCents, toReturnCents: money.toReturnCents,
  charge: money.charge && { id: money.charge.id, status: money.charge.status, amountCents: money.charge.amountCents },
};

/**
 * Depois que o pedido mudou, na mesma transação: ajusta a cobrança, se a pessoa escolheu, ou só derruba os links do valor
 * antigo e a deixa suspensa. Devolve o aviso do histórico do cliente, para enviar depois de gravar.
 */
export async function settleCharge(
  tx: Tx, finance: FinanceService, money: OrderMoney | null,
  input: Actor & { reason: string; adjustCharge?: boolean; expectedChargeCents?: number },
): Promise<(() => Promise<unknown>) | null> {
  if (input.adjustCharge && (money?.charge || input.expectedChargeCents !== undefined)) {
    const adjusted = await finance.adjustOrderCharge(tx, input);
    return adjusted?.announce ?? null;
  }
  if (money?.charge?.suspended) await finance.closeLinksIfSuspended(tx, input.orgId, money, input.actorUserId);
  return null;
}

/**
 * Cancela unidades ainda não enviadas, com o pedido travado: tira do valor do pedido, libera a reserva (kits por componente)
 * e encerra o pedido quando nada mais será enviado — cancelado sem nenhum envio, concluído com algum.
 * `record` nulo é o cancelamento do pedido inteiro com a gravação nova desligada: muda só a situação e a reserva, como antes.
 */
export async function cancelInTx(
  tx: Tx, finance: FinanceService,
  input: Actor & {
    status: string; reason: string; lines: Array<{ orderLineId: string; quantity: number }> | "ALL";
    adjustCharge: boolean; expectedChargeCents?: number; record: { entryKey: string; requestHash: string } | null;
  },
) {
  const { orgId, actorUserId, orderId, reason, record } = input;
  if (input.status === "CANCELED") throw new ConflictException("O pedido já foi cancelado.");
  if (input.status === "FULFILLED") throw new ConflictException("Pedido já expedido. Registre uma devolução em vez de cancelar.");
  const before = await readOrderMoney(tx, orgId, orderId);
  const order = await tx.salesOrder.findUniqueOrThrow({
    where: { id_orgId: { id: orderId, orgId } },
    select: { subtotalCents: true, discountCents: true, lines: { include: { product: { select: { kind: true } } }, orderBy: { id: "asc" } } },
  });
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const wanted = input.lines === "ALL" ? order.lines.filter((line) => line.pendingQuantity > 0).map((line) => ({ orderLineId: line.id, quantity: line.pendingQuantity })) : input.lines;
  if (new Set(wanted.map((line) => line.orderLineId)).size !== wanted.length) throw new BadRequestException("Informe cada item uma única vez.");
  if (wanted.some((line) => !byId.has(line.orderLineId))) throw new BadRequestException("Há itens que não pertencem a este pedido.");
  const excess = wanted.find((line) => line.quantity > byId.get(line.orderLineId)!.pendingQuantity);
  if (excess) {
    const line = byId.get(excess.orderLineId)!;
    throw new ConflictException(`${line.sku}: só ${line.pendingQuantity} un. ainda podem ser canceladas. O pedido mudou depois que você abriu esta tela. Nada foi registrado.`);
  }

  const now = new Date();
  const partsOf = await lineParts(tx, orgId, order.lines.map((line) => ({ productId: line.productId, kind: line.product.kind, kitRevisionId: line.kitRevisionId })));
  const demand = new Map<string, number>();
  for (const { orderLineId, quantity } of wanted) {
    const line = byId.get(orderLineId)!;
    for (const [productId, units] of partsOf({ productId: line.productId, kind: line.product.kind, kitRevisionId: line.kitRevisionId }, quantity)) {
      demand.set(productId, (demand.get(productId) ?? 0) + units);
    }
  }
  let valueCents = 0;
  if (record) {
    const [returned, canceled] = await Promise.all([
      tx.salesReturn.aggregate({ where: { orgId, salesOrderId: orderId }, _sum: { creditCents: true } }),
      tx.salesOrderCancellation.aggregate({ where: { orgId, salesOrderId: orderId }, _sum: { valueCents: true } }),
    ]);
    const values = returnCredits(order, order.lines, (returned._sum.creditCents ?? 0) + (canceled._sum.valueCents ?? 0), wanted);
    valueCents = values.reduce((sum, cents) => sum + cents, 0);
    for (const { orderLineId, quantity } of wanted) {
      await tx.salesOrderLine.update({ where: { id_orgId: { id: orderLineId, orgId } }, data: { canceledQuantity: { increment: quantity } } });
    }
    const saved = await tx.salesOrderCancellation.create({ data: { orgId, salesOrderId: orderId, reason, valueCents, actorUserId, ...record } });
    await tx.salesOrderCancellationLine.createMany({
      data: wanted.map((line, index) => ({ orgId, cancellationId: saved.id, orderLineId: line.orderLineId, quantity: line.quantity, valueCents: values[index] })),
    });
  }
  const left = order.lines.reduce((sum, line) => sum + line.pendingQuantity, 0) - wanted.reduce((sum, line) => sum + line.quantity, 0);
  const shipped = order.lines.some((line) => line.shippedQuantity > 0);
  if (left === 0) {
    await tx.salesOrder.update({
      where: { id_orgId: { id: orderId, orgId } },
      data: shipped
        ? { status: "FULFILLED", fulfilledAt: now, fulfilledByUserId: actorUserId }
        : { status: "CANCELED", canceledAt: now, canceledByUserId: actorUserId, cancelReason: reason },
    });
  }
  const after = await readOrderMoney(tx, orgId, orderId);
  const announce = await settleCharge(tx, finance, after, input);
  // Produtos por último, na mesma ordem dos envios e das vendas.
  for (const [productId, quantity] of [...demand.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await releaseReservations(tx, {
      orgId, salesOrderId: orderId, productId, quantity, actorUserId, now, piece: (id) => `cancel:${record?.entryKey ?? orderId}:${productId}:${id}`,
    });
  }
  await writeAudit(tx, {
    orgId, actorUserId, action: left === 0 && !shipped ? "SALES_ORDER_CANCELED" : "SALES_ORDER_ITEMS_CANCELED", entityType: "SalesOrder", entityId: orderId,
    context: left === 0 && !shipped ? "Pedido cancelado" : "Itens do pedido cancelados",
    metadata: {
      reason, lines: wanted.map((line) => ({ sku: byId.get(line.orderLineId)!.sku, name: byId.get(line.orderLineId)!.name, quantity: line.quantity })),
      valueCents, chargeAdjusted: announce !== null, before: auditedMoney(before), after: auditedMoney(announce ? await readOrderMoney(tx, orgId, orderId) : after),
    },
  });
  return announce;
}
