/**
 * Valor de unidades que saem do pedido, por devolução ou cancelamento: preço × quantidade com rateio proporcional do
 * desconto, arredondado para baixo (nunca passa do que foi cobrado). Frete não é rateado.
 */
export function returnCreditCents(unitPriceCents: number, quantity: number, subtotalCents: number, discountCents: number) {
  if (subtotalCents <= 0) return 0;
  const gross = BigInt(unitPriceCents) * BigInt(quantity);
  return Number((gross * BigInt(subtotalCents - discountCents)) / BigInt(subtotalCents));
}

/**
 * O valor é acumulado por item (unidades devolvidas e canceladas até aqui, arredondado uma vez): sair em partes nunca perde
 * centavos. Quando o pedido inteiro saiu, a última parte recebe o resto, e a soma é o que foi cobrado (itens − desconto).
 * Uma só conta para registrar e para mostrar o valor antes de confirmar.
 */
export function returnCredits(
  order: { subtotalCents: number; discountCents: number },
  orderLines: Array<{ id: string; quantity: number; returnedQuantity: number; canceledQuantity: number; unitPriceCents: number }>,
  previousCreditCents: number,
  lines: Array<{ orderLineId: string; quantity: number }>,
) {
  const byId = new Map(orderLines.map((l) => [l.id, l]));
  const gone = new Map(orderLines.map((l) => [l.id, l.returnedQuantity + l.canceledQuantity]));
  const credits = lines.map((l) => {
    const line = byId.get(l.orderLineId)!, before = gone.get(line.id)!;
    gone.set(line.id, before + l.quantity);
    const upTo = (units: number) => returnCreditCents(line.unitPriceCents, units, order.subtotalCents, order.discountCents);
    return upTo(before + l.quantity) - upTo(before);
  });
  if (credits.length && orderLines.every((l) => gone.get(l.id)! >= l.quantity)) {
    const remainder = order.subtotalCents - order.discountCents - previousCreditCents - credits.reduce((sum, cents) => sum + cents, 0);
    if (remainder > 0) credits[credits.length - 1] += remainder;
  }
  return credits;
}
