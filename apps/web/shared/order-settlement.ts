import { z } from "zod";
import { orderMoneySchema } from "./commerce";

const cents = z.number().int().min(0);
/** Comercial · Lote A — o dinheiro de um pedido de venda, na leitura própria do Financeiro. */
export const orderSettlementSchema = z.object({
  orderId: z.string(),
  money: orderMoneySchema,
  manualRefundsEnabled: z.boolean(),
  link: z.object({ status: z.enum(["OPEN", "CLOSING", "CLOSED", "PAID"]), amountCents: cents, expiresAt: z.string() }).nullable(),
  payments: z.array(z.object({
    id: z.string(),
    chargeId: z.string(),
    amountCents: cents,
    method: z.enum(["PIX", "CASH", "CARD", "TRANSFER", "OTHER"]),
    paidAt: z.string(),
    provider: z.boolean(),
    disputed: z.boolean(),
    refundableCents: cents,
    refunds: z.array(z.object({
      id: z.string(),
      amountCents: cents,
      source: z.enum(["PROVIDER", "MANUAL"]),
      refundedAt: z.string(),
      reason: z.string().nullable(),
      author: z.string().nullable(),
      reversedAt: z.string().nullable(),
      reversalReason: z.string().nullable(),
      reversedBy: z.string().nullable(),
    })),
  })),
});
export type OrderSettlement = z.infer<typeof orderSettlementSchema>;
export const suspendedChargeSchema = z.object({ chargeId: z.string(), orderId: z.string(), amountCents: cents, correctCents: cents, currency: z.string() });
export type SuspendedCharge = z.infer<typeof suspendedChargeSchema>;
