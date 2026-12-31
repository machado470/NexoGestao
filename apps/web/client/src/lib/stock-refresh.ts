import type { trpc } from "@/lib/trpc";

/** Tudo que mostra saldo é relido depois de uma operação. Só as consultas que estão na tela voltam à rede na hora. */
export function refreshStock(utils: ReturnType<typeof trpc.useUtils>) {
  const { products, restock, stockProducts, stockSituations, stockProduct, stockRestock, restockDraft, stockMovements } = utils.commerce;
  return Promise.all([products, restock, stockProducts, stockSituations, stockProduct, stockRestock, restockDraft, stockMovements].map(query => query.invalidate()));
}

/** Um pedido, um envio ou uma correção de rastreio muda a fila, a bancada, os envios, a carteira e os indicadores de venda. */
export function refreshShipping(utils: ReturnType<typeof trpc.useUtils>) {
  const { shippingQueue, shippingOrder, shipments, shipment, salesOrders, salesOrder, salesMonitor, salesAbc, salesIndicators, salesIndicatorRecords, salesIndicatorOrder } = utils.commerce;
  return Promise.all([refreshStock(utils), ...[shippingQueue, shippingOrder, shipments, shipment, salesOrders, salesOrder, salesMonitor, salesAbc, salesIndicators, salesIndicatorRecords, salesIndicatorOrder].map(query => query.invalidate())]);
}

/** Uma compra, um recebimento ou um cadastro muda listas, contagens, o fornecedor e a reposição. */
export function refreshPurchases(utils: ReturnType<typeof trpc.useUtils>) {
  const { purchaseOrders, purchaseOrder, supplierDirectory, supplier, supplierProducts } = utils.commerce;
  return Promise.all([refreshStock(utils), ...[purchaseOrders, purchaseOrder, supplierDirectory, supplier, supplierProducts].map(query => query.invalidate())]);
}

/** Um recebimento, um ajuste, um cancelamento de cobrança ou um reembolso muda o dinheiro do pedido, no Financeiro e em Pedidos. */
export function refreshOrderMoney(utils: ReturnType<typeof trpc.useUtils>) {
  return Promise.all([utils.finance.orderSettlement, utils.commerce.salesOrder, utils.commerce.salesOrders].map(query => query.invalidate()));
}
