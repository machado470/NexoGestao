import { z } from "zod";
const id = z.string().min(1).max(100);
const cents = z.number().int().min(0).max(2147483647);
const money = z.number().int().safe();
const currency = z.string().regex(/^[A-Z]{3}$/);
const key = z.string().min(8).max(100);
export const productKind = z.enum(["SIMPLE", "PARENT", "VARIANT", "RAW_MATERIAL"]);
export const rawMaterialUnit = z.enum(["KG", "L", "M"]);
export const productImageUrl = z.string().trim().max(2048).refine(value => {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch {
    return false;
  }
}, "Informe um link HTTPS para a imagem, sem credenciais.");

export const MAX_CATALOG_PHOTO_BYTES = 5 * 1024 * 1024;
export const catalogPhotoReference = (value: string | null) =>
  /^https:\/\/catalog-image\.invalid\/([a-f0-9]{64})$/.exec(value ?? "")?.[1];

export const productInput = z.object({
  kind: productKind.optional(),
  rawMaterialUnit: rawMaterialUnit.optional(),
  parentSku: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i).optional(),
  expectedCurrency: currency,
  sku: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i),
  name: z.string().trim().min(2).max(180),
  barcode: z.string().trim().max(64).optional(),
  variant: z.string().trim().max(100).optional(),
  minQuantity: z.number().int().min(0).max(1000000000),
  costCents: cents,
  saleCents: cents,
  // ECOM-01/11: category and packaged weight (g) / package dimensions (mm).
  categoryId: z.string().uuid().optional(),
  brandId: z.string().uuid().optional(),
  // ECOM-02: plain-text content and technical sheet (validated again by the API).
  imageUrl: productImageUrl.nullable().optional(),
  shortDescription: z.string().max(280).optional(),
  description: z.string().max(5000).optional(),
  additionalInfo: z.string().max(2000).optional(),
  seoTitle: z.string().max(70).optional(),
  seoDescription: z.string().max(160).optional(),
  technicalSheet: z.array(z.object({ name: z.string().max(60), value: z.string().max(200), unit: z.string().max(20).optional() })).max(50).optional(),
  weightGrams: z.number().int().min(1).max(1000000).optional(),
  lengthMm: z.number().int().min(1).max(10000).optional(),
  widthMm: z.number().int().min(1).max(10000).optional(),
  heightMm: z.number().int().min(1).max(10000).optional(),
});
export const productSchema = productInput
  .omit({ expectedCurrency: true, parentSku: true })
  .extend({
    id,
    kind: z.enum(["SIMPLE", "PARENT", "VARIANT", "KIT", "RAW_MATERIAL"]).default("SIMPLE"),
    rawMaterialUnit: rawMaterialUnit.nullable().optional(),
    availableKits: z.number().int().min(0).optional(),
    // ECOM-03: derived kit cost (sum of the known part); `complete` false when a component cost is unknown.
    kitCost: z
      .object({ totalCents: z.number().int().min(0).nullable(), complete: z.boolean(), unknownComponents: z.array(z.string()) })
      .optional(),
    components: z.array(z.object({ sku: z.string(), name: z.string(), quantity: z.number().int().positive() })).optional(),
    parentId: id.nullable().optional(),
    currency,
    barcode: z.string().nullable(),
    variant: z.string().nullable(),
    onHand: z.number().int().min(0),
    reservedQuantity: z.number().int().min(0).default(0),
    damagedQuantity: z.number().int().min(0).default(0),
    active: z.boolean().default(true),
    version: z.number().int().min(0).default(0),
    binLocation: z.string().nullable().default(null),
    categoryId: z.string().uuid().nullable().default(null),
    brandId: z.string().uuid().nullable().default(null),
    imageUrl: z.string().nullable().default(null),
    shortDescription: z.string().nullable().default(null),
    description: z.string().nullable().default(null),
    additionalInfo: z.string().nullable().default(null),
    seoTitle: z.string().nullable().default(null),
    seoDescription: z.string().nullable().default(null),
    technicalSheet: z
      .array(z.object({ name: z.string(), value: z.string(), unit: z.string().nullable().optional() }))
      .nullable()
      .default(null),
    weightGrams: z.number().int().positive().nullable().default(null),
    lengthMm: z.number().int().positive().nullable().default(null),
    widthMm: z.number().int().positive().nullable().default(null),
    heightMm: z.number().int().positive().nullable().default(null),
    createdAt: z.string(),
  });

// ECOM-01 — categorias de produto (lista plana por empresa).
export const categoryName = z.string().trim().min(2).max(60).refine((v) => !/^[=+\-@]/.test(v), "Nome inválido");
export const productCategorySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  active: z.boolean(),
  version: z.number().int().min(0),
  productCount: z.number().int().min(0).default(0),
  // ECOM-01 hierarchy (categories only; brands stay flat).
  parentId: z.string().uuid().nullable().default(null),
  path: z.string().optional(),
  depth: z.number().int().min(1).max(10).default(1),
});
export const productCategoriesSchema = z.array(productCategorySchema);
export type ProductCategory = z.infer<typeof productCategorySchema>;
export const productCategoryUpdateInput = z.object({
  id: z.string().uuid(),
  expectedVersion: z.number().int().min(0),
  name: categoryName.optional(),
  active: z.boolean().optional(),
  /** Empty string moves the category to the top level. */
  parentId: z.union([z.literal(""), z.string().uuid()]).optional(),
});
// ECOM-01 — marcas seguem exatamente o mesmo contrato das categorias.
export const productBrandSchema = productCategorySchema;
/** Brands are flat: the listing keeps the default hierarchy fields (no parent, level 1) so the shared manager stays typed. */
export const productBrandsSchema = productCategoriesSchema;
export const productBrandUpdateInput = productCategoryUpdateInput.omit({ parentId: true });
export const productsSchema = z.object({
  items: z.array(productSchema),
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export const kitInput = productInput.pick({ expectedCurrency: true, sku: true, name: true, saleCents: true, imageUrl: true })
  .extend({
    components: z.array(z.object({
      sku: productInput.shape.sku,
      quantity: z.number().int().min(1).max(1000000000),
    })).min(1).max(30),
  });
export const kitWithdrawalInput = z.object({
  kitId: id,
  entryKey: key,
  quantity: z.number().int().min(1).max(1000000000),
  reason: z.string().trim().min(3).max(500),
});
export const reservationInput = z.object({
  productId: id,
  serviceOrderId: id,
  quantity: z.number().int().min(1).max(1000000000),
  entryKey: key,
});
export const reservationSchema = z.object({
  id,
  productId: id,
  serviceOrderId: id,
  quantity: z.number().int().positive(),
  releasedAt: z.string().nullable(),
  consumedAt: z.string().nullable(),
});
export const reservationListItem = reservationSchema.extend({
  product: z.object({ name: z.string(), sku: z.string() }),
});
export const movementInput = z.object({
  productId: id,
  quantityScale: z.literal("THOUSANDTHS").optional(),
  direction: z.enum(["IN", "OUT"]),
  quantity: z.number().int().min(1).max(1000000000),
  reason: z.string().trim().min(3).max(500),
  serviceOrderId: id.optional(),
  entryKey: key,
});
export const movementSchema = z.object({
  id,
  productId: id,
  direction: z.enum(["IN", "OUT"]),
  quantity: z.number().int().positive(),
  reason: z.string(),
  serviceOrderId: id.nullable(),
  bucket: z.enum(["SELLABLE", "DAMAGED"]).default("SELLABLE"),
  createdAt: z.string(),
});
export const fiscalInput = z.object({
  expectedCurrency: currency,
  customerId: id,
  serviceOrderId: id.optional(),
  description: z.string().trim().min(5).max(3000),
  amountCents: cents.min(1),
  entryKey: key,
});
export const fiscalSchema = z.object({
  id,
  customerId: id,
  serviceOrderId: id.nullable(),
  description: z.string(),
  amountCents: cents,
  currency,
  createdAt: z.string(),
  customer: z
    .object({ name: z.string(), cpfCnpj: z.string().nullable() })
    .optional(),
});
export const fiscalListSchema = z.object({
  emissionAvailable: z.literal(false),
  items: z.array(fiscalSchema),
});
export const expenseInput = z.object({
  expectedCurrency: currency,
  title: z.string().trim().min(2).max(180),
  amountCents: cents.min(1),
  occurredAt: z.string().datetime(),
  entryKey: key,
});
export const expenseSchema = z.object({
  id,
  title: z.string(),
  amountCents: cents,
  currency,
  occurredAt: z.string(),
});
export const healthSchema = z.object({
  month: z.string(),
  timezone: z.string(),
  unclassifiedExpenseCount: z.number().int().min(0),
  recentExpenses: z.array(
    z.object({
      id,
      title: z.string(),
      amountCents: cents,
      currency: currency.nullable(),
      occurredAt: z.string(),
      recurrence: z.string(),
    })
  ),
  currencies: z.array(
    z.object({
      currency,
      receivedCents: money,
      refundedCents: money,
      expensesCents: money,
      openCents: money,
      overdueCents: money,
      recordedResultCents: money.nullable(),
    })
  ),
  // §36 (G3): resultado oficial do mês (autoridade financeira) ao lado da visão operacional, com as diferenças explicadas.
  officialResult: z.object({
    month: z.string(), currency, kpiSource: z.string(),
    totalRevenueMonth: money, refundedAmountMonth: money, totalExpensesMonth: money,
    netMonthlyResult: money, feesMonth: money, netMonthlyResultAfterFees: money,
  }).optional(),
  differences: z.array(z.object({
    field: z.enum(["received", "refunded", "expenses", "result"]),
    healthCents: money.nullable(), officialCents: money, cause: z.string(),
  })).optional(),
});
export type Product = z.infer<typeof productSchema>;

// Comercial · Lote A — os seis valores do pedido, calculados só pela API. A Web mostra, nunca recalcula.
export const orderMoneySchema = z.object({
  originalCents: cents,
  canceledCents: cents,
  returnedCents: cents,
  netCents: cents,
  receivedCents: cents,
  refundedCents: cents,
  toChargeCents: cents,
  toReturnCents: cents,
  refundToCheckCents: cents,
  charge: z.object({
    id: z.string(),
    status: z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]),
    amountCents: cents,
    paidCents: cents,
    correctCents: cents,
    suspended: z.boolean(),
  }).nullable(),
});
export type OrderMoney = z.infer<typeof orderMoneySchema>;
/** A escolha sobre a cobrança e o valor correto que a tela mostrou. */
const chargeChoice = { adjustCharge: z.boolean().optional(), expectedChargeCents: cents.optional() };
const closingLines = z.array(z.object({ orderLineId: z.string().uuid(), quantity: z.number().int().min(1).max(1000000) })).min(1).max(100);
export const closingPreviewInput = z.object({ id: z.string().uuid(), action: z.enum(["CANCEL", "RETURN"]), lines: closingLines });
export const closingPreviewSchema = z.object({ valueCents: cents, status: z.enum(["OPEN", "FULFILLED", "CANCELED"]), before: orderMoneySchema, after: orderMoneySchema });
export type ClosingPreview = z.infer<typeof closingPreviewSchema>;

// ECOM-07 — pedidos de venda de mercadorias.
export const salesOrderStatus = z.enum(["OPEN", "FULFILLED", "CANCELED"]);
export const salesOrderInput = z.object({
  entryKey: key,
  expectedCurrency: currency,
  customerId: z.string().uuid().optional(),
  discountCents: cents.optional(),
  shippingCents: cents.optional(),
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1).max(1000000),
        unitPriceCents: cents.optional(),
      })
    )
    .min(1)
    .max(100),
});
const salesOrderBase = z.object({
  id: z.string().uuid(),
  customerId: z.string().uuid().nullable(),
  channel: z.string(),
  status: salesOrderStatus,
  currency,
  subtotalCents: cents,
  discountCents: cents,
  shippingCents: cents,
  totalCents: cents,
  notes: z.string().nullable(),
  createdAt: z.string(),
  fulfilledAt: z.string().nullable(),
  canceledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  customer: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  /** ECOM-07: optimistic version for editing open orders. */
  version: z.number().int().min(0).default(0),
});
export const salesOrderChargeInput = z.object({
  id: z.string().uuid(),
  entryKey: key,
  dueDate: z.string().datetime(),
});
export const salesOrderSchema = salesOrderBase.extend({
  charges: z
    .array(
      z.object({
        id: z.string().uuid(),
        status: z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]),
        amountCents: cents,
        currency,
        dueDate: z.string(),
        createdAt: z.string(),
      })
    )
    .default([]),
  lines: z.array(
    z.object({
      id: z.string().uuid(),
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int().positive(),
      unitPriceCents: cents,
      totalCents: cents,
      returnedQuantity: z.number().int().min(0).default(0),
      shippedQuantity: z.number().int().min(0).default(0),
      canceledQuantity: z.number().int().min(0).default(0),
    })
  ),
  /** Lote A. Nulo na venda do PDV, que é recebida e reembolsada no caixa. */
  money: orderMoneySchema.nullable().default(null),
  /** Se cancelar itens e informar o cliente depois estão liberados neste ambiente. */
  closingEnabled: z.boolean().default(false),
  cancellations: z
    .array(
      z.object({
        id: z.string().uuid(),
        reason: z.string(),
        valueCents: cents,
        createdAt: z.string(),
        author: z.string().nullable().optional(),
        lines: z.array(z.object({ orderLineId: z.string().uuid(), quantity: z.number().int().positive() })),
      })
    )
    .default([]),
  shipments: z
    .array(
      z.object({
        id: z.string().uuid(),
        carrier: z.string().nullable(),
        trackingCode: z.string().nullable(),
        notes: z.string().nullable(),
        shippedAt: z.string(),
        lines: z.array(z.object({ orderLineId: z.string().uuid(), quantity: z.number().int().positive() })),
      })
    )
    .default([]),
  returns: z
    .array(
      z.object({
        id: z.string().uuid(),
        reason: z.string(),
        creditCents: cents,
        currency,
        createdAt: z.string(),
        author: z.string().nullable().optional(),
        lines: z.array(
          z.object({
            orderLineId: z.string().uuid(),
            productId: z.string().uuid(),
            quantity: z.number().int().positive(),
            condition: z.enum(["SELLABLE", "DAMAGED"]),
            creditCents: cents,
          })
        ),
      })
    )
    .default([]),
  reservations: z.array(
    z.object({
      id: z.string().uuid(),
      productId: z.string().uuid(),
      quantity: z.number().int().positive(),
      releasedAt: z.string().nullable(),
      consumedAt: z.string().nullable(),
      product: z.object({ sku: z.string(), name: z.string() }),
    })
  ),
});
const count = z.number().int().min(0);
/** Cobrança na carteira de pedidos; NONE = enviado, fora do PDV e sem cobrança ativa. */
export const salesOrderChargeFilter = z.enum(["NONE", "OVERDUE", "PENDING", "PAID"]);
export type SalesOrderChargeFilter = z.infer<typeof salesOrderChargeFilter>;
export const salesOrdersSchema = z.object({
  items: z.array(salesOrderBase.extend({
    lineCount: z.number().int().min(0),
    /** F2 · Lote 7: cobrança não cancelada mais recente do pedido (opcional: APIs antigas não enviam). */
    charge: z.object({
      id: z.string().uuid(),
      status: z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]),
      amountCents: cents,
      dueDate: z.string(),
    }).nullable().optional(),
    /** Comercial · Lote 1: unidades ainda reservadas para envio e se já houve envio (opcional: APIs antigas não enviam). */
    pendingUnits: z.number().int().min(0).optional(),
    partiallyShipped: z.boolean().optional(),
    /** Lote A: valor sem o que foi cancelado ou devolvido, e a cobrança que espera ajuste. */
    netCents: cents.optional(),
    toChargeCents: cents.optional(),
    toReturnCents: cents.default(0),
    chargeSuspended: z.boolean().default(false),
  })),
  /** Pedidos por situação: seguem a busca e a cobrança, nunca a situação escolhida (opcional: APIs antigas não enviam). */
  totals: z.object({ OPEN: count, FULFILLED: count, CANCELED: count }).optional(),
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export const abcMetric = z.enum(["revenue", "quantity", "margin"]);
export const abcDimension = z.enum(["product", "customer", "category"]);
/** ECOM-15: sales recorded before the category snapshot — attributed to the current category (estimated) or kept apart. */
export const abcLegacyPolicy = z.enum(["current", "separate"]);
/** ECOM-15: analytical (each category by its own sales) or tree (consolidated by the CURRENT hierarchy). */
export const abcCategoryView = z.enum(["analytic", "tree"]);
const abcTreeAmounts = z.object({
  orders: z.number().int().min(0),
  quantity: z.number().int(),
  revenueCents: money,
  marginCents: money,
  unknownCostLines: z.number().int().min(0),
  unknownCostRevenueCents: money,
  value: money,
  estimatedRevenueCents: money,
});
export const abcTreeNodeSchema = z.object({
  categoryId: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  name: z.string(),
  active: z.boolean(),
  depth: z.number().int().min(0).max(63),
  childCount: z.number().int().min(0),
  own: abcTreeAmounts,
  consolidated: abcTreeAmounts,
});
export type AbcTreeNode = z.infer<typeof abcTreeNodeSchema>;
const abcBucket = z.object({
  name: z.string(),
  orders: z.number().int().min(0),
  quantity: z.number().int(),
  revenueCents: money,
  marginCents: money,
  value: money,
  // Margin integrity: false when some line had unknown cost (left out of the margin, never counted as zero).
  marginComplete: z.boolean().default(true),
  unknownCostRevenueCents: money.default(0),
});
export const abcSchema = z.object({
  month: z.string(),
  timezone: z.string(),
  currency,
  metric: abcMetric,
  thresholds: z.object({ aPct: z.number(), bPct: z.number() }),
  total: z.number().safe(),
  excludedOtherCurrencyOrders: z.number().int().min(0),
  generatedAt: z.string(),
  dimension: abcDimension.default("product"),
  grandTotal: z.number().safe().optional(),
  unidentified: z
    .object({
      name: z.string(),
      orders: z.number().int().min(0),
      quantity: z.number().int(),
      revenueCents: money,
      marginCents: money,
      value: money,
    })
    .nullable()
    .default(null),
  legacyUnclassified: abcBucket.nullable().default(null),
  margin: z
    .object({
      knownCents: money,
      complete: z.boolean(),
      unknownCostLines: z.number().int().min(0),
      unknownCostRevenueCents: money,
      policy: z.string(),
    })
    .nullable()
    .default(null),
  legacy: abcBucket.omit({ name: true, marginComplete: true, unknownCostRevenueCents: true }).extend({ policy: abcLegacyPolicy }).nullable().default(null),
  reconciliation: z
    .object({
      productTotals: z.object({ quantity: z.number().int(), revenueCents: money, marginCents: money }),
      customerTotals: z.object({ quantity: z.number().int(), revenueCents: money, marginCents: money }),
      matches: z.boolean(),
      // Tree view: own values of every category = consolidated values of the roots (no double counting).
      hierarchyMatches: z.boolean().nullable().optional(),
      policy: z.string(),
    })
    .nullable()
    .default(null),
  categoryView: abcCategoryView.nullable().default(null),
  tree: z.object({ nodes: z.array(abcTreeNodeSchema), policy: z.string() }).nullable().default(null),
  rows: z.array(
    z.object({
      productId: z.string().uuid().nullable(),
      customerId: z.string().uuid().nullable().default(null),
      categoryId: z.string().uuid().nullable().default(null),
      estimated: abcBucket.omit({ name: true, marginComplete: true, unknownCostRevenueCents: true }).nullable().default(null),
      marginComplete: z.boolean().default(true),
      unknownCostRevenueCents: money.default(0),
      sku: z.string().nullable(),
      name: z.string(),
      orders: z.number().int().min(0).optional(),
      quantity: z.number().int(),
      revenueCents: money,
      marginCents: money,
      value: money,
      rank: z.number().int().positive().nullable(),
      sharePct: z.number().nullable(),
      cumulativePct: z.number().nullable(),
      abcClass: z.enum(["A", "B", "C"]).nullable(),
    })
  ),
});
export type SalesOrder = z.infer<typeof salesOrderSchema>;
export type SalesOrderListItem = z.infer<typeof salesOrdersSchema>["items"][number];
export type AbcReport = z.infer<typeof abcSchema>;

// ECOM-05 — fornecedores e compras.
export const supplierInput = z.object({
  name: z.string().trim().min(2).max(180),
  document: z.string().regex(/^(\d{11}|\d{14})$/).optional(),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(1000).optional(),
});
// F2 · Lote 10: edição do fornecedor (concorrência por updatedAt; documento só se ainda vazio).
export const supplierUpdateInput = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(2).max(180).optional(),
  document: z.string().regex(/^(\d{11}|\d{14})$/).optional(),
  email: z.string().trim().email().max(254).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  active: z.boolean().optional(),
  expectedUpdatedAt: z.string().datetime(),
});
export const supplierSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  document: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  notes: z.string().nullable().optional(),
  updatedAt: z.string().optional(),
  active: z.boolean(),
});
export const supplierDirectoryInput = z.object({
  page: z.number().int().positive().max(100000).default(1),
  q: z.string().trim().max(120).default(""),
  active: z.enum(["active", "inactive", "all"]).default("all"),
});
export const supplierDirectorySchema = z.object({
  items: z.array(supplierSchema.extend({ linkedProducts: count, openPurchaseOrders: count })),
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export const supplierProductsInput = z.object({
  id: z.string().uuid(),
  page: z.number().int().positive().max(100000).default(1),
  q: z.string().trim().max(120).default(""),
});
export const supplierProductsSchema = z.object({
  items: z.array(
    z.object({
      productId: z.string().uuid(),
      supplierSku: z.string().nullable(),
      leadTimeDays: z.number().int().nullable(),
      lastCostCents: cents.nullable(),
      product: z.object({ sku: z.string(), name: z.string(), active: z.boolean() }),
    })
  ),
  total: count,
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
/**
 * TEMPORÁRIO — contrato anterior à PR #1446, com todos os produtos de cada fornecedor, para as abas que já estavam abertas.
 * A tela atual não usa. Remoção: Plano Mestre, seção 22.2.
 */
export const legacySuppliersInput = supplierDirectoryInput.pick({ page: true, q: true });
export const legacySuppliersSchema = supplierDirectorySchema.extend({
  items: z.array(
    supplierSchema.extend({
      products: z.array(
        supplierProductsSchema.shape.items.element.extend({ product: z.object({ sku: z.string(), name: z.string() }) })
      ),
    })
  ),
});
export const supplierProductInput = z.object({
  supplierId: z.string().uuid(),
  productId: z.string().uuid(),
  supplierSku: z.string().trim().max(64).optional(),
  leadTimeDays: z.number().int().min(0).max(3650).optional(),
});
export const purchaseStatus = z.enum(["OPEN", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELED"]);
export const supplierDetailSchema = z.object({
  supplier: supplierSchema.extend({ linkedProducts: count }),
  openPurchaseOrders: count,
  totalPurchaseOrders: count,
  purchaseOrders: z.array(
    z.object({ id: z.string().uuid(), status: purchaseStatus, currency, totalCents: cents, createdAt: z.string(), expectedAt: z.string().nullable() })
  ),
});
export const purchaseOrdersInput = z.object({
  page: z.number().int().positive().max(100000).default(1),
  status: purchaseStatus.optional(),
  q: z.string().trim().max(120).default(""),
  supplierId: z.string().uuid().optional(),
  delivery: z.enum(["late", "next", "none"]).optional(),
  days: z.number().int().min(1).max(3650).optional(),
});
export const purchaseOrderInput = z.object({
  entryKey: key,
  expectedCurrency: currency,
  supplierId: z.string().uuid(),
  expectedAt: z.string().datetime().optional(),
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1).max(1000000),
        unitCostCents: cents,
      })
    )
    .min(1)
    .max(100),
  // F2 · Lote 7.1: condição de pagamento. PREPAID = já paga; ON_RECEIPT = contas a pagar a cada recebimento.
  paymentTerms: z
    .object({
      condition: z.enum(["PREPAID", "ON_RECEIPT"]),
      installmentCount: z.number().int().min(1).max(60).optional(),
      firstDueDays: z.number().int().min(0).max(365).optional(),
      intervalDays: z.number().int().min(1).max(180).optional(),
    })
    .optional(),
});
export const purchasePaymentCondition = z.enum(["PREPAID", "ON_RECEIPT"]);
const purchaseBase = z.object({
  id: z.string().uuid(),
  status: purchaseStatus,
  currency,
  totalCents: cents,
  expectedAt: z.string().nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  receivedAt: z.string().nullable(),
  canceledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  supplier: z.object({ id: z.string().uuid(), name: z.string(), document: z.string().nullable() }),
  paymentCondition: purchasePaymentCondition.nullable().optional(),
  installmentCount: z.number().int().nullable().optional(),
  firstDueDays: z.number().int().nullable().optional(),
  intervalDays: z.number().int().nullable().optional(),
});
export const purchaseOrderSchema = purchaseBase.extend({
  lines: z.array(
    z.object({
      id: z.string().uuid(),
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      quantityOrdered: z.number().int().positive(),
      quantityReceived: z.number().int().min(0),
      unitCostCents: cents,
      totalCents: cents,
    })
  ),
  receipts: z.array(
    z.object({
      id: z.string().uuid(),
      invoiceKey: z.string().nullable(),
      valueCents: cents,
      notes: z.string().nullable(),
      createdAt: z.string(),
      /** Quem recebeu. Ausente na resposta de uma compra recém-criada. */
      author: z.string().nullable().optional(),
      lines: z.array(z.object({ lineId: z.string().uuid(), quantity: z.number().int().positive() })),
      payables: z
        .array(z.object({ id: z.string().uuid(), installmentNumber: z.number().int().positive(), installmentCount: z.number().int().positive(), amountCents: cents, dueDate: z.string() }))
        .optional(),
    })
  ),
});
export const purchaseOrdersSchema = z.object({
  items: z.array(
    purchaseBase.extend({
      lineCount: z.number().int().min(0),
      unitsOrdered: z.number().int().min(0),
      unitsReceived: z.number().int().min(0),
    })
  ),
  /** Compras por situação no recorte da busca e dos filtros; `late` conta as atrasadas do que está na lista. */
  totals: z.object({ OPEN: count, PARTIALLY_RECEIVED: count, RECEIVED: count, CANCELED: count }),
  late: count,
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export const purchaseReceiptInput = z.object({
  id: z.string().uuid(),
  entryKey: key,
  invoiceKey: z.string().regex(/^\d{44}$/).optional(),
  notes: z.string().trim().max(1000).optional(),
  lines: z
    .array(z.object({ lineId: z.string().uuid(), quantity: z.number().int().min(1).max(1000000) }))
    .min(1)
    .max(100),
});
export type Supplier = z.infer<typeof supplierSchema>;
export type SupplierListItem = z.infer<typeof supplierDirectorySchema>["items"][number];
export type PurchaseOrdersFilter = z.infer<typeof purchaseOrdersInput>;
export type PurchaseOrder = z.infer<typeof purchaseOrderSchema>;
export type PurchaseOrderListItem = z.infer<typeof purchaseOrdersSchema>["items"][number];

// ECOM-12 — devoluções de pedidos expedidos.
export const salesReturnInput = z.object({
  id: z.string().uuid(),
  entryKey: key,
  reason: z.string().trim().min(3).max(500),
  lines: z
    .array(
      z.object({
        orderLineId: z.string().uuid(),
        quantity: z.number().int().min(1).max(1000000),
        condition: z.enum(["SELLABLE", "DAMAGED"]),
      })
    )
    .min(1)
    .max(100),
  ...chargeChoice,
});
export const cancelItemsInput = z.object({
  id: z.string().uuid(),
  entryKey: key,
  reason: z.string().trim().min(3).max(500),
  lines: closingLines,
  ...chargeChoice,
  adjustCharge: z.boolean(),
});
export const adjustOrderChargeInput = z.object({ id: z.string().uuid(), chargeId: z.string().uuid(), expectedChargeCents: z.number().int().min(0) });
export const salesOrderCustomerInput = z.object({ id: z.string().uuid(), customerId: z.string().uuid(), expectedVersion: z.number().int().min(0) });

// ECOM-14 — monitor de vendas do dia.
const monitorSummary = z.object({
  revenueCents: money,
  orders: z.number().int().min(0),
  units: z.number().int().min(0),
  identifiedBuyers: z.number().int().min(0),
  anonymousOrders: z.number().int().min(0),
  averageTicketCents: money.nullable(),
});
export const salesMonitorSchema = z.object({
  currency,
  timezone: z.string(),
  generatedAt: z.string(),
  day: z.object({ start: z.string(), end: z.string() }),
  source: z.string(),
  today: monitorSummary,
  yesterdayUntilSameTime: monitorSummary,
  yesterdayFullDay: monitorSummary,
  comparison: z.object({ revenuePct: z.number().nullable(), ordersPct: z.number().nullable() }),
  hourly: z
    .array(
      z.object({
        hour: z.number().int().min(0).max(23),
        todayRevenueCents: money,
        todayOrders: z.number().int().min(0),
        yesterdayRevenueCents: money,
        yesterdayOrders: z.number().int().min(0),
      })
    )
    .length(24),
  currentHour: z.number().int().min(0).max(23),
  topProducts: z.array(
    z.object({
      rank: z.number().int().positive(),
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      revenueCents: money,
      units: z.number().int(),
    })
  ),
  returnsToday: z.object({ count: z.number().int().min(0), creditCents: money }),
  excludedOtherCurrencyOrders: z.number().int().min(0),
  unavailable: z.array(z.string()),
});
export type SalesMonitor = z.infer<typeof salesMonitorSchema>;

// ECOM-04 — contagem, avariados e ajustes.
export const stockBucket = z.enum(["SELLABLE", "DAMAGED"]);
export const stockCountInput = z.object({
  entryKey: key,
  reason: z.string().trim().min(3).max(500),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        expectedSellable: z.number().int().min(0).max(2147483647),
        countedSellable: z.number().int().min(0).max(2147483647),
        expectedDamaged: z.number().int().min(0).max(2147483647).optional(),
        countedDamaged: z.number().int().min(0).max(2147483647).optional(),
      })
    )
    .min(1)
    .max(200),
});
export const stockDamageInput = z.object({
  entryKey: key,
  reason: z.string().trim().min(3).max(500),
  kind: z.enum(["MARK_DAMAGED", "RESTORE", "WRITE_OFF"]),
  productId: z.string().uuid(),
  quantity: z.number().int().min(1).max(1000000000),
});
export const stockAdjustmentSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["COUNT", "MARK_DAMAGED", "RESTORE", "WRITE_OFF"]),
  reason: z.string(),
  createdAt: z.string(),
  lines: z.array(
    z.object({
      productId: z.string().uuid(),
      bucket: stockBucket,
      previousQuantity: z.number().int().min(0),
      newQuantity: z.number().int().min(0),
      product: z.object({ sku: z.string(), name: z.string(), rawMaterialUnit: rawMaterialUnit.nullable().optional() }),
    })
  ),
});
export type StockAdjustment = z.infer<typeof stockAdjustmentSchema>;

// ECOM-16 — indicadores comerciais do mês.
const nullableCents = money.nullable();
export const commercialInsightsSchema = z.object({
  month: z.string(),
  timezone: z.string(),
  currency,
  generatedAt: z.string(),
  definitions: z.object({
    registered: z.string(),
    shipped: z.string(),
    shipments: z.string().default("Envios pela data do envio"),
    received: z.string(),
    returned: z.string(),
    stock: z.string(),
  }),
  registered: z.object({ orders: z.number().int().min(0), totalCents: money }),
  canceled: z.object({ orders: z.number().int().min(0), totalCents: money }),
  shipped: z.object({ orders: z.number().int().min(0), totalCents: money, units: z.number().int().min(0) }),
  shipments: z.object({ shipments: z.number().int().min(0), units: z.number().int().min(0) }).default({ shipments: 0, units: 0 }),
  received: z.object({
    payments: z.number().int().min(0),
    totalCents: money,
    refunds: z.number().int().min(0),
    refundedCents: money,
  }),
  returned: z.object({
    returns: z.number().int().min(0),
    creditCents: money,
    sellableUnits: z.number().int().min(0),
    damagedUnits: z.number().int().min(0),
  }),
  purchasesReceived: z.object({ receipts: z.number().int().min(0), valueCents: money }),
  daily: z.array(
    z.object({
      date: z.string(),
      registeredCents: nullableCents,
      registeredOrders: z.number().int().min(0).nullable(),
      shippedCents: nullableCents,
      shippedOrders: z.number().int().min(0).nullable(),
    })
  ),
  stock: z.object({
    sellableValueCents: money,
    damagedValueCents: money,
    reservedUnits: z.number().int().min(0),
    damagedUnits: z.number().int().min(0),
    belowMinimum: z.number().int().min(0),
    products: z.number().int().min(0),
  }),
  abc: z.object({
    metric: z.string(),
    totalCents: money,
    classes: z.object({ A: z.number().int(), B: z.number().int(), C: z.number().int() }),
    top: z.array(
      z.object({
        productId: z.string().uuid(),
        sku: z.string(),
        name: z.string(),
        value: money,
        sharePct: z.number().nullable(),
        abcClass: z.enum(["A", "B", "C"]).nullable(),
      })
    ),
  }),
  /** V5: today until now vs. yesterday until the same time (organization timezone). Optional for older APIs. */
  today: z.object({
    basis: z.string(),
    from: z.string(),
    to: z.string(),
    orders: z.number().int().min(0),
    totalCents: money,
    previous: z.object({ from: z.string(), to: z.string(), orders: z.number().int().min(0), totalCents: money }),
    ordersChangePct: z.number().finite().nullable(),
    totalChangePct: z.number().finite().nullable(),
  }).optional(),
  excludedOtherCurrencyOrders: z.number().int().min(0),
  unavailable: z.array(z.string()),
});
export type CommercialInsights = z.infer<typeof commercialInsightsSchema>;

// Comercial · Lote 6 — leituras da tela de Indicadores (`GET /commerce/insights` continua sendo a do Dashboard).
export const salesIndicator = z.enum(["registered", "shipped", "received", "returned"]);
export type SalesIndicator = z.infer<typeof salesIndicator>;
const salesOrigin = z.enum(["orders", "pos"]);
const civilMonth = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
const indicatorKind = z.enum(["ORDER", "POS_SALE", "SHIPMENT", "PAYMENT", "REFUND", "POS_PAYMENT", "POS_REFUND", "RETURN"]);
const paymentMethod = z.enum(["PIX", "CASH", "CARD", "TRANSFER", "OTHER"]);
const byOrigin = z.object({ orders: money, pos: money });
export const salesIndicatorsInput = z.object({ month: civilMonth.optional(), channel: salesOrigin.optional() });
const indicatorSummary = z.object({
  cents: money,
  records: z.number().int().min(0),
  refunds: z.number().int().min(0),
  byOrigin,
  previousCents: money,
  changePct: z.number().nullable(),
  /** `null` é o dia que ainda não ocorreu ou que o mês anterior não tem. */
  days: z.array(z.object({ date: z.string(), cents: nullableCents, previousCents: nullableCents })),
});
export type SalesIndicatorSummary = z.infer<typeof indicatorSummary>;
export const salesIndicatorsSchema = z.object({
  month: civilMonth,
  previousMonth: civilMonth,
  today: z.string().nullable(),
  /** Mês em andamento: quantos primeiros dias dos dois meses entram na comparação. */
  comparedDays: z.number().int().positive().nullable(),
  timezone: z.string(),
  currency,
  indicators: z.object({ registered: indicatorSummary, shipped: indicatorSummary, received: indicatorSummary, returned: indicatorSummary }),
  topProducts: z.array(z.object({ productId: z.string().uuid(), sku: z.string(), name: z.string(), units: z.number().int(), cents: money })),
  otherCurrencyOrders: z.number().int().min(0),
});
export type SalesIndicators = z.infer<typeof salesIndicatorsSchema>;
export const salesIndicatorRecordsInput = salesIndicatorsInput.extend({
  metric: salesIndicator,
  day: z.number().int().min(1).max(31).optional(),
  page: z.number().int().positive().max(100000).default(1),
});
export const salesIndicatorRecordsSchema = z.object({
  cents: money,
  byOrigin,
  records: z.number().int().min(0),
  refunds: z.number().int().min(0),
  currency,
  items: z.array(
    z.object({
      kind: indicatorKind,
      id: z.string(),
      orderId: z.string().uuid(),
      at: z.string(),
      cents: money,
      pos: z.boolean(),
      customer: z.string().nullable(),
      units: z.number().int().min(0),
      orderUnits: z.number().int().min(0),
      damagedUnits: z.number().int().min(0),
      method: paymentMethod.nullable(),
    })
  ),
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export type SalesIndicatorRecord = z.infer<typeof salesIndicatorRecordsSchema>["items"][number];
export const salesIndicatorOrderSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["OPEN", "FULFILLED", "CANCELED"]),
  pos: z.boolean(),
  currency,
  subtotalCents: money,
  discountCents: money,
  shippingCents: money,
  totalCents: money,
  canceledCents: money.default(0),
  customer: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  units: z.number().int().min(0),
  pendingUnits: z.number().int().min(0),
  lines: z.array(z.object({ id: z.string().uuid(), productId: z.string().uuid(), sku: z.string(), name: z.string(), quantity: z.number().int() })),
  history: z.array(
    z.object({
      metric: salesIndicator,
      kind: indicatorKind,
      id: z.string(),
      at: z.string(),
      month: civilMonth,
      cents: money,
      grossCents: money,
      method: paymentMethod.nullable(),
      chargeId: z.string().nullable(),
      units: z.number().int().min(0),
      damagedUnits: z.number().int().min(0),
      pieces: z.array(z.object({ name: z.string(), quantity: z.number().int() })),
    })
  ),
  pendingRefunds: z.array(z.object({ id: z.string().uuid(), at: z.string(), cents: money, method: paymentMethod })),
});
export type SalesIndicatorOrder = z.infer<typeof salesIndicatorOrderSchema>;

// ECOM-18 — sugestão de reposição explicável.
export const restockSchema = z.object({
  generatedAt: z.string(),
  windowDays: z.number().int(),
  reviewDays: z.number().int(),
  formula: z.string(),
  demandDefinition: z.string(),
  automaticPurchases: z.literal(false),
  items: z.array(
    z.object({
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      onHand: z.number().int(),
      reservedQuantity: z.number().int(),
      damagedQuantity: z.number().int(),
      minQuantity: z.number().int(),
      openPurchaseUnits: z.number().int(),
      leadTimeDays: z.number().int().nullable(),
      supplierName: z.string().nullable(),
      /** F2 · Lote 7: fornecedor mais rápido, ativo e da mesma empresa (opcional para compatibilidade). */
      supplierId: z.string().uuid().nullable().optional(),
      /** Comercial · Lote 1: custo cadastrado, para a compra sugerida já abrir com o custo (opcional: APIs antigas não enviam). */
      costCents: cents.optional(),
      available: z.number().int(),
      dailyAverage: z.number(),
      coverageDays: z.number().nullable(),
      target: z.number().int(),
      suggestedQuantity: z.number().int().min(0),
      status: z.enum(["RUPTURE", "BELOW_LEAD_TIME", "BELOW_MINIMUM", "OK", "NO_DEMAND"]),
      reasons: z.array(z.string()),
    })
  ),
});
export type Restock = z.infer<typeof restockSchema>;

// Comercial · Lote 3 — leituras do Estoque. Contagens, grupos e páginas são calculados pela API sobre todos os registros.
export const stockSituation = z.enum(["restock", "out", "reserved", "damaged"]);
export type StockSituation = z.infer<typeof stockSituation>;
export const stockActive = z.enum(["active", "inactive", "all"]);
export type StockActive = z.infer<typeof stockActive>;
const stockCatalogInput = z.object({
  q: z.string().trim().max(120).default(""),
  categoryId: z.string().uuid().optional(),
  active: stockActive.default("all"),
});
export const stockSituationsInput = stockCatalogInput;
export const stockProductsInput = stockCatalogInput.extend({ page: z.number().int().positive().max(1000000).default(1), situation: stockSituation.optional() });
const total = z.number().int().min(0);
export const stockSituationsSchema = z.object({ all: total, restock: total, out: total, reserved: total, damaged: total });
export type StockSituations = z.infer<typeof stockSituationsSchema>;
const restockItem = restockSchema.shape.items.element.required({ supplierId: true, costCents: true });
export const stockProductSchema = z.object({ product: productSchema, restock: restockItem.nullable() });
export const stockRestockView = z.enum(["rupture", "leadTime", "minimum"]);
export type StockRestockView = z.infer<typeof stockRestockView>;
export const stockRestockInput = z.object({
  windowDays: z.number().int().min(7).max(180).default(30),
  reviewDays: z.number().int().min(0).max(90).default(7),
  view: stockRestockView.optional(),
  q: z.string().trim().max(120).default(""),
  /** Fornecedor ou "none" (sem fornecedor ativo com prazo cadastrado). */
  supplier: z.union([z.string().uuid(), z.literal("none")]).optional(),
  page: z.number().int().positive().max(1000000).default(1),
});
export const stockRestockSchema = restockSchema.omit({ items: true }).extend({
  totals: z.object({ restock: total, rupture: total, leadTime: total, minimum: total }),
  suppliers: z.array(z.object({
    key: z.string(), name: z.string().nullable(), items: total, toBuy: total, units: total, costCents: total, withoutCost: total,
  })),
  total,
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
  items: z.array(restockItem),
});
export type StockRestock = z.infer<typeof stockRestockSchema>;
/** Sugestões que abrem o formulário de compra: um produto ou um fornecedor inteiro. */
export const restockDraftInput = z
  .object({ productId: id.optional(), supplierId: id.optional(), windowDays: z.number().int().min(7).max(180).default(30) })
  .refine(input => Boolean(input.productId) !== Boolean(input.supplierId), "Informe o produto ou o fornecedor.");
export const restockDraftSchema = z.object({
  total,
  items: z.array(
    z.object({ productId: id, sku: z.string(), name: z.string(), suggestedQuantity: z.number().int().positive(), costCents: cents, supplierId: id.nullable(), supplierName: z.string().nullable() })
  ),
});
export type RestockDraft = z.infer<typeof restockDraftSchema>;
export const stockMovementOrigin = z.enum(["SALE", "RETURN", "PURCHASE", "SERVICE_ORDER", "ADJUSTMENT", "KIT", "MANUAL"]);
export type StockMovementOrigin = z.infer<typeof stockMovementOrigin>;
export const stockMovementsInput = z.object({
  page: z.number().int().positive().max(1000000).default(1),
  pageSize: z.number().int().min(1).max(50).default(30),
  direction: z.enum(["IN", "OUT"]).optional(),
  origin: stockMovementOrigin.optional(),
  productId: z.string().uuid().optional(),
  days: z.number().int().min(1).max(3650).optional(),
  q: z.string().trim().max(120).default(""),
});
export const stockMovementsSchema = z.object({
  items: z.array(
    z.object({
      id,
      productId: id,
      direction: z.enum(["IN", "OUT"]),
      quantity: z.number().int().positive(),
      reason: z.string(),
      bucket: z.enum(["SELLABLE", "DAMAGED"]),
      createdAt: z.string(),
      product: z.object({ name: z.string(), sku: z.string(), rawMaterialUnit: rawMaterialUnit.nullable() }),
      author: z.string().nullable(),
      origin: z.object({ type: stockMovementOrigin, id: z.string().nullable(), adjustment: z.string().nullable() }),
    })
  ),
  total,
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export type StockMovement = z.infer<typeof stockMovementsSchema>["items"][number];

// ECOM-02 — importação/exportação CSV e variações.
export const productImportPreviewSchema = z.object({
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  rows: z.array(
    z.object({
      line: z.number().int().positive(),
      sku: z.string(),
      status: z.enum(["NEW", "UNCHANGED", "ERROR"]),
      errors: z.array(z.string()),
    })
  ),
  summary: z.object({
    total: z.number().int().min(0),
    new: z.number().int().min(0),
    unchanged: z.number().int().min(0),
    errors: z.number().int().min(0),
  }),
  limits: z.object({ maxRows: z.number().int(), maxBytes: z.number().int() }),
  balancesImported: z.literal(false),
});
export const productImportResultSchema = z.object({
  id: z.string().uuid(),
  rowCount: z.number().int().positive(),
  createdCount: z.number().int().min(0),
  unchangedCount: z.number().int().min(0),
});
export const variantGenerationInput = z.object({
  parentId: z.string().uuid(),
  expectedCurrency: currency,
  costCents: cents,
  saleCents: cents,
  minQuantity: z.number().int().min(0).max(1000000000).optional(),
  axes: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(40),
        values: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
      })
    )
    .min(1)
    .max(3),
});
export type ProductImportPreview = z.infer<typeof productImportPreviewSchema>;

// Comercial · Lote 5 — Separação e envio. Filtros, contagens e páginas são da API.
const chargeStatus = z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]);
export const shippingSituation = z.enum(["NEW", "PARTIAL", "CHECKING"]);
export type ShippingSituation = z.infer<typeof shippingSituation>;
export const shippingQueueInput = z
  .object({
    page: z.number().int().positive().max(100000).default(1),
    q: z.string().trim().max(120).default(""),
    situation: shippingSituation.optional(),
    waitDays: z.number().int().min(1).max(365).optional(),
    charge: z.enum(["NONE", "PENDING", "OVERDUE", "PAID"]).optional(),
    /** Pedidos com conferência guardada neste aparelho. */
    checking: z.array(z.string().uuid()).max(50).default([]),
  })
  .default({ page: 1, q: "", checking: [] });
const pageMeta = { total: z.number().int().min(0), page: z.number().int().positive(), pages: z.number().int().positive() };
const partyName = z.object({ id: z.string().uuid(), name: z.string() });
export const shippingQueueSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().uuid(),
      createdAt: z.string(),
      customer: partyName.nullable(),
      hasNotes: z.boolean(),
      charge: chargeStatus.nullable(),
      lineCount: z.number().int().min(0),
      quantity: z.number().int().min(0),
      shippedQuantity: z.number().int().min(0),
    })
  ),
  totals: z.object({ ALL: z.number().int().min(0), NEW: z.number().int().min(0), PARTIAL: z.number().int().min(0), CHECKING: z.number().int().min(0) }),
  pendingUnits: z.number().int().min(0),
  ...pageMeta,
});
export type ShippingQueueItem = z.infer<typeof shippingQueueSchema>["items"][number];
export const shipmentsInput = z
  .object({
    page: z.number().int().positive().max(100000).default(1),
    q: z.string().trim().max(120).default(""),
    tracking: z.enum(["with", "without"]).optional(),
    days: z.number().int().min(1).max(3650).optional(),
  })
  .default({ page: 1, q: "" });
export const shipmentsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().uuid(),
      shippedAt: z.string(),
      carrier: z.string().nullable(),
      trackingCode: z.string().nullable(),
      author: z.string().nullable(),
      units: z.number().int().min(0),
      partial: z.boolean(),
      order: z.object({ id: z.string().uuid(), customer: partyName.nullable() }),
    })
  ),
  totals: z.object({ ALL: z.number().int().min(0), WITH: z.number().int().min(0), WITHOUT: z.number().int().min(0) }),
  ...pageMeta,
});
export type ShipmentListItem = z.infer<typeof shipmentsSchema>["items"][number];
export const shipmentDetailSchema = z.object({
  id: z.string().uuid(),
  shippedAt: z.string(),
  carrier: z.string().nullable(),
  trackingCode: z.string().nullable(),
  notes: z.string().nullable(),
  author: z.string().nullable(),
  lines: z.array(z.object({ id: z.string().uuid(), productId: z.string().uuid(), sku: z.string(), name: z.string(), quantity: z.number().int().positive() })),
  order: z.object({
    id: z.string().uuid(),
    status: z.enum(["OPEN", "FULFILLED", "CANCELED"]),
    customer: partyName.nullable(),
    charge: chargeStatus.nullable(),
    pendingUnits: z.number().int().min(0),
  }),
  /** Correções de transportadora e rastreio, da mais nova à mais antiga. */
  changes: z.array(
    z.object({
      id: z.string(),
      createdAt: z.string(),
      author: z.string().nullable(),
      before: z.object({ carrier: z.string().nullable(), trackingCode: z.string().nullable() }).nullable(),
    })
  ),
});
export type ShipmentDetail = z.infer<typeof shipmentDetailSchema>;
/** Só transportadora e rastreio. O que a pessoa viu vai junto, para não sobrescrever a correção de outra. */
export const shipmentTrackingInput = z.object({
  id: z.string().uuid(),
  carrier: z.string().trim().max(80),
  trackingCode: z.string().trim().max(100),
  expectedCarrier: z.string().max(80).nullable(),
  expectedTrackingCode: z.string().max(100).nullable(),
});

// ECOM-11 — fila de separação e envios parciais.
export const shipmentInput = z.object({
  id: z.string().uuid(),
  entryKey: key,
  // `shippedQuantity` é o que a tela mostrava como já enviado; as abas anteriores não informam.
  lines: z.array(z.object({ orderLineId: z.string().uuid(), quantity: z.number().int().min(1).max(1000000), shippedQuantity: z.number().int().min(0).max(1000000).optional() })).min(1).max(100),
  carrier: z.string().trim().max(80).optional(),
  trackingCode: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
});
const pickingOrderSchema = z.object({
  id: z.string().uuid(),
  createdAt: z.string(),
  customer: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  partiallyShipped: z.boolean(),
  lines: z.array(
    z.object({
      id: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int().positive(),
      shippedQuantity: z.number().int().min(0),
      pending: z.number().int().min(0),
      barcode: z.string().nullable(),
      kind: z.string(),
      binLocation: z.string().nullable().default(null),
      components: z
        .array(
          z.object({
            productId: z.string().uuid(),
            sku: z.string(),
            name: z.string(),
            barcode: z.string().nullable(),
            binLocation: z.string().nullable(),
            quantityPerKit: z.number().int().positive(),
          })
        )
        .default([]),
    })
  ),
  pickingRoute: z
    .array(
      z.object({
        productId: z.string().uuid(),
        sku: z.string(),
        name: z.string(),
        barcode: z.string().nullable(),
        binLocation: z.string().nullable(),
        quantity: z.number().int().positive(),
      })
    )
    .default([]),
  // ECOM-11: estimate from catalog data (no carrier is called); null when the API predates it.
  packageEstimate: z
    .object({
      units: z.number().int().min(0),
      weightGrams: z.number().int().min(0).nullable(),
      volumeCm3: z.number().int().min(0).nullable(),
      maxSideMm: z.number().int().positive().nullable(),
      complete: z.boolean(),
      missingWeight: z.array(z.string()),
      missingDimensions: z.array(z.string()),
    })
    .nullable()
    .default(null),
});
/** Resposta de um envio: o pedido como ficou e o envio que esta tentativa registrou, mesmo que outro tenha saído junto. */
export const shippedOrderSchema = salesOrderSchema.extend({ shipmentId: z.string().uuid() });
export const benchInput = z.object({ id: z.string().uuid(), attempt: key.optional() });
/** Bancada: um pedido pelo identificador. `order` é nulo quando não há o que separar; `status` diz por quê. */
export const benchSchema = z.object({
  id: z.string().uuid(),
  status: salesOrderStatus,
  /** O envio da tentativa informada na leitura, quando ela foi registrada. */
  registered: z.object({ shipmentId: z.string().uuid(), units: z.number().int().positive(), toCharge: z.boolean() }).nullable(),
  order: pickingOrderSchema
    .pick({ id: true, createdAt: true, packageEstimate: true })
    .extend({
      notes: z.string().nullable(),
      customer: partyName.extend({ address: z.string().nullable() }).nullable(),
      charge: chargeStatus.nullable(),
      lines: z.array(pickingOrderSchema.shape.lines.element.extend({ productId: z.string().uuid() })),
      /** Códigos que mais de um produto da empresa usa: a leitura pede para identificar o produto. */
      sharedBarcodes: z.array(z.object({ barcode: z.string(), products: z.array(z.object({ productId: z.string().uuid(), sku: z.string(), name: z.string() })).min(2) })),
    })
    .nullable(),
});
export type Bench = z.infer<typeof benchSchema>;
export type BenchOrder = NonNullable<Bench["order"]>;
/**
 * TEMPORÁRIO, até `PickingOrder`: contrato das abas anteriores ao Lote 5. Remoção: Plano Mestre, seção 23.1.
 * Comercial · Lote 1: a fila é paginada e pesquisada no servidor; `summary` cobre a fila inteira, sem o filtro.
 */
export const pickingQueueSchema = z.object({
  items: z.array(pickingOrderSchema),
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
  summary: z.object({
    orders: z.number().int().min(0),
    partiallyShipped: z.number().int().min(0),
    pendingUnits: z.number().int().min(0),
  }),
});
/** Aba anterior ao Lote 1: chama sem entrada e lê a lista simples. */
export const pickingListSchema = z.array(pickingOrderSchema);
export const pickingQueueInput = z
  .object({ page: z.number().int().positive().max(100000).default(1), q: z.string().trim().max(120).default("") })
  .optional();
/** Um pedido pelo identificador. `order` é nulo quando não há o que separar; `status` diz por quê. */
export const pickingLookupSchema = z.object({
  id: z.string().uuid(),
  status: salesOrderStatus,
  order: pickingOrderSchema.nullable(),
});
export type PickingOrder = z.infer<typeof pickingOrderSchema>;

// ECOM-01 — edição de produto (SKU, tipo e saldos não são editáveis).
export const productUpdateInput = z.object({
  id: z.string().uuid(),
  expectedVersion: z.number().int().min(0),
  name: z.string().trim().min(2).max(180).optional(),
  barcode: z.string().trim().max(64).optional(),
  minQuantity: z.number().int().min(0).max(1000000000).optional(),
  costCents: cents.optional(),
  saleCents: cents.optional(),
  active: z.boolean().optional(),
  binLocation: z.string().trim().max(32).regex(/^$|^[A-Za-z0-9][A-Za-z0-9./ -]*$/).optional(),
  /** Empty string removes the category. */
  categoryId: z.union([z.literal(""), z.string().uuid()]).optional(),
  brandId: z.union([z.literal(""), z.string().uuid()]).optional(),
  imageUrl: productImageUrl.nullable().optional(),
  shortDescription: z.string().max(280).optional(),
  description: z.string().max(5000).optional(),
  additionalInfo: z.string().max(2000).optional(),
  seoTitle: z.string().max(70).optional(),
  seoDescription: z.string().max(160).optional(),
  /** null clears the sheet. */
  technicalSheet: z.array(z.object({ name: z.string().max(60), value: z.string().max(200), unit: z.string().max(20).optional() })).max(50).nullable().optional(),
  weightGrams: z.number().int().min(1).max(1000000).nullable().optional(),
  lengthMm: z.number().int().min(1).max(10000).nullable().optional(),
  widthMm: z.number().int().min(1).max(10000).nullable().optional(),
  heightMm: z.number().int().min(1).max(10000).nullable().optional(),
});

// ECOM-06 — histórico de custo com vigência.
export const costHistorySchema = z.object({
  product: z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), kind: z.string(), costCents: cents, currency }),
  tracked: z.boolean(),
  revisions: z.array(
    z.object({
      id: z.string().uuid(),
      sequence: z.number().int(),
      costCents: cents,
      previousCostCents: cents.nullable(),
      source: z.enum(["BASELINE", "CREATED", "IMPORTED", "RECEIPT", "MANUAL_EDIT"]),
      sourceLabel: z.string(),
      reason: z.string().nullable(),
      effectiveAt: z.string(),
      actorUserId: z.string().nullable(),
      purchaseReceiptId: z.string().uuid().nullable(),
      supplierName: z.string().nullable(),
    })
  ),
  costAt: z.object({ at: z.string(), costCents: cents.nullable() }).nullable(),
});
export type CostHistory = z.infer<typeof costHistorySchema>;

// ECOM-03 — composição e custo do kit (agora ou em uma data, pelo histórico de custo dos componentes).
export const kitCostSchema = z.object({
  kit: z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), currency, saleCents: cents }),
  at: z.string().nullable(),
  totalCents: z.number().int().min(0).nullable(),
  complete: z.boolean(),
  unknownComponents: z.array(z.string()),
  fitsSaleLine: z.boolean(),
  marginCents: money.nullable(),
  components: z.array(
    z.object({
      componentId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int().positive(),
      unitCostCents: z.number().int().min(0).nullable(),
      lineCostCents: z.number().int().min(0).nullable(),
    })
  ),
  // Revisão da composição vigente na data; existed=false quando o kit ainda não existia.
  revision: z.object({ id: z.string().uuid(), version: z.number().int().positive() }).nullable().optional(),
  existed: z.boolean().optional(),
});
export type KitCost = z.infer<typeof kitCostSchema>;

// ECOM-02 — ficha técnica efetiva (herança do produto-pai calculada na leitura, sem cópia).
export const technicalSheetSchema = z.object({
  product: z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), kind: z.string(), version: z.number().int().min(0) }),
  parent: z.object({ id: z.string().uuid(), sku: z.string(), name: z.string() }).nullable(),
  items: z.array(
    z.object({
      name: z.string(),
      value: z.string(),
      unit: z.string().nullable().optional(),
      origin: z.enum(["INHERITED", "OVERRIDDEN", "OWN"]),
      inherited: z.object({ name: z.string(), value: z.string(), unit: z.string().nullable() }).nullable(),
    })
  ),
  hiddenParentItems: z.array(z.string()),
  policy: z.string(),
});
export type TechnicalSheet = z.infer<typeof technicalSheetSchema>;

// ECOM-03 — composição versionada do kit (revisões imutáveis; somente componentes simples).
const kitRevisionSource = z.enum(["BASELINE", "CREATED", "EDIT"]);
const kitInfo = z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), saleCents: cents, currency });
export const kitCompositionSchema = z.object({
  kit: kitInfo,
  tracked: z.boolean(),
  revisions: z.array(
    z.object({
      id: z.string().uuid(),
      version: z.number().int().positive(),
      source: kitRevisionSource,
      sourceLabel: z.string(),
      reason: z.string().nullable(),
      actorUserId: z.string().nullable(),
      effectiveAt: z.string(),
      current: z.boolean(),
      components: z.array(z.object({ productId: z.string().uuid(), sku: z.string(), name: z.string(), quantity: z.number().int().positive() })),
    })
  ),
});
export type KitComposition = z.infer<typeof kitCompositionSchema>;
const kitEvaluation = z.object({
  components: z.array(
    z.object({
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int().positive(),
      kind: z.string().nullable(),
      active: z.boolean(),
      unitCostCents: z.number().int().min(0).nullable(),
      available: z.number().int(),
    })
  ),
  totalCents: z.number().int().min(0).nullable(),
  complete: z.boolean(),
  unknownComponents: z.array(z.string()),
  availableKits: z.number().int().min(0),
});
export const kitCompositionPreviewSchema = z.object({
  kit: kitInfo,
  currentVersion: z.number().int().positive(),
  editable: z.boolean(),
  changed: z.boolean(),
  blockers: z.array(z.string()),
  changes: z.array(
    z.object({
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      quantityBefore: z.number().int().positive().nullable(),
      quantityAfter: z.number().int().positive().nullable(),
      change: z.enum(["ADDED", "REMOVED", "CHANGED", "UNCHANGED"]),
    })
  ),
  before: kitEvaluation,
  after: kitEvaluation,
  policy: z.string(),
});
export type KitCompositionPreview = z.infer<typeof kitCompositionPreviewSchema>;
export const kitCompositionInput = z.object({
  kitId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  components: z
    .array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(1_000_000_000) }))
    .min(1)
    .max(30),
});

// ECOM-06 — histórico de preço de venda com vigência.
export const priceHistorySchema = z.object({
  product: z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), kind: z.string(), saleCents: cents, currency }),
  tracked: z.boolean(),
  historyStartsAt: z.string().nullable(),
  revisions: z.array(
    z.object({
      id: z.string().uuid(),
      sequence: z.number().int(),
      priceCents: cents,
      previousPriceCents: cents.nullable(),
      source: z.enum(["BASELINE", "CREATED", "IMPORTED", "VARIANTS", "MANUAL_EDIT"]),
      sourceLabel: z.string(),
      reason: z.string().nullable(),
      effectiveAt: z.string(),
      actorUserId: z.string().nullable(),
    })
  ),
  priceAt: z.object({ at: z.string(), priceCents: cents.nullable() }).nullable(),
});
export type PriceHistory = z.infer<typeof priceHistorySchema>;

// ECOM-18 — estoque parado (análise explicável; datas, custos e valores ausentes ficam nulos).
export const stockAgingInput = z.object({
  days: z.union([z.literal(30), z.literal(60), z.literal(90), z.literal(180)]).default(90),
  categoryId: z.string().uuid().optional(),
  brandId: z.string().uuid().optional(),
  status: z.enum(["active", "inactive", "all"]).default("active"),
  sort: z.enum(["days", "value"]).default("days"),
  class: z.enum(["all", "STAGNANT", "NEVER_SOLD", "NEW"]).default("all"),
  q: z.string().trim().max(120).optional(),
  /** Sem página, a API devolve a lista inteira: é o que pedem as abas abertas antes do Lote 6. */
  page: z.number().int().positive().max(100000).optional(),
});
export const stockAgingSchema = z.object({
  generatedAt: z.string(),
  currency,
  filters: z.object({
    days: z.number().int(), status: z.string(), sort: z.string(), class: z.string(),
    categoryId: z.string().uuid().nullable(), brandId: z.string().uuid().nullable(),
  }),
  summary: z.object({
    stagnant: z.number().int().min(0),
    neverSold: z.number().int().min(0),
    new: z.number().int().min(0),
    moving: z.number().int().min(0),
    withoutAvailable: z.number().int().min(0),
    immobilizedCents: z.number().int().min(0),
    stagnantCents: z.number().int().min(0),
    neverSoldCents: z.number().int().min(0),
    stockCents: z.number().int().min(0),
    unknownCostProducts: z.number().int().min(0),
  }),
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
  rules: z.array(z.string()),
  rows: z.array(
    z.object({
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      kind: z.enum(["SIMPLE", "VARIANT"]),
      active: z.boolean(),
      category: z.string().nullable(),
      brand: z.string().nullable(),
      class: z.enum(["STAGNANT", "NEVER_SOLD", "NEW"]),
      classLabel: z.string(),
      daysWithoutSale: z.number().int().min(0).nullable(),
      daysSinceCreated: z.number().int().min(0),
      lastSaleAt: z.string().nullable(),
      lastEntryAt: z.string().nullable(),
      createdAt: z.string(),
      available: z.number().int().positive(),
      reserved: z.number().int().min(0),
      damaged: z.number().int().min(0),
      unitCostCents: cents.nullable(),
      immobilizedCents: z.number().int().min(0).nullable(),
    })
  ),
});
export type StockAging = z.infer<typeof stockAgingSchema>;

// ECOM-07 — edição de pedido aberto (prévia sem gravação e confirmação idempotente com versão).
export const salesOrderEditInput = z.object({
  id: z.string().uuid(),
  expectedVersion: z.number().int().min(0),
  lines: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().min(1).max(1000000),
        unitPriceCents: cents.optional(),
      })
    )
    .min(1)
    .max(100),
  discountCents: cents.optional(),
  notes: z.string().max(1000).optional(),
});
const editTotals = z.object({ subtotalCents: cents, discountCents: cents, shippingCents: cents, totalCents: cents });
export const salesOrderEditPreviewSchema = z.object({
  orderId: z.string().uuid(),
  version: z.number().int().min(0),
  editable: z.boolean(),
  blockers: z.array(z.string()),
  changed: z.boolean(),
  lines: z.array(
    z.object({
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      change: z.enum(["ADDED", "REMOVED", "CHANGED", "UNCHANGED"]),
      quantityBefore: z.number().int().nullable(),
      quantityAfter: z.number().int().nullable(),
      unitPriceBefore: cents.nullable(),
      unitPriceAfter: cents.nullable(),
      totalBefore: cents.nullable(),
      totalAfter: cents.nullable(),
    })
  ),
  stock: z.array(
    z.object({
      productId: z.string().uuid(),
      sku: z.string(),
      name: z.string(),
      reservedBefore: z.number().int().min(0),
      reservedAfter: z.number().int().min(0),
      delta: z.number().int(),
      available: z.number().int(),
      sufficient: z.boolean(),
    })
  ),
  totals: z.object({ before: editTotals, after: editTotals }),
  notes: z.object({ before: z.string().nullable(), after: z.string().nullable() }),
  // Avisos não bloqueantes (ex.: kit mantido na composição registrada na venda).
  notices: z.array(z.string()).default([]),
  policy: z.string(),
});
export type SalesOrderEditPreview = z.infer<typeof salesOrderEditPreviewSchema>;

