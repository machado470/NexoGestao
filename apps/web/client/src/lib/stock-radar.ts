import type { Restock } from "@shared/commerce";

export type RadarItem = Restock["items"][number];
export type RadarKey = "restock" | "rupture" | "reserved" | "damaged";

/** Recortes do resumo oficial de reposição. A situação e a sugestão são da API; aqui só se filtra. */
export const radarViews: readonly { key: RadarKey; label: string; empty: string; match: (item: RadarItem) => boolean }[] = [
  { key: "restock", label: "A repor", empty: "Nenhum produto precisa de reposição pelas regras atuais.", match: item => item.suggestedQuantity > 0 },
  { key: "rupture", label: "Em ruptura", empty: "Nenhum produto com consumo está sem saldo.", match: item => item.status === "RUPTURE" },
  { key: "reserved", label: "Com reservas", empty: "Nenhuma unidade reservada.", match: item => item.reservedQuantity > 0 },
  { key: "damaged", label: "Com avaria", empty: "Nenhuma unidade avariada.", match: item => item.damagedQuantity > 0 },
];

export function radarTotals(items: readonly RadarItem[] | undefined) {
  if (!items) return null;
  return Object.fromEntries(radarViews.map(view => [view.key, items.filter(view.match).length])) as Record<RadarKey, number>;
}

/** Saldo depois da movimentação digitada. null enquanto a quantidade não é válida. */
export function stockPreview(input: { onHand: number; reserved: number; direction: "IN" | "OUT"; quantity: number | null }) {
  const available = input.onHand - input.reserved;
  if (input.quantity === null) return { available, after: null, exceeds: false };
  const after = input.onHand + (input.direction === "IN" ? input.quantity : -input.quantity);
  return { available, after, exceeds: input.direction === "OUT" && input.quantity > available };
}
