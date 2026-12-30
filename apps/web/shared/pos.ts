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
/** Visível com o caixa aberto: o fundo, o que entrou e o que saiu. */
const drawer = z.object({ openingCents: cents, suppliesCents: cents, withdrawalsCents: cents, reversedSuppliesCents: cents, reversedWithdrawalsCents: cents });
export const cashSessionSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["OPEN", "CLOSED"]),
  currency,
  operatorUserId: z.string(),
  operatorName: z.string().nullable(),
  openedAt: z.string(),
  closedAt: z.string().nullable(),
  /** Só quando outra pessoa fechou o caixa. */
  closedByName: z.string().nullable(),
  salesCount: z.number().int().min(0),
  totalSoldCents: cents,
  drawer,
  // Fechamento cego: null para todos enquanto o caixa está aberto.
  cash: drawer.extend({
    cashRefundsCents: cents, cashSalesCents: cents, changeGivenCents: cents,
    expectedCents: signedCents, countedCents: cents.nullable(), differenceCents: signedCents.nullable(),
  }).nullable(),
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
        reversesMovementId: z.string().uuid().nullable(),
        reversed: z.boolean(),
      })
    )
    .nullable(),
});
export type CashSession = z.infer<typeof cashSessionSchema>;
export const currentSessionSchema = z.object({ session: cashSessionSchema.nullable() });

const operators = z.array(z.object({ id: z.string(), name: z.string().nullable() }));
const paging = { total: z.number().int().min(0), page: z.number().int().min(1), pages: z.number().int().min(1) };
const pageInput = z.number().int().min(1).max(100_000).default(1);
const figure = z.object({ count: z.number().int().min(0), cents });

// Comercial · Lote 7: caixas da equipe (supervisores), vendas do PDV e o detalhe de cada venda.
export const cashTeamInput = z.object({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(7),
  situation: z.enum(["open", "difference"]).optional(),
  operatorUserId: z.string().uuid().optional(),
  page: pageInput,
});
export const cashTeamSchema = z.object({
  currency,
  totals: z.object({
    all: z.object({ count: z.number().int().min(0), soldCents: cents }),
    open: z.object({ count: z.number().int().min(0), stale: z.number().int().min(0) }),
    difference: z.object({ count: z.number().int().min(0), cents: signedCents }),
  }),
  pendingRefunds: figure,
  operators,
  ...paging,
  items: z.array(z.object({
    id: z.string().uuid(), status: z.enum(["OPEN", "CLOSED"]), operatorUserId: z.string(), operatorName: z.string().nullable(), currency,
    openedAt: z.string(), closedAt: z.string().nullable(), stale: z.boolean(), salesCount: z.number().int().min(0), totalSoldCents: cents,
    expectedCashCents: signedCents.nullable(), countedCashCents: cents.nullable(), differenceCents: signedCents.nullable(),
  })),
});
export type CashTeamItem = z.infer<typeof cashTeamSchema>["items"][number];

export const posPeriod = z.enum(["today", "yesterday", "7", "30", "all"]);
export type PosPeriod = z.infer<typeof posPeriod>;
export const posSituation = z.enum(["returned", "pending"]);
export type PosSituation = z.infer<typeof posSituation>;
export const posSalesInput = z.object({
  q: z.string().trim().max(120).default(""),
  period: posPeriod.default("today"),
  situation: posSituation.optional(),
  operatorUserId: z.string().uuid().optional(),
  sessionId: z.string().uuid().optional(),
  page: pageInput,
});
export const posSalesSchema = z.object({
  currency, totals: z.object({ all: figure, returned: figure, pending: figure }), operators, ...paging,
  items: z.array(z.object({
    id: z.string().uuid(), receiptNumber: z.string(), createdAt: z.string(), totalCents: cents, customerName: z.string().nullable(), operatorName: z.string().nullable(),
    returned: z.boolean(), pending: z.boolean(),
    /** null: caixa ainda aberto, visto pelo operador. */
    methods: z.array(posPaymentMethod).nullable(),
  })),
});
export type PosSaleItem = z.infer<typeof posSalesSchema>["items"][number];
export const posRefundStatus = z.enum(["PENDING_CONFIRMATION", "CONFIRMED", "CANCELED"]);
export const posSaleDetailSchema = z.object({
  id: z.string().uuid(), receiptNumber: z.string(), createdAt: z.string(), currency, customerName: z.string().nullable(), operatorName: z.string().nullable(),
  subtotalCents: cents, discountCents: cents, totalCents: cents,
  lines: z.array(z.object({ id: z.string().uuid(), sku: z.string(), name: z.string(), quantity: z.number().int().positive(), returnedQuantity: z.number().int().min(0), unitPriceCents: cents })),
  payments: z.array(payment),
  returns: z.array(z.object({ id: z.string().uuid(), createdAt: z.string(), reason: z.string(), creditCents: cents, lines: z.array(z.object({ name: z.string(), quantity: z.number().int().positive(), damaged: z.boolean() })) })),
  refunds: z.array(z.object({
    id: z.string().uuid(), method: posPaymentMethod, amountCents: cents, status: posRefundStatus, createdAt: z.string(),
    confirmedAt: z.string().nullable(), confirmationRef: z.string().nullable(), canceledAt: z.string().nullable(), cancelReason: z.string().nullable(),
  })),
  unrefundedCents: cents,
});
export type PosSaleDetail = z.infer<typeof posSaleDetailSchema>;

// Devolução e reembolso em uma operação. O valor vem do servidor; a tela só mostra e confirma.
const returnQuoteLines = z.array(z.object({ orderLineId: z.string().uuid(), quantity: z.number().int().min(1).max(1_000_000) })).max(100);
export const posReturnQuoteInput = z.object({ orderId: z.string().uuid(), lines: returnQuoteLines });
export const posReturnQuoteSchema = z.object({
  totalCents: cents, currency, parts: z.array(z.object({ method: posPaymentMethod, amountCents: cents })),
  drawers: z.array(z.object({ sessionId: z.string().uuid(), operatorName: z.string().nullable(), own: z.boolean(), enough: z.boolean() })),
});
export type PosReturnQuote = z.infer<typeof posReturnQuoteSchema>;
export const posRefundReturnedInput = z.object({
  orderId: z.string().uuid(), entryKey: z.string().min(8).max(90), reason: z.string().trim().min(3).max(200), expectedCents: cents, sessionId: z.string().uuid().optional(),
});
export const posReturnInput = posRefundReturnedInput.extend({
  lines: z.array(z.object({ orderLineId: z.string().uuid(), quantity: z.number().int().min(1).max(1_000_000), condition: z.enum(["SELLABLE", "DAMAGED"]) })).min(1).max(100),
});
export const posRefundSettledSchema = z.object({ status: posRefundStatus });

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
  /** A tentativa já tinha sido registrada: nada novo foi gravado. */
  replayed: z.boolean(),
});
/** O que aconteceu com uma tentativa cuja resposta se perdeu. */
export const posAttemptSchema = z.object({
  sale: z.object({ orderId: z.string().uuid(), receiptNumber: z.string(), totalCents: cents, currency, createdAt: z.string(), changeCents: cents }).nullable(),
});
export type PosAttempt = NonNullable<z.infer<typeof posAttemptSchema>["sale"]>;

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

// §31 — planilha dos caixas abertos no período (fuso da empresa; até 92 dias).
const reportDate = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
export const cashReportInput = z.object({ from: reportDate, to: reportDate, operatorUserId: z.string().uuid().optional() });
