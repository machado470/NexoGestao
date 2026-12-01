import { z } from "zod";

// ECOM-20 — PDV nativo: sessão de caixa por operador, venda presencial e fechamento cego.
const cents = z.number().int().min(0).max(2_147_483_647);
const signedCents = z.number().int().min(-2_147_483_648).max(2_147_483_647);
export const posPaymentMethod = z.enum(["CASH", "PIX", "CARD", "TRANSFER", "OTHER"]);
export type PosPaymentMethod = z.infer<typeof posPaymentMethod>;
const entryKey = z.string().min(8).max(92);
const currency = z.string().regex(/^[A-Z]{3}$/);

export const posProductSchema = z.object({
  id: z.string().uuid(),
  sku: z.string(),
  name: z.string(),
  barcode: z.string().nullable(),
  kind: z.enum(["SIMPLE", "VARIANT", "KIT"]),
  saleCents: cents,
  currency,
  available: z.number().int().min(0),
});
export type PosProduct = z.infer<typeof posProductSchema>;

const payment = z.object({ method: posPaymentMethod, amountCents: cents, tenderedCents: cents.nullable(), changeCents: cents });
export const cashSessionSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["OPEN", "CLOSED"]),
  currency,
  operatorUserId: z.string(),
  operatorName: z.string().nullable(),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
  salesCount: z.number().int().min(0),
  totalSoldCents: cents,
  // Blind close: null for operators while the session is open.
  cash: z
    .object({
      openingCents: cents,
      suppliesCents: cents,
      withdrawalsCents: cents,
      cashSalesCents: cents,
      changeGivenCents: cents,
      expectedCents: signedCents,
      countedCents: cents.nullable(),
      differenceCents: signedCents.nullable(),
    })
    .nullable(),
  byMethod: z.array(z.object({ method: posPaymentMethod, count: z.number().int().min(0), amountCents: cents })).nullable(),
  openingNotes: z.string().nullable().optional(),
  closingNotes: z.string().nullable().optional(),
  movements: z
    .array(z.object({ id: z.string().uuid(), kind: z.enum(["SUPPLY", "WITHDRAWAL"]), amountCents: cents, reason: z.string(), createdAt: z.string() }))
    .nullable(),
  sales: z
    .array(
      z.object({
        id: z.string().uuid(),
        createdAt: z.string(),
        totalCents: cents,
        discountCents: cents,
        lineCount: z.number().int().min(0),
        customerName: z.string().nullable(),
        payments: z.array(payment),
      })
    )
    .nullable(),
});
export type CashSession = z.infer<typeof cashSessionSchema>;
export const currentSessionSchema = z.object({ session: cashSessionSchema.nullable() });

export const cashSessionListSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().uuid(),
      status: z.enum(["OPEN", "CLOSED"]),
      operatorUserId: z.string(),
      operatorName: z.string().nullable(),
      currency,
      openedAt: z.string(),
      closedAt: z.string().nullable(),
      salesCount: z.number().int().min(0),
      totalSoldCents: cents,
      expectedCashCents: signedCents.nullable(),
      countedCashCents: cents.nullable(),
      differenceCents: signedCents.nullable(),
    })
  ),
});
export type CashSessionListItem = z.infer<typeof cashSessionListSchema>["items"][number];

export const openCashSessionInput = z.object({ entryKey, expectedCurrency: currency, openingCashCents: cents, notes: z.string().trim().max(500).optional() });
export const cashMovementInput = z.object({
  entryKey,
  kind: z.enum(["SUPPLY", "WITHDRAWAL"]),
  amountCents: cents.min(1),
  reason: z.string().trim().min(3).max(200),
});
export const closeCashSessionInput = z.object({ sessionId: z.string().uuid(), countedCashCents: cents, notes: z.string().trim().max(500).optional() });
export const posSaleInput = z.object({
  entryKey,
  expectedCurrency: currency,
  customerId: z.string().uuid().optional(),
  discountCents: cents.optional(),
  lines: z
    .array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(1_000_000), unitPriceCents: cents.optional() }))
    .min(1)
    .max(100),
  payments: z
    .array(z.object({ method: posPaymentMethod, amountCents: cents.min(1), tenderedCents: cents.min(1).optional() }))
    .min(1)
    .max(10),
});
export type PosSaleInput = z.infer<typeof posSaleInput>;
export const posSaleSchema = z.object({
  order: z.object({ id: z.string().uuid(), channel: z.literal("POS"), status: z.literal("FULFILLED"), totalCents: cents, currency }).passthrough(),
  payments: z.array(payment),
});

// §26 — cliente opcional (dados mínimos) e comprovante não fiscal.
export const posCustomerSchema = z.object({ id: z.string().uuid(), name: z.string(), phoneHint: z.string().nullable() });
export type PosCustomer = z.infer<typeof posCustomerSchema>;
export const posReceiptSchema = z.object({
  receiptNumber: z.string().regex(/^PDV-[0-9A-F]{8}$/),
  orderId: z.string().uuid(),
  issuedAt: z.string(),
  organizationName: z.string(),
  operatorName: z.string().nullable(),
  sessionId: z.string().uuid(),
  customerName: z.string().nullable(),
  currency,
  lines: z.array(
    z.object({ sku: z.string(), name: z.string(), quantity: z.number().int().positive(), unitPriceCents: cents, totalCents: cents, returnedQuantity: z.number().int().min(0) })
  ),
  subtotalCents: cents,
  discountCents: cents,
  totalCents: cents,
  payments: z.array(payment),
  changeCents: cents,
  hasReturns: z.boolean(),
  notice: z.string(),
});
export type PosReceipt = z.infer<typeof posReceiptSchema>;
