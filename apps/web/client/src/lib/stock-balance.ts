import type { Product } from "@shared/commerce";

/** Saldo depois da movimentação digitada. null enquanto a quantidade não é válida. */
export function stockPreview(input: { onHand: number; reserved: number; direction: "IN" | "OUT"; quantity: number | null }) {
  const available = input.onHand - input.reserved;
  if (input.quantity === null) return { available, after: null, exceeds: false };
  const after = input.onHand + (input.direction === "IN" ? input.quantity : -input.quantity);
  return { available, after, exceeds: input.direction === "OUT" && input.quantity > available };
}

type Balance = Pick<Product, "kind" | "onHand" | "reservedQuantity" | "damagedQuantity" | "minQuantity">;

/**
 * Régua de saldo: livre, reservado e avariado em proporção, com a posição do estoque mínimo. null para o que não tem
 * saldo próprio (kit e produto pai). A escala abre espaço para o mínimo quando o saldo está abaixo dele.
 */
export function stockBalance(product: Balance) {
  if (product.kind === "KIT" || product.kind === "PARENT") return null;
  const free = Math.max(0, product.onHand - product.reservedQuantity);
  const scale = Math.max(product.onHand + product.damagedQuantity, product.minQuantity * 1.5, 1);
  const share = (value: number) => (value / scale) * 100;
  return {
    free: share(free),
    reserved: share(product.reservedQuantity),
    damaged: share(product.damagedQuantity),
    minimum: product.minQuantity > 0 ? share(product.minQuantity) : null,
    low: free < product.minQuantity,
  };
}
