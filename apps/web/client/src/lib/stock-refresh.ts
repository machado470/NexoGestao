import type { trpc } from "@/lib/trpc";

/** Tudo que mostra saldo é relido depois de uma operação. Só as consultas que estão na tela voltam à rede na hora. */
export function refreshStock(utils: ReturnType<typeof trpc.useUtils>) {
  const { products, restock, stockProducts, stockSituations, stockProduct, stockRestock, restockDraft, stockMovements } = utils.commerce;
  return Promise.all([products, restock, stockProducts, stockSituations, stockProduct, stockRestock, restockDraft, stockMovements].map(query => query.invalidate()));
}

/** Uma compra, um recebimento ou um cadastro muda listas, contagens, o fornecedor e a reposição. */
export function refreshPurchases(utils: ReturnType<typeof trpc.useUtils>) {
  const { purchaseOrders, purchaseOrder, supplierDirectory, supplier, supplierProducts } = utils.commerce;
  return Promise.all([refreshStock(utils), ...[purchaseOrders, purchaseOrder, supplierDirectory, supplier, supplierProducts].map(query => query.invalidate())]);
}
