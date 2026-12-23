import { z } from "zod";
import { financialAuthorityInfoSchema } from "../../shared/ledger";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import {
  serviceOrderBillingTreatmentSchema,
  withoutBillingTreatment,
} from "../../shared/service-order-billing-treatment";
import {
  authedGet,
  authedGetPage,
  authedPatch,
  authedPost,
  type NexoContext,
} from "../_core/nexoTransport";

const customersListInput = z
  .object({
    page: z.number().int().min(1).max(10_000).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    search: z.string().max(200).optional(),
  })
  .strict()
  .optional();

const customerCreateInput = z.object({
  name: z.string().min(1),
  phone: z.string().min(1),
  email: z.string().email().optional(),
  notes: z.string().optional(),
  cpfCnpj: z.string().optional(),
  address: z.string().optional(),
  /** F2 · Lote 10: confirma o uso de um telefone que já está em outro cadastro. */
  allowSharedPhone: z.boolean().optional(),
});

const customerUpdateInput = customerCreateInput.partial().extend({
  email: z.string().email().nullable().optional(),
  notes: z.string().nullable().optional(),
  cpfCnpj: z.string().max(32).nullable().optional(),
  address: z.string().max(240).nullable().optional(),
  id: z.string().min(1),
  active: z.boolean().optional(),
  expectedUpdatedAt: z.string().datetime().optional(),
});

export const customerOutputSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    phone: z.string(),
    email: z.string().nullable(),
    cpfCnpj: z.string().nullable(),
    address: z.string().nullable(),
    notes: z.string().nullable(),
    active: z.boolean(),
    // F2 · Lote 10: cadastro unificado em outro cliente (inativo, aponta para o principal).
    mergedIntoId: z.string().uuid().nullable().optional(),
    mergedAt: z.string().datetime().nullable().optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const customersListOutputSchema = z.array(customerOutputSchema);

function parseCustomerPayload(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return customerOutputSchema.parse(payload);
  }
  const publicCustomer = { ...(payload as Record<string, unknown>) };
  delete publicCustomer[["org", "Id"].join("")];
  return customerOutputSchema.parse(publicCustomer);
}

const mergeCountsSchema = z
  .object({
    serviceQuotes: z.number().int().nonnegative(),
    serviceOrders: z.number().int().nonnegative(),
    charges: z.number().int().nonnegative(),
    appointments: z.number().int().nonnegative(),
    salesOrders: z.number().int().nonnegative(),
    invoices: z.number().int().nonnegative(),
    fiscalDrafts: z.number().int().nonnegative(),
    whatsAppConversations: z.number().int().nonnegative(),
    whatsAppMessages: z.number().int().nonnegative(),
    timelineEvents: z.number().int().nonnegative(),
  })
  .strict();

const mergeCustomerSummarySchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    active: z.boolean(),
    phoneEnding: z.string().nullable(),
    hasEmail: z.boolean(),
    hasDocument: z.boolean(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const customerMergePreviewSchema = z
  .object({
    target: mergeCustomerSummarySchema,
    source: mergeCustomerSummarySchema,
    alreadyMerged: z.boolean(),
    moves: mergeCountsSchema,
    fill: z.array(z.enum(["email", "cpfCnpj", "address"])),
    discards: z.array(z.enum(["email", "address"])),
    keepsSourcePhone: z.boolean(),
    blockers: z.array(z.object({ code: z.string(), message: z.string() }).strict()),
  })
  .strict();

const customerMergeResultSchema = z
  .object({
    merged: z.literal(true),
    replay: z.boolean(),
    targetCustomerId: z.string().uuid(),
    sourceCustomerId: z.string().uuid(),
    moved: mergeCountsSchema.nullable(),
    filled: z.array(z.string()),
    target: customerOutputSchema.nullable(),
  })
  .strict();

export const customerDuplicatesOutputSchema = z
  .object({
    scanned: z.number().int().nonnegative(),
    truncated: z.boolean(),
    groups: z.array(
      z
        .object({
          reason: z.enum(["DOCUMENT", "NAME"]),
          customers: z.array(
            z
              .object({
                id: z.string().uuid(),
                name: z.string(),
                active: z.boolean(),
                createdAt: z.string().datetime(),
                phoneEnding: z.string().nullable(),
                hasEmail: z.boolean(),
              })
              .strict()
          ),
        })
        .strict()
    ),
  })
  .strict();

function parseCustomersListPayload(payload: unknown) {
  return z.array(z.unknown()).parse(payload).map(parseCustomerPayload);
}

const optionalId = z.string().uuid().nullable();
const optionalTimestamp = z.string().datetime().nullable();

const workspaceAppointmentSchema = z
  .object({
    id: z.string().uuid(),
    customerId: z.string().uuid(),
    assignedToPersonId: optionalId,
    idempotencyKey: z.string().nullable(),
    seriesId: z.string().uuid().nullable().optional(),
    seriesPosition: z.number().int().min(0).max(11).nullable().optional(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    status: z.enum(["SCHEDULED", "CONFIRMED", "CANCELED", "DONE", "NO_SHOW"]),
    notes: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const workspaceServiceOrderSchema = z
  .object({
    id: z.string().uuid(),
    customerId: z.string().uuid(),
    idempotencyKey: z.string().nullable(),
    appointmentId: optionalId,
    assignedToPersonId: optionalId,
    title: z.string(),
    description: z.string().nullable(),
    status: z.enum(["OPEN", "ASSIGNED", "IN_PROGRESS", "DONE", "CANCELED"]),
    priority: z.number().int(),
    scheduledFor: optionalTimestamp,
    startedAt: optionalTimestamp,
    finishedAt: optionalTimestamp,
    amountCents: z.number().int().nullable(),
    dueDate: optionalTimestamp,
    cancellationReason: z.string().nullable(),
    outcomeSummary: z.string().nullable(),
    billingTreatment: serviceOrderBillingTreatmentSchema.optional(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict()
  .transform(withoutBillingTreatment);

const workspaceChargeSchema = z
  .object({
    id: z.string().uuid(),
    customerId: z.string().uuid(),
    idempotencyKey: z.string().nullable(),
    serviceOrderId: optionalId,
    salesOrderId: optionalId.optional(),
    amountCents: z.number().int(),
    currency: z.string(),
    status: z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]),
    dueDate: z.string().datetime(),
    paidAt: optionalTimestamp,
    canceledAt: optionalTimestamp,
    cancellationReason: z.string().nullable(),
    canceledByUserId: optionalId,
    notes: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

const workspaceTimelineSchema = z
  .object({
    id: z.string().uuid(),
    action: z.string(),
    personId: optionalId,
    description: z.string().nullable(),
    customerId: optionalId,
    serviceOrderId: optionalId,
    appointmentId: optionalId,
    chargeId: optionalId,
    metadata: z.unknown().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

// F2 · Lote 10: vendas do cliente e pendências calculadas pela API (valores vencidos nulos fora do Financeiro).
const workspaceSalesOrderSchema = z.object({
  id: z.string().uuid(),
  // F2 · Lote 13: canal da venda (PDV é recebido no caixa, sem cobrança). Opcional: API anterior não envia.
  channel: z.string().optional(),
  status: z.enum(["OPEN", "FULFILLED", "CANCELED"]),
  currency: z.string(),
  totalCents: z.number().int().nullable(),
  createdAt: z.string(),
  chargeStatus: z.enum(["PENDING", "PAID", "OVERDUE", "CANCELED"]).nullable(),
}).strict();
const workspacePendingSchema = z.object({
  overdueCharges: z.number().int().nonnegative(),
  overdueAmountCents: z.number().int().nullable(),
  openServiceOrders: z.number().int().nonnegative(),
  serviceOrdersWithoutResponsible: z.number().int().nonnegative(),
  nextAppointmentAt: z.string().nullable(),
  salesAwaitingFulfillment: z.number().int().nonnegative(),
  salesWithoutCharge: z.number().int().nonnegative(),
}).strict();

const customerWorkspaceOutputSchema = z
  .object({
    customer: customerOutputSchema,
    appointments: z.array(workspaceAppointmentSchema),
    serviceOrders: z.array(workspaceServiceOrderSchema),
    charges: z.array(workspaceChargeSchema),
    timeline: z.array(workspaceTimelineSchema),
    salesOrders: z.array(workspaceSalesOrderSchema).optional(),
    pending: workspacePendingSchema.optional(),
    // §30: net spending read from the financial authority, in the organization currency (refunds may exceed a period's receipts).
    // §37 (G7): null, with no charges and no spending, for readers outside ADMIN/MANAGER (financialDataRestricted).
    totalSpentCents: z.number().int().nullable(),
    spending: financialAuthorityInfoSchema.optional(),
    financialDataRestricted: z.literal(true).optional(),
  })
  .strict();

function withoutTenantIdentity(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutTenantIdentity);
  if (!value || typeof value !== "object") return value;
  const copy = { ...(value as Record<string, unknown>) };
  delete copy[["org", "Id"].join("")];
  return Object.fromEntries(
    Object.entries(copy).map(([key, child]) => [
      key,
      withoutTenantIdentity(child),
    ])
  );
}

const customerOperationalBreakdownSchema = z
  .object({
    code: z.string(),
    label: z.string(),
    description: z.string(),
    points: z.number(),
    // §37: amount factors (overdue amount in cents) arrive as null outside ADMIN/MANAGER.
    value: z.number().nullable(),
    threshold: z.number().nullable().optional(),
  })
  .strict();

const customerOperationalSummaryItemSchema = z
  .object({
    customerId: z.string(),
    customerName: z.string(),
    active: z.boolean(),
    operationalStatus: z.enum(["NORMAL", "ATENÇÃO", "RISCO", "CRÍTICO"]),
    priority: z.enum(["P0", "P1", "P2", "P3"]),
    riskScore: z.number(),
    riskState: z.enum(["NORMAL", "WARNING", "RESTRICTED", "SUSPENDED"]),
    riskSignal: z.string(),
    interventionReason: z.string().nullable(),
    recommendedActionLabel: z.string().nullable(),
    recommendedActionTarget: z
      .enum(["FINANCES", "SERVICE_ORDERS", "APPOINTMENTS", "WHATSAPP"])
      .nullable(),
    contributors: z.array(z.string()),
    breakdown: z.array(customerOperationalBreakdownSchema),
    factors: z.record(z.string(), z.unknown()),
    explanation: z.array(z.string()),
    evaluatedAt: z.string().datetime(),
  })
  .strict();

const customersOperationalSummarySchema = z
  .object({
    evaluatedAt: z.string().datetime(),
    portfolio: z
      .object({
        operationalStatus: z.enum(["NORMAL", "ATENÇÃO", "RISCO", "CRÍTICO"]),
        totalCustomers: z.number(),
        normalCustomers: z.number(),
        attentionCustomers: z.number(),
        riskCustomers: z.number(),
        criticalCustomers: z.number(),
      })
      .strict(),
    customers: z.array(customerOperationalSummaryItemSchema),
    financialDataRestricted: z.literal(true).optional(),
  })
  .strict();

export const customersRouter = router({
  page: protectedProcedure
    .input(z.object({ focusId: z.string().uuid().optional(), page: z.number().int().min(1).max(10000), limit: z.number().int().min(1).max(500), search: z.string().max(200).optional(), active: z.enum(['active', 'inactive']).optional(), priority: z.enum(['P0', 'P1', 'P2', 'P3']).optional(), riskState: z.enum(['NORMAL', 'WARNING', 'RESTRICTED', 'SUSPENDED']).optional() }))
    .query(async ({ctx, input}) => {
      const page = await authedGetPage(ctx as NexoContext, '/customers', input);
      return { ...page, items: parseCustomersListPayload(page.items) };
    }),
  list: protectedProcedure
    .input(customersListInput)
    .output(customersListOutputSchema)
    .query(async ({ ctx, input }) => {
      const payload = await authedGet(ctx as NexoContext, "/customers", input);
      return customersListOutputSchema.parse(
        parseCustomersListPayload(payload)
      );
    }),

  operationalSummaryPage: protectedProcedure
    .input(z.object({customerIds:z.array(z.string().uuid()).max(100)}))
    .output(customersOperationalSummarySchema)
    .query(async ({ctx,input}) => customersOperationalSummarySchema.parse(await authedGet(ctx as NexoContext, '/customers/operational-summary/page', input))),

  operationalSummary: protectedProcedure
    .output(customersOperationalSummarySchema)
    .query(async ({ ctx }) => {
      const raw = await authedGet(
        ctx as NexoContext,
        "/customers/operational-summary"
      );

      return customersOperationalSummarySchema.parse(raw);
    }),

  getById: protectedProcedure
    .input(z.object({ id: z.string() }))
    .output(customerOutputSchema)
    .query(async ({ ctx, input }) => {
      const payload = await authedGet(
        ctx as NexoContext,
        `/customers/${input.id}`
      );
      return parseCustomerPayload(payload);
    }),

  workspace: protectedProcedure
    .input(z.object({ id: z.string() }))
    .output(customerWorkspaceOutputSchema)
    .query(async ({ ctx, input }) => {
      const payload = await authedGet(
        ctx as NexoContext,
        `/customers/${input.id}/workspace?include=relationship`
      );
      return customerWorkspaceOutputSchema.parse(
        withoutTenantIdentity(payload)
      );
    }),

  /** F2 · Lote 10: possíveis duplicados (ADMIN e MANAGER na API); sem documento nem telefone completo. */
  duplicates: protectedProcedure
    .output(customerDuplicatesOutputSchema)
    .query(async ({ ctx }) => customerDuplicatesOutputSchema.parse(await authedGet(ctx as NexoContext, "/customers/duplicates"))),

  /** F2 · Lote 10: unificação de duplicados — exclusiva do administrador (prévia e confirmação). */
  mergePreview: adminProcedure
    .input(z.object({ targetId: z.string().uuid(), sourceId: z.string().uuid() }).strict())
    .output(customerMergePreviewSchema)
    .query(async ({ ctx, input }) => customerMergePreviewSchema.parse(await authedGet(ctx as NexoContext, `/customers/${input.targetId}/merge-preview`, { sourceId: input.sourceId }))),

  merge: adminProcedure
    .input(z.object({ targetId: z.string().uuid(), sourceId: z.string().uuid(), expectedTargetUpdatedAt: z.string().datetime(), expectedSourceUpdatedAt: z.string().datetime(), confirm: z.literal(true) }).strict())
    .output(customerMergeResultSchema)
    .mutation(async ({ ctx, input }) => {
      const { targetId, ...body } = input;
      const payload = await authedPost(ctx as NexoContext, `/customers/${targetId}/merge`, body) as Record<string, unknown>;
      return customerMergeResultSchema.parse({ ...payload, target: payload?.target ? parseCustomerPayload(payload.target) : null });
    }),

  create: protectedProcedure
    .input(customerCreateInput)
    .output(customerOutputSchema)
    .mutation(async ({ ctx, input }) => {
      const payload = await authedPost(ctx as NexoContext, "/customers", input);
      return parseCustomerPayload(payload);
    }),

  update: protectedProcedure
    .input(customerUpdateInput)
    .output(customerOutputSchema)
    .mutation(async ({ ctx, input }) => {
      const id = input?.id;
      if (!id || typeof id !== "string") {
        throw new Error("ID do cliente é obrigatório.");
      }

      const { id: _id, ...payload } = input ?? {};
      const response = await authedPatch(
        ctx as NexoContext,
        `/customers/${id}`,
        payload
      );
      return parseCustomerPayload(response);
    }),
});
