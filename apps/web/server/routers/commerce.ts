import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { catalogPhotoEnabled, storeCatalogPhoto, withCatalogPhotoPreviews } from "../catalogPhotos";
import { adminProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import {
  productInput,
  MAX_CATALOG_PHOTO_BYTES,
  kitInput,
  kitWithdrawalInput,
  productSchema,
  productsSchema,
  movementInput,
  reservationInput,
  reservationSchema,
  reservationListItem,
  movementSchema,
  fiscalInput,
  fiscalSchema,
  fiscalListSchema,
  expenseInput,
  expenseSchema,
  healthSchema,
  salesOrderInput,
  salesOrderChargeInput,
  salesOrderCustomerInput,
  adjustOrderChargeInput,
  cancelItemsInput,
  closingPreviewInput,
  closingPreviewSchema,
  salesReturnInput,
  costHistorySchema,
  productUpdateInput,
  shipmentInput,
  salesOrderChargeFilter,
  benchInput,
  benchSchema,
  shippingQueueInput,
  shippingQueueSchema,
  shipmentsInput,
  shipmentsSchema,
  shipmentDetailSchema,
  shipmentTrackingInput,
  pickingListSchema,
  pickingLookupSchema,
  pickingQueueInput,
  pickingQueueSchema,
  kitCostSchema,
  kitCompositionSchema,
  technicalSheetSchema,
  kitCompositionPreviewSchema,
  kitCompositionInput,
  salesOrderEditInput,
  salesOrderEditPreviewSchema,
  salesIndicatorOrderSchema,
  salesIndicatorRecordsInput,
  salesIndicatorRecordsSchema,
  salesIndicatorsInput,
  salesIndicatorsSchema,
  stockAgingInput,
  stockAgingSchema,
  priceHistorySchema,
  productCategoriesSchema,
  productCategorySchema,
  productCategoryUpdateInput,
  productBrandsSchema,
  productBrandSchema,
  productBrandUpdateInput,
  abcLegacyPolicy,
  abcCategoryView,
  categoryName,
  productImportPreviewSchema,
  productImportResultSchema,
  variantGenerationInput,
  restockSchema,
  stockMovementsInput,
  stockMovementsSchema,
  stockProductSchema,
  stockProductsInput,
  stockRestockInput,
  stockRestockSchema,
  restockDraftInput,
  restockDraftSchema,
  stockSituationsInput,
  stockSituationsSchema,
  commercialInsightsSchema,
  stockCountInput,
  stockDamageInput,
  stockAdjustmentSchema,
  salesMonitorSchema,
  supplierInput,
  supplierSchema,
  supplierDirectoryInput,
  supplierDirectorySchema,
  legacySuppliersInput,
  legacySuppliersSchema,
  supplierDetailSchema,
  supplierProductsInput,
  supplierProductsSchema,
  supplierUpdateInput,
  supplierProductInput,
  purchaseOrdersInput,
  purchaseOrderInput,
  purchaseOrderSchema,
  purchaseOrdersSchema,
  purchaseReceiptInput,
  salesOrderSchema,
  shippedOrderSchema,
  salesOrdersSchema,
  salesOrderStatus,
  abcMetric,
  abcDimension,
  abcSchema,
} from "../../shared/commerce";
async function read(ctx: any, path: string) {
  return unwrapNexoApiResponse(
    await nexoFetch(ctx, `/commerce/${path}`, { method: "GET" })
  );
}
async function patch(ctx: any, path: string, input: unknown) {
  return unwrapNexoApiResponse(
    await nexoFetch(ctx, `/commerce/${path}`, { method: "PATCH", body: JSON.stringify(input) })
  );
}
async function write(ctx: any, path: string, input: unknown) {
  return unwrapNexoApiResponse(
    await nexoFetch(ctx, `/commerce/${path}`, {
      method: "POST",
      body: JSON.stringify(input),
    })
  );
}
/**
 * TEMPORÁRIO: uma aba aberta antes do Lote 5 não sabe dizer se outro envio saiu depois da leitura dela e poderia baixar
 * as mesmas peças duas vezes. A tela dela mostra esta mensagem. Remoção: Plano Mestre, seção 23.1.
 */
function refuseOutdatedTab(): never {
  throw new TRPCError({ code: "CONFLICT", message: "Esta tela é de uma versão anterior. Nada foi enviado agora. Recarregue a página e confira o pedido antes de enviar." });
}
/** ECOM-18: only validated filters are forwarded (never an orgId). */
function stockAgingParams(input: z.infer<typeof stockAgingInput>) {
  const params = new URLSearchParams({ days: String(input.days), status: input.status, sort: input.sort, class: input.class });
  if (input.categoryId) params.set("categoryId", input.categoryId);
  if (input.brandId) params.set("brandId", input.brandId);
  if (input.q) params.set("q", input.q);
  if (input.page) params.set("page", String(input.page));
  return params.toString();
}
/** Comercial · Lote 3: só filtros validados seguem para a API (nunca orgId); campo vazio não é enviado. */
function stockParams(input: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value !== undefined && value !== "") params.set(key, String(value));
  return params.toString();
}
const photoInput = z.string().max(Math.ceil(MAX_CATALOG_PHOTO_BYTES / 3) * 4 + 32).optional();

export const commerceRouter = router({
  catalogPhotoEnabled: adminProcedure.query(() => catalogPhotoEnabled()),
  products: adminProcedure
    .input(
      z.object({
        page: z.number().int().positive().default(1),
        q: z.string().trim().max(120).default(""),
        // ECOM-01: includes subcategories (and variants that inherit the parent's category).
        categoryId: z.string().uuid().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const result = productsSchema.parse(
        await read(ctx, `products?page=${input.page}&q=${encodeURIComponent(input.q)}${input.categoryId ? `&categoryId=${input.categoryId}` : ""}`)
      );
      return { ...result, items: await withCatalogPhotoPreviews(ctx, result.items) };
    }),
  createProduct: adminProcedure
    .input(productInput.extend({ photo: photoInput }))
    .mutation(async ({ ctx, input: { photo, ...input } }) =>
      productSchema.parse(await write(ctx, "products", { ...input, imageUrl: photo ? await storeCatalogPhoto(ctx, photo) : input.imageUrl }))
    ),
  createKit: adminProcedure.input(kitInput.extend({ photo: photoInput })).mutation(async ({ ctx, input: { photo, ...input } }) =>
    productSchema.parse(await write(ctx, "kits", { ...input, imageUrl: photo ? await storeCatalogPhoto(ctx, photo) : input.imageUrl }))
  ),
  withdrawKit: adminProcedure.input(kitWithdrawalInput).mutation(async ({ ctx, input: { kitId, ...input } }) =>
    z.object({ id: z.string() }).parse(await write(ctx, `kits/${encodeURIComponent(kitId)}/withdrawals`, input))
  ),
  reservations: adminProcedure
    .input(z.object({ serviceOrderId: z.string().uuid() }))
    .query(async ({ ctx, input }) =>
      z.array(reservationListItem).parse(await read(ctx, `reservations/${input.serviceOrderId}`))
    ),
  reserve: adminProcedure.input(reservationInput).mutation(async ({ ctx, input }) =>
    reservationSchema.parse(await write(ctx, "reservations", input))
  ),
  releaseReservation: adminProcedure.input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) =>
      reservationSchema.parse(await write(ctx, `reservations/${input.id}/release`, {}))
    ),
  consumeReservation: adminProcedure.input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) =>
      movementSchema.parse(await write(ctx, `reservations/${input.id}/consume`, {}))
    ),
  /** TEMPORÁRIO: telas abertas antes da publicação da PR #1445. Remoção: Plano Mestre, seção 21.1. */
  movements: adminProcedure.query(async ({ ctx }) =>
    z.array(movementSchema.extend({ product: stockMovementsSchema.shape.items.element.shape.product })).parse(await read(ctx, "movements"))
  ),
  // Comercial · Lote 3: leituras do Estoque, filtradas e paginadas na API.
  stockProducts: adminProcedure.input(stockProductsInput).query(async ({ ctx, input }) => {
    const result = productsSchema.parse(await read(ctx, `stock/products?${stockParams(input)}`));
    return { ...result, items: await withCatalogPhotoPreviews(ctx, result.items) };
  }),
  stockSituations: adminProcedure.input(stockSituationsInput).query(async ({ ctx, input }) =>
    stockSituationsSchema.parse(await read(ctx, `stock/situations?${stockParams(input)}`))
  ),
  stockProduct: adminProcedure.input(z.object({ id: z.string().uuid() })).query(async ({ ctx, input }) => {
    const result = stockProductSchema.parse(await read(ctx, `stock/products/${input.id}`));
    return { ...result, product: (await withCatalogPhotoPreviews(ctx, [result.product]))[0] };
  }),
  stockRestock: adminProcedure.input(stockRestockInput).query(async ({ ctx, input }) =>
    stockRestockSchema.parse(await read(ctx, `stock/restock?${stockParams(input)}`))
  ),
  restockDraft: adminProcedure.input(restockDraftInput).query(async ({ ctx, input }) =>
    restockDraftSchema.parse(await read(ctx, `stock/restock/draft?${stockParams(input)}`))
  ),
  stockMovements: adminProcedure.input(stockMovementsInput).query(async ({ ctx, input }) =>
    stockMovementsSchema.parse(await read(ctx, `stock/movements?${stockParams(input)}`))
  ),
  move: adminProcedure
    .input(movementInput)
    .mutation(async ({ ctx, input }) =>
      movementSchema.parse(await write(ctx, "movements", input))
    ),
  fiscalDrafts: adminProcedure.query(async ({ ctx }) =>
    fiscalListSchema.parse(await read(ctx, "fiscal-drafts"))
  ),
  createFiscalDraft: adminProcedure
    .input(fiscalInput)
    .mutation(async ({ ctx, input }) =>
      fiscalSchema.parse(await write(ctx, "fiscal-drafts", input))
    ),
  health: adminProcedure
    .input(
      z.object({
        month: z
          .string()
          .regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
      })
    )
    .query(async ({ ctx, input }) =>
      healthSchema.parse(
        await read(ctx, `health${input.month ? `?month=${input.month}` : ""}`)
      )
    ),
  classifyExpenseCurrency: adminProcedure
    .input(
      z.object({
        id: z.string().min(1).max(100),
        currency: z.string().regex(/^[A-Z]{3}$/),
      })
    )
    .mutation(async ({ ctx, input }) =>
      expenseSchema.parse(await write(ctx, "expenses/currency", input))
    ),
  recordExpense: adminProcedure
    .input(expenseInput)
    .mutation(async ({ ctx, input }) =>
      expenseSchema.parse(await write(ctx, "expenses", input))
    ),
  salesOrders: adminProcedure
    .input(
      z.object({
        page: z.number().int().positive().max(100000).default(1),
        status: salesOrderStatus.optional(),
        q: z.string().trim().max(120).optional(),
        charge: salesOrderChargeFilter.optional(),
      })
    )
    .query(async ({ ctx, input }) =>
      salesOrdersSchema.parse(
        await read(
          ctx,
          `sales-orders?page=${input.page}${input.status ? `&status=${input.status}` : ""}${input.q ? `&q=${encodeURIComponent(input.q)}` : ""}${input.charge ? `&charge=${input.charge}` : ""}`
        )
      )
    ),
  salesOrder: adminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) =>
      salesOrderSchema.parse(await read(ctx, `sales-orders/${input.id}`))
    ),
  createSalesOrder: adminProcedure
    .input(salesOrderInput)
    .mutation(async ({ ctx, input }) =>
      salesOrderSchema.parse(await write(ctx, "sales-orders", input))
    ),
  /** TEMPORÁRIO: ver `pickingQueue`. */
  fulfillSalesOrder: adminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(() => refuseOutdatedTab()),
  chargeSalesOrder: adminProcedure
    .input(salesOrderChargeInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      salesOrderSchema.parse(await write(ctx, `sales-orders/${id}/charge`, input))
    ),
  returnSalesOrder: adminProcedure
    .input(salesReturnInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      salesOrderSchema.parse(await write(ctx, `sales-orders/${id}/returns`, input))
    ),
  /** Lote A: como o pedido e a cobrança ficam depois de cancelar ou devolver, com a mesma conta do registro. */
  closingPreview: adminProcedure
    .input(closingPreviewInput)
    .query(async ({ ctx, input: { id, ...input } }) =>
      closingPreviewSchema.parse(await write(ctx, `sales-orders/${id}/closing-preview`, input))
    ),
  cancelSalesOrderItems: adminProcedure
    .input(cancelItemsInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      salesOrderSchema.parse(await write(ctx, `sales-orders/${id}/cancellations`, input))
    ),
  adjustSalesOrderCharge: adminProcedure
    .input(adjustOrderChargeInput)
    .mutation(async ({ ctx, input: { id, chargeId, ...input } }) =>
      salesOrderSchema.parse(await write(ctx, `sales-orders/${id}/charges/${chargeId}/reconcile`, input))
    ),
  setSalesOrderCustomer: adminProcedure
    .input(salesOrderCustomerInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      salesOrderSchema.parse(await patch(ctx, `sales-orders/${id}/customer`, input))
    ),
  /** TEMPORÁRIO: só as abas anteriores à PR #1446 chamam. Remoção: Plano Mestre, seção 22.2. */
  suppliers: adminProcedure
    .input(legacySuppliersInput)
    .query(async ({ ctx, input }) =>
      legacySuppliersSchema.parse(await read(ctx, `suppliers?page=${input.page}&q=${encodeURIComponent(input.q)}`))
    ),
  supplierDirectory: adminProcedure
    .input(supplierDirectoryInput)
    .query(async ({ ctx, input }) =>
      supplierDirectorySchema.parse(await read(ctx, `suppliers/directory?${stockParams(input)}`))
    ),
  supplier: adminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) =>
      supplierDetailSchema.parse(await read(ctx, `suppliers/${input.id}`))
    ),
  supplierProducts: adminProcedure
    .input(supplierProductsInput)
    .query(async ({ ctx, input: { id, ...input } }) =>
      supplierProductsSchema.parse(await read(ctx, `suppliers/${id}/products?${stockParams(input)}`))
    ),
  createSupplier: adminProcedure
    .input(supplierInput)
    .mutation(async ({ ctx, input }) =>
      supplierSchema.parse(await write(ctx, "suppliers", input))
    ),
  updateSupplier: adminProcedure
    .input(supplierUpdateInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      supplierSchema.parse(await patch(ctx, `suppliers/${id}`, input))
    ),
  linkSupplierProduct: adminProcedure
    .input(supplierProductInput)
    .mutation(async ({ ctx, input: { supplierId, ...input } }) =>
      z
        .object({ id: z.string().uuid() })
        .parse(await write(ctx, `suppliers/${supplierId}/products`, input))
    ),
  purchaseOrders: adminProcedure
    .input(purchaseOrdersInput)
    .query(async ({ ctx, input }) =>
      purchaseOrdersSchema.parse(await read(ctx, `purchase-orders?${stockParams(input)}`))
    ),
  purchaseOrder: adminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) =>
      purchaseOrderSchema.parse(await read(ctx, `purchase-orders/${input.id}`))
    ),
  createPurchaseOrder: adminProcedure
    .input(purchaseOrderInput)
    .mutation(async ({ ctx, input }) =>
      purchaseOrderSchema.parse(await write(ctx, "purchase-orders", input))
    ),
  receivePurchase: adminProcedure
    .input(purchaseReceiptInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      purchaseOrderSchema.parse(await write(ctx, `purchase-orders/${id}/receipts`, input))
    ),
  cancelPurchase: adminProcedure
    .input(z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(500) }))
    .mutation(async ({ ctx, input }) =>
      purchaseOrderSchema.parse(
        await write(ctx, `purchase-orders/${input.id}/cancel`, { reason: input.reason })
      )
    ),
  cancelSalesOrder: adminProcedure
    .input(z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(500) }))
    .mutation(async ({ ctx, input }) =>
      salesOrderSchema.parse(
        await write(ctx, `sales-orders/${input.id}/cancel`, { reason: input.reason })
      )
    ),
  salesMonitor: adminProcedure.query(async ({ ctx }) =>
    salesMonitorSchema.parse(await read(ctx, "sales-monitor"))
  ),
  stockAdjustments: adminProcedure.query(async ({ ctx }) =>
    z.array(stockAdjustmentSchema).parse(await read(ctx, "stock-adjustments"))
  ),
  countStock: adminProcedure
    .input(stockCountInput)
    .mutation(async ({ ctx, input }) =>
      stockAdjustmentSchema.parse(await write(ctx, "stock-counts", input))
    ),
  adjustDamagedStock: adminProcedure
    .input(stockDamageInput)
    .mutation(async ({ ctx, input }) =>
      stockAdjustmentSchema.parse(await write(ctx, "stock-damage", input))
    ),
  insights: adminProcedure
    .input(
      z.object({
        month: z
          .string()
          .regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
      })
    )
    .query(async ({ ctx, input }) =>
      commercialInsightsSchema.parse(
        await read(ctx, `insights${input.month ? `?month=${input.month}` : ""}`)
      )
    ),
  salesIndicators: adminProcedure.input(salesIndicatorsInput).query(async ({ ctx, input }) =>
    salesIndicatorsSchema.parse(await read(ctx, `sales-indicators?${stockParams(input)}`))
  ),
  salesIndicatorRecords: adminProcedure.input(salesIndicatorRecordsInput).query(async ({ ctx, input }) =>
    salesIndicatorRecordsSchema.parse(await read(ctx, `sales-indicators/records?${stockParams(input)}`))
  ),
  salesIndicatorOrder: adminProcedure.input(z.object({ id: z.string().uuid() })).query(async ({ ctx, input }) =>
    salesIndicatorOrderSchema.parse(await read(ctx, `sales-indicators/orders/${input.id}`))
  ),
  restock: adminProcedure
    .input(
      z.object({
        windowDays: z.number().int().min(7).max(180).default(30),
        reviewDays: z.number().int().min(0).max(90).default(7),
      })
    )
    .query(async ({ ctx, input }) =>
      restockSchema.parse(
        await read(ctx, `restock?windowDays=${input.windowDays}&reviewDays=${input.reviewDays}`)
      )
    ),
  previewProductImport: adminProcedure
    .input(z.object({ csv: z.string().min(1).max(256 * 1024) }))
    .mutation(async ({ ctx, input }) =>
      productImportPreviewSchema.parse(await write(ctx, "products/import/preview", input))
    ),
  applyProductImport: adminProcedure
    .input(
      z.object({
        csv: z.string().min(1).max(256 * 1024),
        entryKey: z.string().min(8).max(100),
        expectedCurrency: z.string().regex(/^[A-Z]{3}$/),
        previewHash: z.string().regex(/^[a-f0-9]{64}$/),
      })
    )
    .mutation(async ({ ctx, input }) =>
      productImportResultSchema.parse(await write(ctx, "products/import", input))
    ),
  exportProducts: adminProcedure.query(async ({ ctx }) =>
    z.object({ filename: z.literal("produtos.csv"), csv: z.string() }).parse(await read(ctx, "products/export"))
  ),
  generateVariants: adminProcedure
    .input(variantGenerationInput)
    .mutation(async ({ ctx, input: { parentId, ...input } }) =>
      z
        .object({ parentId: z.string().uuid(), created: z.array(z.string()), unchanged: z.array(z.string()) })
        .parse(await write(ctx, `products/${encodeURIComponent(parentId)}/variants`, input))
    ),
  productCategories: adminProcedure.query(async ({ ctx }) =>
    productCategoriesSchema.parse(await read(ctx, "product-categories"))
  ),
  createProductCategory: adminProcedure
    .input(z.object({ name: categoryName, parentId: z.string().uuid().optional() }))
    .mutation(async ({ ctx, input }) =>
      productCategorySchema.omit({ productCount: true, path: true, depth: true }).parse(await write(ctx, "product-categories", input))
    ),
  updateProductCategory: adminProcedure
    .input(productCategoryUpdateInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      productCategorySchema
        .omit({ productCount: true, path: true, depth: true })
        .parse(await write(ctx, `product-categories/${encodeURIComponent(id)}/edit`, input))
    ),
  productBrands: adminProcedure.query(async ({ ctx }) => productBrandsSchema.parse(await read(ctx, "product-brands"))),
  createProductBrand: adminProcedure
    .input(z.object({ name: categoryName }))
    .mutation(async ({ ctx, input }) => productBrandSchema.omit({ productCount: true, parentId: true, path: true, depth: true }).parse(await write(ctx, "product-brands", input))),
  updateProductBrand: adminProcedure
    .input(productBrandUpdateInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      productBrandSchema.omit({ productCount: true, parentId: true, path: true, depth: true }).parse(await write(ctx, `product-brands/${encodeURIComponent(id)}/edit`, input))
    ),
  shippingQueue: adminProcedure.input(shippingQueueInput).query(async ({ ctx, input: { checking, ...input } }) =>
    shippingQueueSchema.parse(await read(ctx, `shipping/queue?${stockParams({ ...input, checking: checking.join(",") })}`))
  ),
  shippingOrder: adminProcedure.input(benchInput).query(async ({ ctx, input }) =>
    benchSchema.parse(await read(ctx, `shipping/orders/${input.id}${input.attempt ? `?attempt=${encodeURIComponent(input.attempt)}` : ""}`))
  ),
  shipments: adminProcedure.input(shipmentsInput).query(async ({ ctx, input }) =>
    shipmentsSchema.parse(await read(ctx, `shipping/shipments?${stockParams(input)}`))
  ),
  shipment: adminProcedure.input(z.object({ id: z.string().uuid() })).query(async ({ ctx, input }) =>
    shipmentDetailSchema.parse(await read(ctx, `shipping/shipments/${input.id}`))
  ),
  updateShipmentTracking: adminProcedure.input(shipmentTrackingInput).mutation(async ({ ctx, input: { id, ...input } }) =>
    shipmentDetailSchema.parse(await patch(ctx, `shipping/shipments/${id}`, input))
  ),
  /** TEMPORÁRIO, com `pickingOrder` e `fulfillSalesOrder`: só as abas anteriores ao Lote 5 chamam. Remoção: Plano Mestre, seção 23.1. */
  pickingQueue: adminProcedure.input(pickingQueueInput).query(async ({ ctx, input }) =>
    // Sem entrada é a aba da produção (c721fe0), que lê uma lista. O tipo publicado continua o da página.
    !input ? (pickingListSchema.parse(await read(ctx, "sales-orders/picking-queue")) as never) : pickingQueueSchema.parse(
      await read(ctx, `sales-orders/picking-queue?page=${input.page}${input.q ? `&q=${encodeURIComponent(input.q)}` : ""}`)
    )
  ),
  pickingOrder: adminProcedure.input(z.object({ id: z.string().uuid() })).query(async ({ ctx, input }) =>
    pickingLookupSchema.parse(await read(ctx, `sales-orders/${input.id}/picking`))
  ),
  shipSalesOrder: adminProcedure
    .input(shipmentInput)
    .mutation(async ({ ctx, input: { id, ...input } }) => {
      if (input.lines.some(line => line.shippedQuantity === undefined)) refuseOutdatedTab();
      return shippedOrderSchema.parse(await write(ctx, `sales-orders/${id}/shipments`, input));
    }),
  updateProduct: adminProcedure
    .input(productUpdateInput.extend({ photo: photoInput }))
    .mutation(async ({ ctx, input: { id, photo, ...input } }) =>
      productSchema.parse(await write(ctx, `products/${encodeURIComponent(id)}/edit`, { ...input, imageUrl: photo ? await storeCatalogPhoto(ctx, photo) : input.imageUrl }))
    ),
  priceHistory: adminProcedure
    .input(z.object({ productId: z.string().uuid(), at: z.string().datetime().optional() }))
    .query(async ({ ctx, input }) =>
      priceHistorySchema.parse(
        await read(ctx, `products/${encodeURIComponent(input.productId)}/prices${input.at ? `?at=${encodeURIComponent(input.at)}` : ""}`)
      )
    ),
  stockAging: adminProcedure.input(stockAgingInput).query(async ({ ctx, input }) =>
    stockAgingSchema.parse(await read(ctx, `stock-aging?${stockAgingParams(input)}`))
  ),
  exportStockAging: adminProcedure.input(stockAgingInput).query(async ({ ctx, input }) =>
    z
      .object({ filename: z.string().regex(/^estoque-parado-(30|60|90|180)d\.csv$/), csv: z.string() })
      .parse(await read(ctx, `stock-aging/export?${stockAgingParams(input)}`))
  ),
  previewSalesOrderEdit: adminProcedure
    .input(salesOrderEditInput)
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      salesOrderEditPreviewSchema.parse(await write(ctx, `sales-orders/${encodeURIComponent(id)}/edit/preview`, input))
    ),
  editSalesOrder: adminProcedure
    .input(salesOrderEditInput.extend({ entryKey: z.string().min(8).max(100) }))
    .mutation(async ({ ctx, input: { id, ...input } }) =>
      salesOrderSchema.parse(await write(ctx, `sales-orders/${encodeURIComponent(id)}/edit`, input))
    ),
  kitCost: adminProcedure
    .input(z.object({ kitId: z.string().uuid(), at: z.string().datetime().optional() }))
    .query(async ({ ctx, input }) =>
      kitCostSchema.parse(
        await read(ctx, `products/${encodeURIComponent(input.kitId)}/kit-cost${input.at ? `?at=${encodeURIComponent(input.at)}` : ""}`)
      )
    ),
  technicalSheet: adminProcedure
    .input(z.object({ productId: z.string().uuid() }))
    .query(async ({ ctx, input }) =>
      technicalSheetSchema.parse(await read(ctx, `products/${encodeURIComponent(input.productId)}/technical-sheet`))
    ),
  kitComposition: adminProcedure
    .input(z.object({ kitId: z.string().uuid() }))
    .query(async ({ ctx, input }) =>
      kitCompositionSchema.parse(await read(ctx, `products/${encodeURIComponent(input.kitId)}/composition`))
    ),
  previewKitComposition: adminProcedure
    .input(kitCompositionInput)
    .mutation(async ({ ctx, input: { kitId, ...input } }) =>
      kitCompositionPreviewSchema.parse(await write(ctx, `products/${encodeURIComponent(kitId)}/composition/preview`, input))
    ),
  editKitComposition: adminProcedure
    .input(
      kitCompositionInput.extend({
        entryKey: z.string().min(8).max(100),
        reason: z.string().trim().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input: { kitId, ...input } }) =>
      kitCompositionSchema.parse(await write(ctx, `products/${encodeURIComponent(kitId)}/composition`, input))
    ),
  costHistory: adminProcedure
    .input(z.object({ productId: z.string().uuid(), at: z.string().datetime().optional() }))
    .query(async ({ ctx, input }) =>
      costHistorySchema.parse(
        await read(
          ctx,
          `products/${encodeURIComponent(input.productId)}/costs${input.at ? `?at=${encodeURIComponent(input.at)}` : ""}`
        )
      )
    ),
  exportSalesAbc: adminProcedure
    .input(
      z.object({
        month: z
          .string()
          .regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
        metric: abcMetric.default("revenue"),
        dimension: abcDimension.default("product"),
        legacyPolicy: abcLegacyPolicy.default("current"),
        categoryView: abcCategoryView.default("analytic"),
      })
    )
    .query(async ({ ctx, input }) => {
      const params = new URLSearchParams({ metric: input.metric, dimension: input.dimension });
      if (input.dimension === "category") params.set("legacyPolicy", input.legacyPolicy);
      // The tree view exists only by category; never forwarded for other dimensions.
      if (input.dimension === "category" && input.categoryView === "tree") params.set("categoryView", "tree");
      if (input.month) params.set("month", input.month);
      return z
        .object({ filename: z.string().regex(/^curva-abc-(clientes-|categorias-|categorias-arvore-)?\d{4}-\d{2}-(revenue|quantity|margin)\.csv$/), csv: z.string() })
        .parse(await read(ctx, `sales-orders/abc/export?${params}`));
    }),
  salesAbc: adminProcedure
    .input(
      z.object({
        month: z
          .string()
          .regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/)
          .optional(),
        metric: abcMetric.default("revenue"),
        dimension: abcDimension.default("product"),
        legacyPolicy: abcLegacyPolicy.default("current"),
        categoryView: abcCategoryView.default("analytic"),
      })
    )
    .query(async ({ ctx, input }) => {
      const params = new URLSearchParams({ metric: input.metric, dimension: input.dimension });
      if (input.dimension === "category") params.set("legacyPolicy", input.legacyPolicy);
      // The tree view exists only by category; never forwarded for other dimensions.
      if (input.dimension === "category" && input.categoryView === "tree") params.set("categoryView", "tree");
      if (input.month) params.set("month", input.month);
      return abcSchema.parse(await read(ctx, `sales-orders/abc?${params}`));
    }),
});
