import { z } from "zod";
import { rolesProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import {
  cashMovementInput,
  cashReportInput,
  cashReportSchema,
  cashSessionListSchema,
  cashSessionSchema,
  closeCashSessionInput,
  currentSessionSchema,
  openCashSessionInput,
  posProductSchema,
  posCustomerSchema,
  posReceiptSchema,
  posRefundableSchema,
  posPendingRefundsSchema,
  posRefundInput,
  posReturnInput,
  posRefundSchema,
  posSaleInput,
  posSaleSchema,
} from "../../shared/pos";
import { exportFileSchema } from "../../shared/ledger";

/** ECOM-20 — PDV. Operators: ADMIN, MANAGER and STAFF (own session); supervisors: ADMIN and MANAGER. Never an orgId. */
const operatorProcedure = rolesProcedure(["MANAGER", "STAFF"]);
const supervisorProcedure = rolesProcedure(["MANAGER"]);

const read = async (ctx: any, path: string) => unwrapNexoApiResponse(await nexoFetch(ctx, `/commerce/pos/${path}`, { method: "GET" }));
const write = async (ctx: any, path: string, input: unknown) =>
  unwrapNexoApiResponse(await nexoFetch(ctx, `/commerce/pos/${path}`, { method: "POST", body: JSON.stringify(input) }));

const reportQs = (input: { from: string; to: string; operatorUserId?: string; page?: number }) => {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  if (input.operatorUserId) params.set("operatorUserId", input.operatorUserId);
  if (input.page) params.set("page", String(input.page));
  return params.toString();
};

export const posRouter = router({
  // §31: relatório de caixa por operador e período (supervisores) e o mesmo em CSV (auditado pela API).
  cashReport: supervisorProcedure
    .input(cashReportInput)
    .query(async ({ ctx, input }) => cashReportSchema.parse(await read(ctx, `reports/cash?${reportQs(input)}`))),
  exportCashReport: supervisorProcedure
    .input(cashReportInput.omit({ page: true }))
    .query(async ({ ctx, input }) => exportFileSchema("caixa").parse(await read(ctx, `reports/cash/export?${reportQs(input)}`))),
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
  closeSession: operatorProcedure
    .input(closeCashSessionInput)
    .mutation(async ({ ctx, input: { sessionId, ...input } }) => cashSessionSchema.parse(await write(ctx, `sessions/${encodeURIComponent(sessionId)}/close`, input))),
  sessionReport: operatorProcedure
    .input(z.object({ sessionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => cashSessionSchema.parse(await read(ctx, `sessions/${encodeURIComponent(input.sessionId)}`))),
  // ADR 0005 fase 1 — supervisores (ADMIN/MANAGER).
  refundable: supervisorProcedure
    .input(z.object({ orderId: z.string().uuid() }))
    .query(async ({ ctx, input }) => posRefundableSchema.parse(await read(ctx, `sales/${encodeURIComponent(input.orderId)}/refunds`))),
  registerReturn: supervisorProcedure
    .input(posReturnInput)
    .mutation(async ({ ctx, input: { orderId, ...input } }) => posRefundableSchema.parse(await write(ctx, `sales/${encodeURIComponent(orderId)}/returns`, input))),
  refund: supervisorProcedure.input(posRefundInput).mutation(async ({ ctx, input }) => posRefundableSchema.parse(await write(ctx, "refunds", input))),
  pendingRefunds: supervisorProcedure.query(async ({ ctx }) => posPendingRefundsSchema.parse(await read(ctx, "refunds/pending"))),
  confirmRefund: supervisorProcedure
    .input(z.object({ refundId: z.string().uuid(), confirmationRef: z.string().trim().max(120).optional() }))
    .mutation(async ({ ctx, input: { refundId, ...input } }) => posRefundSchema.parse(await write(ctx, `refunds/${encodeURIComponent(refundId)}/confirm`, input))),
  cancelRefund: supervisorProcedure
    .input(z.object({ refundId: z.string().uuid(), reason: z.string().trim().min(3).max(200) }))
    .mutation(async ({ ctx, input: { refundId, ...input } }) => posRefundSchema.parse(await write(ctx, `refunds/${encodeURIComponent(refundId)}/cancel`, input))),
  reverseMovement: supervisorProcedure
    .input(z.object({ movementId: z.string().uuid(), entryKey: z.string().min(8).max(100), reason: z.string().trim().min(3).max(200) }))
    .mutation(async ({ ctx, input: { movementId, ...input } }) =>
      z.object({ reversed: z.literal(true) }).parse(await write(ctx, `movements/${encodeURIComponent(movementId)}/reverse`, input))
    ),
  sessions: supervisorProcedure
    .input(z.object({ status: z.enum(["OPEN", "CLOSED"]).optional() }))
    .query(async ({ ctx, input }) => cashSessionListSchema.parse(await read(ctx, `sessions${input.status ? `?status=${input.status}` : ""}`))),
});
