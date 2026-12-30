import { z } from "zod";
import { rolesProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import {
  cashMovementInput,
  cashReportInput,
  cashSessionSchema,
  cashTeamInput,
  cashTeamSchema,
  closeCashSessionInput,
  currentSessionSchema,
  openCashSessionInput,
  posAttemptSchema,
  posCustomerSchema,
  posProductSchema,
  posReceiptSchema,
  posRefundReturnedInput,
  posRefundSettledSchema,
  posReturnInput,
  posReturnQuoteInput,
  posReturnQuoteSchema,
  posSaleDetailSchema,
  posSaleInput,
  posSaleSchema,
  posSalesInput,
  posSalesSchema,
} from "../../shared/pos";
import { exportFileSchema } from "../../shared/ledger";

/** ECOM-20 — PDV. Operators: ADMIN, MANAGER and STAFF (own session); supervisors: ADMIN and MANAGER. Never an orgId. */
const operatorProcedure = rolesProcedure(["MANAGER", "STAFF"]);
const supervisorProcedure = rolesProcedure(["MANAGER"]);

const read = async (ctx: any, path: string) => unwrapNexoApiResponse(await nexoFetch(ctx, `/commerce/pos/${path}`, { method: "GET" }));
const write = async (ctx: any, path: string, input: unknown) =>
  unwrapNexoApiResponse(await nexoFetch(ctx, `/commerce/pos/${path}`, { method: "POST", body: JSON.stringify(input) }));

const query = (input: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(input).flatMap(([key, value]) => (value === undefined || value === "" ? [] : [[key, String(value)]]))).toString();

export const posRouter = router({
  // §31: planilha dos caixas do período (supervisores), auditada pela API.
  exportCashReport: supervisorProcedure
    .input(cashReportInput)
    .query(async ({ ctx, input }) => exportFileSchema("caixa").parse(await read(ctx, `reports/cash/export?${query(input)}`))),
  products: operatorProcedure
    .input(z.object({ q: z.string().trim().max(120).default("") }))
    .query(async ({ ctx, input }) => z.array(posProductSchema).parse(await read(ctx, `products?${new URLSearchParams({ q: input.q })}`))),
  customers: operatorProcedure
    .input(z.object({ q: z.string().trim().min(2).max(120) }))
    .query(async ({ ctx, input }) => z.array(posCustomerSchema).max(10).parse(await read(ctx, `customers?${new URLSearchParams({ q: input.q })}`))),
  receipt: operatorProcedure
    .input(z.object({ orderId: z.string().uuid() }))
    .query(async ({ ctx, input }) => posReceiptSchema.parse(await read(ctx, `sales/${encodeURIComponent(input.orderId)}/receipt`))),
  currentSession: operatorProcedure.query(async ({ ctx }) => currentSessionSchema.parse(await read(ctx, "session"))),
  openSession: operatorProcedure.input(openCashSessionInput).mutation(async ({ ctx, input }) => currentSessionSchema.parse(await write(ctx, "session", input))),
  recordMovement: operatorProcedure.input(cashMovementInput).mutation(async ({ ctx, input }) => currentSessionSchema.parse(await write(ctx, "session/movements", input))),
  sell: operatorProcedure.input(posSaleInput).mutation(async ({ ctx, input }) => posSaleSchema.parse(await write(ctx, "sales", input))),
  attempt: operatorProcedure
    .input(z.object({ entryKey: z.string().min(8).max(92) }))
    .query(async ({ ctx, input }) => posAttemptSchema.parse(await read(ctx, `attempts/${encodeURIComponent(input.entryKey)}`))),
  // Comercial · Lote 7: o operador recebe só as próprias vendas; quem decide é a API.
  sales: operatorProcedure.input(posSalesInput).query(async ({ ctx, input }) => posSalesSchema.parse(await read(ctx, `sales?${query(input)}`))),
  sale: operatorProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => posSaleDetailSchema.parse(await read(ctx, `sales/${encodeURIComponent(input.id)}`))),
  closeSession: operatorProcedure
    .input(closeCashSessionInput)
    .mutation(async ({ ctx, input: { sessionId, ...input } }) => cashSessionSchema.parse(await write(ctx, `sessions/${encodeURIComponent(sessionId)}/close`, input))),
  sessionReport: operatorProcedure
    .input(z.object({ sessionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => cashSessionSchema.parse(await read(ctx, `sessions/${encodeURIComponent(input.sessionId)}`))),
  // ADR 0005 fase 1 — supervisores (ADMIN/MANAGER).
  returnQuote: supervisorProcedure
    .input(posReturnQuoteInput)
    .query(async ({ ctx, input: { orderId, ...input } }) => posReturnQuoteSchema.parse(await write(ctx, `sales/${encodeURIComponent(orderId)}/return-quote`, input))),
  returnAndRefund: supervisorProcedure
    .input(posReturnInput)
    .mutation(async ({ ctx, input: { orderId, ...input } }) => posSaleDetailSchema.parse(await write(ctx, `sales/${encodeURIComponent(orderId)}/return-refund`, input))),
  refundReturned: supervisorProcedure
    .input(posRefundReturnedInput)
    .mutation(async ({ ctx, input: { orderId, ...input } }) => posSaleDetailSchema.parse(await write(ctx, `sales/${encodeURIComponent(orderId)}/refund-returned`, input))),
  confirmRefund: supervisorProcedure
    .input(z.object({ refundId: z.string().uuid(), confirmationRef: z.string().trim().max(120).optional() }))
    .mutation(async ({ ctx, input: { refundId, ...input } }) => posRefundSettledSchema.parse(await write(ctx, `refunds/${encodeURIComponent(refundId)}/confirm`, input))),
  cancelRefund: supervisorProcedure
    .input(z.object({ refundId: z.string().uuid(), reason: z.string().trim().min(3).max(200) }))
    .mutation(async ({ ctx, input: { refundId, ...input } }) => posRefundSettledSchema.parse(await write(ctx, `refunds/${encodeURIComponent(refundId)}/cancel`, input))),
  reverseMovement: supervisorProcedure
    .input(z.object({ movementId: z.string().uuid(), entryKey: z.string().min(8).max(100), reason: z.string().trim().min(3).max(200) }))
    .mutation(async ({ ctx, input: { movementId, ...input } }) =>
      z.object({ reversed: z.literal(true) }).parse(await write(ctx, `movements/${encodeURIComponent(movementId)}/reverse`, input))
    ),
  sessions: supervisorProcedure.input(cashTeamInput).query(async ({ ctx, input }) => cashTeamSchema.parse(await read(ctx, `sessions?${query(input)}`))),
});
