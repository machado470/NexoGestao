import { z } from "zod";
import { receivedByOriginSchema } from "../../shared/pos";
import { orderSettlementSchema, suspendedChargeSchema } from "../../shared/order-settlement";
import { financeReaderProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import {
  serviceOrderBillingTreatmentSchema,
  withoutBillingTreatment,
} from "../../shared/service-order-billing-treatment";

const paginationInput = z.object({
  page: z.number().int().positive().default(1),
  limit: z.number().int().positive().default(20),
});

const isoDateSchema = z.string().datetime({ offset: true });
const moneyCentsSchema = z.number().int().nonnegative();
const chargeStatusSchema = z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]);
const operationStatusSchema = z.enum([
  "executed",
  "queued",
  "skipped",
  "blocked",
  "duplicate",
  "retry_scheduled",
  "failed",
  "degraded",
]);
const operationSchema = z.object({
  status: operationStatusSchema,
  reason: z.string().nullable(),
  idempotencyKey: z.string().nullable(),
  executionKey: z.string().nullable(),
  correlationId: z.string().nullable(),
  requestId: z.string().nullable(),
}).strict();
const degradedSchema = z.object({
  channel: z.literal("whatsapp"),
  reason: z.literal("whatsapp_send_failed"),
  fallback: z.literal("message_queued"),
  status: z.literal("retry_scheduled"),
}).strict();

const createChargeOutputSchema = z.object({
  id: z.string(),
  customerId: z.string(),
  serviceOrderId: z.string().nullable(),
  amountCents: moneyCentsSchema,
  status: chargeStatusSchema,
  dueDate: isoDateSchema,
  idempotent: z.boolean(),
  operation: operationSchema,
  degraded: degradedSchema.nullable().optional(),
}).strict();

const updateChargeOutputSchema = z.object({
  id: z.string(),
  amountCents: moneyCentsSchema,
  status: chargeStatusSchema,
  dueDate: isoDateSchema,
  paidAt: isoDateSchema.nullable(),
  notes: z.string().nullable(),
  updatedAt: isoDateSchema,
}).strict();

const cancelChargeOutputSchema = z.object({
  id: z.string(),
  status: z.literal("CANCELED"),
  canceledAt: isoDateSchema.nullable(),
  canceledByUserId: z.string().nullable(),
  cancellationReason: z.string().nullable(),
  idempotent: z.boolean().optional(),
}).strict();

const payChargeOutputSchema = z.object({
  ok: z.literal(true),
  paymentId: z.string(),
  idempotent: z.boolean(),
  operation: operationSchema,
  degraded: degradedSchema.nullable().optional(),
}).strict();

const customerSchema = z
  .object({
    id: z.string(),
    orgId: z.string(),
    name: z.string(),
    phone: z.string(),
    email: z.string().nullable(),
    cpfCnpj: z.string().nullable(),
    address: z.string().nullable(),
    notes: z.string().nullable(),
    active: z.boolean(),
    // F2 · Lote 10: cadastro unificado em outro cliente.
    mergedIntoId: z.string().nullable().optional(),
    mergedAt: isoDateSchema.nullable().optional(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

const serviceOrderRecordSchema = z
  .object({
    id: z.string(),
    orgId: z.string(),
    customerId: z.string(),
    idempotencyKey: z.string().nullable(),
    appointmentId: z.string().nullable(),
    assignedToPersonId: z.string().nullable(),
    title: z.string(),
    description: z.string().nullable(),
    status: z.enum(["OPEN", "ASSIGNED", "IN_PROGRESS", "DONE", "CANCELED"]),
    priority: z.number().int(),
    scheduledFor: isoDateSchema.nullable(),
    startedAt: isoDateSchema.nullable(),
    finishedAt: isoDateSchema.nullable(),
    amountCents: moneyCentsSchema.nullable(),
    dueDate: isoDateSchema.nullable(),
    cancellationReason: z.string().nullable(),
    outcomeSummary: z.string().nullable(),
    billingTreatment: serviceOrderBillingTreatmentSchema.optional(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

const serviceOrderSchema = serviceOrderRecordSchema.transform(withoutBillingTreatment);

const chargePaymentSchema = z
  .object({
    amountCents: moneyCentsSchema,
    refunds: z.array(z.object({ amountCents: moneyCentsSchema, reversedAt: isoDateSchema.nullable().optional() }).strict()).optional(),
    paidAt: isoDateSchema,
    method: z.enum(["PIX", "CASH", "CARD", "TRANSFER", "OTHER"]),
  })
  .strict();

const chargeSchema = z
  .object({
    id: z.string(),
    orgId: z.string(),
    customerId: z.string(),
    idempotencyKey: z.string().nullable(),
    serviceOrderId: z.string().nullable(),
    // ECOM-13: cobrança gerada a partir de pedido de venda (ausente em respostas anteriores).
    salesOrderId: z.string().nullable().optional(),
    amountCents: moneyCentsSchema,
    currency: z.string(),
    status: chargeStatusSchema,
    dueDate: isoDateSchema,
    paidAt: isoDateSchema.nullable(),
    canceledAt: isoDateSchema.nullable(),
    cancellationReason: z.string().nullable(),
    canceledByUserId: z.string().nullable(),
    notes: z.string().nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
    customer: customerSchema,
    serviceOrder: serviceOrderSchema.nullable(),
    payments: z.array(chargePaymentSchema),
    paidAmountCents: moneyCentsSchema,
    refundedAmountCents: moneyCentsSchema.optional(),
    netReceivedAmountCents: moneyCentsSchema.optional(),
    balanceCents: moneyCentsSchema,
    daysOverdue: z.number().int().nonnegative().nullable(),
    evaluatedAt: isoDateSchema,
  })
  .strict();

const listPayloadSchema = z.object({
  items: z.array(chargeSchema),
  meta: z
    .object({
      page: z.number().int().positive(),
      limit: z.number().int().positive(),
      total: z.number().int().nonnegative(),
      pages: z.number().int().nonnegative(),
    })
    .strict(),
}).strict();

const chargesListOutputSchema = z
  .object({
    data: z.array(chargeSchema),
    pagination: listPayloadSchema.shape.meta,
  })
  .strict();

/**
 * Browser-facing contracts for a single charge and for the collection queue.
 *
 * Upstream schemas validate the API payload strictly, including the
 * requester's own `orgId` and the private `ServiceOrder.billingTreatment`.
 * The mappers drop both (the tenant id is already known from the session and
 * unused by the UI; billingTreatment is private to the API, see
 * ServiceOrderPublicShapeInterceptor), and the public schemas validate the
 * result strictly again as the procedure output.
 */
function withoutTenantId<T extends { orgId?: unknown }>({
  orgId: _tenant,
  ...publicValue
}: T): Omit<T, "orgId"> {
  return publicValue;
}

const paymentMethodSchema = z.enum(["PIX", "CASH", "CARD", "TRANSFER", "OTHER"]);

const paymentRecordSchema = z
  .object({
    id: z.string(),
    orgId: z.string(),
    chargeId: z.string(),
    amountCents: moneyCentsSchema,
    method: paymentMethodSchema,
    paidAt: isoDateSchema,
    notes: z.string().nullable(),
    externalRef: z.string().nullable(),
    createdAt: isoDateSchema,
    refunds: z
      .array(
        z
          .object({
            amountCents: moneyCentsSchema,
            reversedAt: isoDateSchema.nullable().optional(),
          })
          .strict()
      )
      .optional(),
  })
  .strict();

/** Values come from the CollectionPriority/Action/RiskLevel types in apps/api finance.service.ts. */
const collectionActionSchema = z.enum([
  "SEND_PAYMENT_LINK",
  "SEND_REMINDER",
  "CALL_CUSTOMER",
  "REVIEW_CHARGE",
  "WAIT_FOR_DUE_DATE",
]);

const financialOperationalSummarySchema = z
  .object({
    priority: z.enum(["HIGH", "MEDIUM", "LOW"]),
    priorityReason: z.string(),
    daysOverdue: z.number().int().nonnegative(),
    lastPaymentDate: isoDateSchema.nullable(),
    lastContactDate: isoDateSchema.nullable(),
    lastChargeReminderDate: isoDateSchema.nullable(),
    riskLevel: z.enum(["NORMAL", "WARNING", "RESTRICTED", "SUSPENDED"]).nullable(),
    recommendedAction: collectionActionSchema,
    recommendedActionTarget: z.enum(["CUSTOMER", "CHARGE"]),
    evaluatedAt: isoDateSchema,
  })
  .strict();

const chargeRecordShape = chargeSchema.omit({
  customer: true,
  serviceOrder: true,
  payments: true,
});

const upstreamChargeDetailSchema = chargeRecordShape
  .extend({
    customer: customerSchema,
    serviceOrder: serviceOrderRecordSchema.nullable(),
    payments: z.array(paymentRecordSchema),
  })
  .strict();

const upstreamQueueItemSchema = chargeRecordShape
  .omit({
    refundedAmountCents: true,
    netReceivedAmountCents: true,
    daysOverdue: true,
    evaluatedAt: true,
  })
  .extend({
    customer: customerSchema,
    serviceOrder: serviceOrderRecordSchema.nullable(),
    payments: z.array(paymentRecordSchema),
    financialOperationalSummary: financialOperationalSummarySchema,
    nextBestCollectionAction: collectionActionSchema,
  })
  .strict();

const upstreamOperationalQueueSchema = z
  .object({
    items: z.array(upstreamQueueItemSchema),
    meta: z
      .object({
        limit: z.number().int().positive(),
        total: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

const publicCustomerSchema = customerSchema.omit({ orgId: true }).strict();
const publicServiceOrderSchema = serviceOrderRecordSchema
  .omit({ orgId: true, billingTreatment: true })
  .strict();
const publicPaymentSchema = paymentRecordSchema.omit({ orgId: true }).strict();

const chargeDetailOutputSchema = upstreamChargeDetailSchema
  .omit({ orgId: true })
  .extend({
    customer: publicCustomerSchema,
    serviceOrder: publicServiceOrderSchema.nullable(),
    payments: z.array(publicPaymentSchema),
  })
  .strict();

const operationalQueueOutputSchema = upstreamOperationalQueueSchema
  .extend({
    items: z.array(
      upstreamQueueItemSchema
        .omit({ orgId: true })
        .extend({
          customer: publicCustomerSchema,
          serviceOrder: publicServiceOrderSchema.nullable(),
          payments: z.array(publicPaymentSchema),
        })
        .strict()
    ),
  })
  .strict();

type UpstreamChargeRelations = {
  orgId: string;
  customer: z.infer<typeof customerSchema>;
  serviceOrder: z.infer<typeof serviceOrderRecordSchema> | null;
  payments: z.infer<typeof paymentRecordSchema>[];
};

function toPublicCharge<T extends UpstreamChargeRelations>(charge: T) {
  const { orgId: _tenant, customer, serviceOrder, payments, ...rest } = charge;
  return {
    ...rest,
    customer: withoutTenantId(customer),
    serviceOrder: serviceOrder
      ? withoutTenantId(withoutBillingTreatment(serviceOrder))
      : null,
    payments: payments.map(withoutTenantId),
  };
}

/** Lote A: as três gravações devolvem os valores do pedido já atualizados. */
async function settle(ctx: Parameters<typeof nexoFetch>[0], path: string, body: object) {
  return orderSettlementSchema.parse(unwrapNexoApiResponse(await nexoFetch<unknown>(ctx, `/finance/${path}`, { method: "POST", body: JSON.stringify(body) })));
}

export const financeRouter = router({
  /** Lote A — dinheiro do pedido de venda: valores, pagamentos, reembolsos e link. A API restringe a ADMIN e MANAGER. */
  orderSettlement: financeReaderProcedure
    .input(z.object({ orderId: z.string().uuid() }))
    .query(async ({ input, ctx }) =>
      orderSettlementSchema.parse(unwrapNexoApiResponse(await nexoFetch<unknown>(ctx, `/finance/charges/order-settlements/${input.orderId}`, { method: "GET" })))
    ),
  suspendedCharges: financeReaderProcedure.query(async ({ ctx }) =>
    z.array(suspendedChargeSchema).parse(unwrapNexoApiResponse(await nexoFetch<unknown>(ctx, "/finance/charges/suspended", { method: "GET" })))
  ),
  reconcileCharge: financeReaderProcedure
    .input(z.object({ chargeId: z.string().min(1), expectedChargeCents: z.number().int().min(0) }))
    .mutation(({ input: { chargeId, ...body }, ctx }) => settle(ctx, `charges/${encodeURIComponent(chargeId)}/reconcile`, body)),
  registerRefund: financeReaderProcedure
    .input(z.object({
      paymentId: z.string().min(1),
      entryKey: z.string().min(8).max(100),
      amountCents: z.number().int().min(1).max(2_147_483_647),
      refundedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reason: z.string().trim().min(3).max(500),
    }))
    .mutation(({ input: { paymentId, ...body }, ctx }) => settle(ctx, `payments/${encodeURIComponent(paymentId)}/refunds`, body)),
  undoRefund: financeReaderProcedure
    .input(z.object({ refundId: z.string().min(1), reason: z.string().trim().min(3).max(500) }))
    .mutation(({ input: { refundId, ...body }, ctx }) => settle(ctx, `payments/refunds/${encodeURIComponent(refundId)}/reverse`, body)),

  payments: router({
    getById: financeReaderProcedure
      .input(
        z.object({
          id: z.union([z.string(), z.number()]).transform((v) => String(v)),
        })
      )
      .query(async ({ input, ctx }) => {
        const raw = await nexoFetch<unknown>(ctx, `/finance/payments/${input.id}`, {
          method: "GET",
        });

        return unwrapNexoApiResponse(raw);
      }),
  }),

  operationalQueue: financeReaderProcedure
    .input(z.object({ limit: z.number().int().positive().max(50).default(50) }).optional())
    .output(operationalQueueOutputSchema)
    .query(async ({ input, ctx }) => {
      const params = new URLSearchParams();
      params.set("limit", String(input?.limit ?? 50));
      const raw = await nexoFetch<unknown>(ctx, `/finance/operational-queue?${params.toString()}`, { method: "GET" });
      const queue = upstreamOperationalQueueSchema.parse(unwrapNexoApiResponse(raw));
      return { ...queue, items: queue.items.map(toPublicCharge) };
    }),

  charges: router({
    create: financeReaderProcedure
      .input(
        z.object({
          customerId: z.union([z.string(), z.number()]).transform((v) => String(v)),
          amount: z.number().min(0.01, "Valor deve ser maior que 0").optional(),
          amountCents: z.number().int().min(1).optional(),
          dueDate: z.coerce.date(),
          notes: z.string().optional(),
          serviceOrderId: z.string().optional(),
          idempotencyKey: z.string().min(8).optional(),
        })
      )
      .output(createChargeOutputSchema)
      .mutation(async ({ input, ctx }) => {
        const amountCents =
          input.amountCents ??
          (input.amount ? Math.round(input.amount * 100) : undefined);

        if (!amountCents || amountCents < 1) {
          throw new Error("Valor da cobrança é obrigatório e deve ser maior que 0");
        }

        const raw = await nexoFetch<unknown>(ctx, `/finance/charges`, {
          method: "POST",
          body: JSON.stringify({
            customerId: input.customerId,
            amountCents,
            dueDate: input.dueDate.toISOString(),
            notes: input.notes,
            serviceOrderId: input.serviceOrderId,
            idempotencyKey: input.idempotencyKey,
          }),
          headers: input.idempotencyKey
            ? { "Idempotency-Key": input.idempotencyKey }
            : undefined,
        });

        return createChargeOutputSchema.strip().parse(unwrapNexoApiResponse(raw));
      }),

    list: financeReaderProcedure
      .input(
        paginationInput
          .extend({
            status: z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]).optional(),
            q: z.string().optional(),
            serviceOrderId: z.string().optional(),
            customerId: z.string().optional(),
          })
          .optional()
      )
      .output(chargesListOutputSchema)
      .query(async ({ input, ctx }) => {
        const page = input?.page ?? 1;
        const limit = input?.limit ?? 20;

        const params = new URLSearchParams();
        params.set("page", String(page));
        params.set("limit", String(limit));
        if (input?.status) params.set("status", input.status);
        if (input?.q) params.set("q", input.q);
        if (input?.serviceOrderId) params.set("serviceOrderId", input.serviceOrderId);
        if (input?.customerId) params.set("customerId", input.customerId);

        const raw = await nexoFetch<unknown>(
          ctx,
          `/finance/charges?${params.toString()}`,
          { method: "GET" }
        );

        const payload = listPayloadSchema.parse(unwrapNexoApiResponse(raw));

        return {
          data: payload.items,
          pagination: payload.meta,
        };
      }),

    getById: financeReaderProcedure
      .input(
        z.object({
          id: z.union([z.string(), z.number()]).transform((v) => String(v)),
        })
      )
      .output(chargeDetailOutputSchema)
      .query(async ({ input, ctx }) => {
        const raw = await nexoFetch<unknown>(ctx, `/finance/charges/${input.id}`, {
          method: "GET",
        });

        return toPublicCharge(upstreamChargeDetailSchema.parse(unwrapNexoApiResponse(raw)));
      }),

    update: financeReaderProcedure
      .input(
        z.object({
          id: z.union([z.string(), z.number()]).transform((v) => String(v)),
          amount: z.number().min(0.01).optional(),
          amountCents: z.number().int().min(1).max(2_147_483_647).optional(),
          dueDate: z.coerce.date().optional(),
          status: z.enum(["PENDING", "OVERDUE", "CANCELED"]).optional(),
          notes: z.string().optional(),
          expectedUpdatedAt: z.string().datetime().optional(),
        }).refine(input => input.status !== "CANCELED", {
          message: "Use o fluxo de cancelamento com motivo obrigatório.",
          path: ["status"],
        })
      )
      .output(updateChargeOutputSchema)
      .mutation(async ({ input, ctx }) => {
        const { id, amount, amountCents: amountCentsInput, expectedUpdatedAt, ...rest } = input;

        const amountCents =
          amountCentsInput ??
          (amount ? Math.round(amount * 100) : undefined);

        const raw = await nexoFetch<unknown>(ctx, `/finance/charges/${id}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...rest,
            amountCents,
            dueDate: rest.dueDate ? rest.dueDate.toISOString() : undefined,
            expectedUpdatedAt,
          }),
        });

        return updateChargeOutputSchema.strip().parse(unwrapNexoApiResponse(raw));
      }),

    cancel: financeReaderProcedure
      .input(
        z.object({
          chargeId: z.union([z.string(), z.number()]).transform((v) => String(v)),
          cancellationReason: z.string().trim().min(3, "Motivo do cancelamento é obrigatório").max(1000),
          expectedUpdatedAt: z.string().datetime().optional(),
        })
      )
      .output(cancelChargeOutputSchema)
      .mutation(async ({ input, ctx }) => {
        const raw = await nexoFetch<unknown>(ctx, `/finance/charges/${input.chargeId}/cancel`, {
          method: "POST",
          body: JSON.stringify({
            cancellationReason: input.cancellationReason,
            expectedUpdatedAt: input.expectedUpdatedAt,
          }),
        });

        return cancelChargeOutputSchema.strip().parse(unwrapNexoApiResponse(raw));
      }),

    /**
     * ADR 0005 fase 1 — recebidos por origem (cobranças × PDV), composição somente leitura feita pela API.
     * A API restringe a ADMIN/MANAGER; o BFF só valida e repassa.
     */
    receivedByOrigin: financeReaderProcedure.query(async ({ ctx }) => {
      const [overview, months] = await Promise.all([
        nexoFetch<unknown>(ctx, `/finance/overview`, { method: "GET" }),
        nexoFetch<unknown>(ctx, `/finance/charges/revenue-by-month`, { method: "GET" }),
      ]);
      const total = unwrapNexoApiResponse(overview) as { currentMonth?: string };
      // §29: the organization's current month (from the API); UTC only as a fallback for older API responses.
      const month = typeof total?.currentMonth === "string" ? total.currentMonth : new Date().toISOString().slice(0, 7);
      const list = unwrapNexoApiResponse(months) as Array<{ month: string }>;
      return receivedByOriginSchema.parse({
        total,
        currentMonth: Array.isArray(list) ? list.find((m) => m.month === month) ?? null : null,
      });
    }),

    stats: financeReaderProcedure
      .input(z.object({}).optional())
      .query(async ({ ctx }) => {
        const raw = await nexoFetch<unknown>(ctx, `/finance/charges/stats`, {
          method: "GET",
        });

        return unwrapNexoApiResponse(raw);
      }),

    pay: financeReaderProcedure
      .input(
        z.object({
          chargeId: z.union([z.string(), z.number()]).transform((v) => String(v)),
          method: z.enum(["PIX", "CASH", "CARD", "TRANSFER", "OTHER"]).default("PIX"),
          amountCents: z.number().int().min(1),
          paidAt: z.string().datetime().refine(
            value => new Date(value).getTime() <= Date.now() + 24 * 60 * 60 * 1000,
            "Data de pagamento não pode estar no futuro",
          ).optional(),
          notes: z.string().max(2000).optional(),
          idempotencyKey: z.string().min(8).optional(),
        })
      )
      .output(payChargeOutputSchema)
      .mutation(async ({ input, ctx }) => {
        const raw = await nexoFetch<unknown>(
          ctx,
          `/finance/charges/${input.chargeId}/pay`,
          {
            method: "POST",
            body: JSON.stringify({
              method: input.method,
              amountCents: input.amountCents,
              paidAt: input.paidAt,
              notes: input.notes,
              idempotencyKey: input.idempotencyKey,
            }),
            headers: input.idempotencyKey
              ? { "Idempotency-Key": input.idempotencyKey }
              : undefined,
          }
        );

        return payChargeOutputSchema.strip().parse(unwrapNexoApiResponse(raw));
      }),
  }),
});
