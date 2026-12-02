import { z } from "zod";
import { otherCurrencyAmountSchema } from "./ledger";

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
      // ADR 0005 fase 1: estornos compensatórios e reembolsos em dinheiro desta sessão.
      reversedSuppliesCents: cents.default(0),
      reversedWithdrawalsCents: cents.default(0),
      cashRefundsCents: cents.default(0),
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
    .array(
      z.object({
        id: z.string().uuid(),
        kind: z.enum(["SUPPLY", "WITHDRAWAL", "REVERSAL"]),
        amountCents: cents,
        reason: z.string(),
        createdAt: z.string(),
        reversesMovementId: z.string().uuid().nullable().default(null),
        reversed: z.boolean().default(false),
      })
    )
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

// ADR 0005 fase 1 — reembolsos compensatórios (ADMIN/MANAGER), conciliação manual e estornos de caixa.
export const posRefundStatus = z.enum(["PENDING_CONFIRMATION", "CONFIRMED", "CANCELED"]);
export const posRefundSchema = z.object({
  id: z.string().uuid(),
  salesOrderId: z.string().uuid(),
  salesReturnId: z.string().uuid(),
  sessionId: z.string().uuid().nullable(),
  method: posPaymentMethod,
  amountCents: cents,
  status: posRefundStatus,
  reason: z.string(),
  createdAt: z.string(),
  authorizedByUserId: z.string(),
  confirmedAt: z.string().nullable(),
  confirmationRef: z.string().nullable(),
  canceledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
});
export type PosRefund = z.infer<typeof posRefundSchema>;
export const posRefundableSchema = z.object({
  orderId: z.string().uuid(),
  receiptNumber: z.string(),
  currency,
  totalCents: cents,
  byMethod: z.array(z.object({ method: posPaymentMethod, paidCents: cents, refundedCents: cents })),
  returns: z.array(z.object({ id: z.string().uuid(), createdAt: z.string(), reason: z.string(), creditCents: cents, refundedCents: cents, remainingCents: cents })),
  refunds: z.array(posRefundSchema),
  lines: z.array(z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), quantity: z.number().int().positive(), returnedQuantity: z.number().int().min(0), unitPriceCents: cents })),
});
export type PosRefundable = z.infer<typeof posRefundableSchema>;
export const posPendingRefundsSchema = z.object({ items: z.array(posRefundSchema.extend({ receiptNumber: z.string() })) });
export const posRefundInput = z.object({
  entryKey: z.string().min(8).max(100),
  salesOrderId: z.string().uuid(),
  salesReturnId: z.string().uuid(),
  method: posPaymentMethod,
  amountCents: cents.min(1),
  sessionId: z.string().uuid().optional(),
  reason: z.string().trim().min(3).max(200),
});
export const posReturnInput = z.object({
  orderId: z.string().uuid(),
  entryKey: z.string().min(8).max(100),
  reason: z.string().trim().min(3).max(500),
  lines: z.array(z.object({ orderLineId: z.string().uuid(), quantity: z.number().int().min(1).max(1_000_000), condition: z.enum(["SELLABLE", "DAMAGED"]) })).min(1).max(100),
});

// ADR 0005 fase 1 — recebimentos por origem no Financeiro (composição somente leitura).
const posReceipts = z.object({
  origin: z.literal("POS"),
  receivedCents: cents,
  paymentsCount: z.number().int().min(0),
  refundedCents: cents,
  pendingRefundCents: cents,
  pendingRefundCount: z.number().int().min(0),
  netCents: signedCents,
});
export const receivedByOriginSchema = z.object({
  total: z.object({
    paidAmountCents: signedCents,
    posReceipts,
    receivedByOrigin: z.array(z.object({ origin: z.enum(["CHARGES", "POS"]), netCents: signedCents })),
    totalReceivedAmountCents: signedCents,
    // ADR 0005 fase 2: fonte dos KPIs (documentos ou razão, após conciliação).
    kpiSource: z.enum(["LEGACY", "LEDGER"]).default("LEGACY"),
    // §29: current month in the organization's timezone (same bucketing as revenue by month).
    currentMonth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    // §30: totals are in the organization currency; other currencies are listed apart (R2); parallel check (R5).
    currency: z.string().length(3).optional(),
    otherCurrencies: z.array(otherCurrencyAmountSchema).optional(),
    reconciled: z.boolean().nullable().optional(),
  }),
  currentMonth: z
    .object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      netAmountCents: signedCents,
      posAmountCents: cents,
      posRefundedAmountCents: cents,
      posNetAmountCents: signedCents,
      totalNetAmountCents: signedCents,
    })
    .nullable(),
});
export type ReceivedByOrigin = z.infer<typeof receivedByOriginSchema>;

// §31 — relatório de caixa por operador e período (sessões abertas no período, fuso da empresa; até 92 dias).
const reportDate = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
export const cashReportInput = z.object({
  from: reportDate,
  to: reportDate,
  operatorUserId: z.string().uuid().optional(),
  page: z.number().int().min(1).max(10_000).default(1),
});
const nonNeg = z.number().int().min(0);
const cashTotals = {
  sessions: nonNeg,
  openSessions: nonNeg,
  salesCount: nonNeg,
  totalSoldCents: cents,
  receivedByMethod: z.object({ CASH: cents, PIX: cents, CARD: cents, TRANSFER: cents, OTHER: cents }),
  changeGivenCents: cents,
  suppliesCents: cents,
  withdrawalsCents: cents,
  reversedSuppliesCents: cents,
  reversedWithdrawalsCents: cents,
  reversalsCount: nonNeg,
  cashRefundsCents: cents,
  refundsOnSales: z.object({ confirmedCents: cents, pendingCents: cents, canceledCount: nonNeg }),
  closedSessions: nonNeg,
  expectedCents: signedCents,
  countedCents: cents,
  differenceCents: signedCents,
  sessionsWithDifference: nonNeg,
};
export const cashReportSchema = z.object({
  scope: z.object({ from: z.string(), to: z.string(), timeZone: z.string(), operatorUserId: z.string().nullable(), basis: z.string() }),
  totalsByCurrency: z.array(z.object({ currency: z.string().length(3), ...cashTotals })),
  operators: z.array(z.object({ operatorUserId: z.string(), operatorName: z.string().nullable(), currency: z.string().length(3), ...cashTotals })),
  sessions: z.object({
    page: z.number().int().min(1),
    pages: z.number().int().min(1),
    total: nonNeg,
    items: z.array(
      z.object({
        id: z.string(),
        operatorUserId: z.string(),
        operatorName: z.string().nullable(),
        status: z.enum(["OPEN", "CLOSED"]),
        currency: z.string().length(3),
        openedAt: z.string(),
        closedAt: z.string().nullable(),
        openingCents: cents,
        expectedNowCents: signedCents.nullable(),
        ...cashTotals,
      })
    ),
  }),
  ledgerCheck: z.object({ paymentsCents: cents, ledgerCents: cents, matches: z.boolean() }),
  definitions: z.record(z.string(), z.string()),
});
export type CashReport = z.infer<typeof cashReportSchema>;
