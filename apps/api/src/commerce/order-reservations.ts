import { ConflictException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";

/**
 * Libera parte da reserva de um produto do pedido, da mais nova para a mais antiga, dividindo uma quando só parte dela
 * volta. Quem chama já travou o pedido e percorre os produtos por identificador. `piece` nomeia a parte liberada.
 */
export async function releaseReservations(
  tx: Prisma.TransactionClient,
  input: { orgId: string; salesOrderId: string; productId: string; quantity: number; actorUserId: string; now: Date; piece: (reservationId: string) => string },
) {
  const { orgId, salesOrderId, productId, actorUserId, now } = input;
  let remaining = input.quantity;
  const active = await tx.stockReservation.findMany({
    where: { orgId, salesOrderId, productId, releasedAt: null, consumedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  for (const reservation of active) {
    if (!remaining) break;
    const take = Math.min(remaining, reservation.quantity);
    const whole = take === reservation.quantity;
    const done = await tx.stockReservation.updateMany({
      where: { id: reservation.id, orgId, releasedAt: null, consumedAt: null, quantity: reservation.quantity },
      data: whole ? { releasedAt: now, releasedByUserId: actorUserId } : { quantity: reservation.quantity - take },
    });
    if (!done.count) throw new ConflictException("Uma reserva mudou durante a operação. Tente novamente.");
    if (!whole) {
      await tx.stockReservation.create({
        data: { orgId, productId, salesOrderId, quantity: take, actorUserId, releasedAt: now, releasedByUserId: actorUserId, entryKey: input.piece(reservation.id) },
      });
    }
    remaining -= take;
  }
  if (remaining) throw new ConflictException("As reservas do pedido não cobrem a redução. Nada foi alterado.");
  await tx.inventoryProduct.update({ where: { id_orgId: { id: productId, orgId } }, data: { reservedQuantity: { decrement: input.quantity } } });
}
