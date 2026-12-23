import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { router, protectedProcedure } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { financialAuthorityInfoSchema } from "../../shared/ledger";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import {
  countUnreadOperationalNotifications,
  listOperationalNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from "../_core/operationalNotifications";

const operationalStateSchema = z.object({
  dashboardState: z.enum(["EMPTY", "HEALTHY", "ATTENTION", "CRITICAL"]),
  operationalState: z.enum([
    "NORMAL",
    "WARNING",
    "RESTRICTED",
    "SUSPENDED",
    "UNKNOWN",
  ]),
  source: z.enum([
    "GOVERNANCE_RUN",
    "RISK_ENGINE",
    "PERSISTED_OPERATIONAL_STATE",
    "NO_DATA",
    "UNAVAILABLE",
  ]),
  evidenceAt: z.union([z.string(), z.date()]).nullable(),
  availability: z.enum(["AVAILABLE", "NO_DATA", "UNAVAILABLE"]),
  reason: z.string().nullable(),
  evaluatedRecords: z.number().int().nonnegative(),
});

const operationalSignalSchema = z
  .object({
    id: z.string(),
    severity: z.enum(["CRITICAL", "WARNING", "INFO"]),
    area: z.string(),
    title: z.string(),
    summary: z.string().optional(),
    reason: z.string().optional(),
    impact: z.string().optional(),
    suggestedAction: z.string().optional(),
    source: z.string().optional(),
    detectedAt: z.string().optional(),
    serviceOrderId: z.string().nullable().optional(),
    chargeId: z.string().nullable().optional(),
    messageId: z.string().nullable().optional(),
  })
  .passthrough();

const nextBestActionSchema = z.object({
  signalId: z.string(),
  actionType: z.string(),
  title: z.string(),
  reason: z.string(),
  impact: z.string(),
  suggestedAction: z.string(),
  area: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  serviceOrderId: z.string().nullable(),
  chargeId: z.string().nullable(),
  messageId: z.string().nullable(),
  routeHint: z.string().startsWith("/"),
  source: z.string(),
  detectedAt: z.string(),
  metadata: z.record(z.string(), z.unknown()),
});

const nonnegativeInteger = z.number().int().nonnegative();

const periodWindowSchema = z.object({ from: z.string(), to: z.string() });
const periodComparisonSchema = z.object({
  current: nonnegativeInteger,
  previous: nonnegativeInteger,
  changePct: z.number().finite().nullable(),
  currentPeriod: periodWindowSchema,
  previousPeriod: periodWindowSchema,
});
export const dashboardKpiComparisonSchema = z.object({
  timezone: z.string(),
  generatedAt: z.string(),
  basis: z.string(),
  newCustomers: periodComparisonSchema,
  serviceOrders: z.object({
    active: nonnegativeInteger,
    overdueActive: nonnegativeInteger,
    activeStatuses: z.array(z.string()),
    opened: periodComparisonSchema,
    completed: periodComparisonSchema,
  }),
});
export const dashboardPerformanceSchema = z.object({
  metric: z.literal("payments_registered"),
  timezone: z.string(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  generatedAt: z.string(),
  current: periodWindowSchema.extend({ totalCents: nonnegativeInteger, payments: nonnegativeInteger }),
  previous: periodWindowSchema.extend({ totalCents: nonnegativeInteger, payments: nonnegativeInteger }),
  changePct: z.number().finite().nullable(),
  daily: z.array(z.object({ date: z.string(), receivedCents: nonnegativeInteger, payments: nonnegativeInteger })).max(90),
});
const nullableDate = z.string().nullable();
const executivePipelineSchema = z
  .object({
    generatedAt: z.string().datetime(),
    stages: z
      .array(
        z
          .object({
            key: z.enum([
              "customers",
              "appointments",
              "service-orders",
              "charges",
              "payments",
            ]),
            label: z.string(),
            state: z.enum([
              "done",
              "active",
              "warning",
              "blocked",
              "idle",
              "unavailable",
            ]),
            volume: nonnegativeInteger,
            reason: z.string().min(1),
            evidence: z
              .object({
                source: z.enum([
                  "CUSTOMER",
                  "APPOINTMENT",
                  "SERVICE_ORDER",
                  "CHARGE",
                  "PAYMENT",
                ]),
                description: z.string().min(1),
              })
              .strict(),
            referenceTimestamp: z.string().datetime().nullable(),
            navigationTarget: z.string().startsWith("/"),
          })
          .strict()
      )
      .length(5),
  })
  .strict()
  .superRefine((contract, ctx) => {
    const expected = [
      "customers",
      "appointments",
      "service-orders",
      "charges",
      "payments",
    ];
    contract.stages.forEach((stage, index) => {
      if (stage.key !== expected[index])
        ctx.addIssue({
          code: "custom",
          path: ["stages", index, "key"],
          message: "Ordem canônica do pipeline inválida",
        });
    });
  });
const customerSummarySchema = z
  .object({
    id: z.string(),
    name: z.string(),
  })
  .strict();

const dashboardMetricsSchema = z
  .object({
    totalCustomers: nonnegativeInteger,
    createdCustomers: nonnegativeInteger,
    totalServiceOrders: nonnegativeInteger,
    openServiceOrders: nonnegativeInteger,
    overdueServiceOrders: nonnegativeInteger,
    // §34: amounts are null for roles without finance access (STAFF/VIEWER), with financialDataRestricted: true.
    weeklyRevenueInCents: nonnegativeInteger.nullable(),
    refundedWeeklyAmountInCents: z.number().int().nullable().optional(),
    netWeeklyRevenueInCents: z.number().int().nullable().optional(),
    // §29: POS receipts included in revenue, with their own share (net of confirmed refunds).
    posNetWeeklyRevenueInCents: z.number().int().nullable().optional(),
    paymentsReceivedCount: nonnegativeInteger.nullable(),
    comparison: z
      .object({
        revenueReceivedPct: z.number().nullable(),
        completedServiceOrdersPct: z.number().nullable(),
        overdueChargesPct: z.number().nullable(),
        failedMessagesPct: z.number().nullable(),
      })
      .strict(),
    pendingPaymentsInCents: nonnegativeInteger.nullable(),
    inProgressOrders: nonnegativeInteger,
    completedOrders: nonnegativeInteger,
    completedServices: nonnegativeInteger,
    chargesGenerated: nonnegativeInteger.nullable(),
    delayedOrders: nonnegativeInteger,
    riskTickets: nonnegativeInteger,
    totalRevenueInCents: nonnegativeInteger.nullable(),
    paidRevenueInCents: nonnegativeInteger.nullable(),
    posNetRevenueInCents: z.number().int().nullable().optional(),
    pendingRevenueInCents: nonnegativeInteger.nullable(),
    governance: z
      .object({
        score: z.number().nullable(),
        level: z.enum(["A", "B", "C", "D", "E"]).nullable(),
        lastUpdated: nullableDate,
        source: z.enum(["GOVERNANCE_RUN", "RISK_ENGINE", "NO_DATA"]),
        availability: z.enum(["AVAILABLE", "NO_DATA"]),
        reason: z.string().nullable(),
        factors: z.array(
          z
            .object({
              name: z.string(),
              value: z.number().nullable(),
              reference: z.string(),
            })
            .strict()
        ),
      })
      .strict(),
    whatsappSignals: z
      .object({
        failedMessages: nonnegativeInteger,
        customersNoResponse: nonnegativeInteger,
        ignoredCharges: nonnegativeInteger.nullable(),
      })
      .strict(),
    // §30: which authority produced the receipts KPIs, whether the parallel read matched, and other currencies (R2/R5).
    financialAuthority: financialAuthorityInfoSchema.optional(),
    financialDataRestricted: z.literal(true).optional(),
  })
  .strict();

const dashboardAlertsSchema = z
  .object({
    operationalQueue: z.array(
      z
        .object({
          id: z.string(),
          type: z.enum([
            "OVERDUE_SERVICE_ORDER",
            "OVERDUE_CHARGE",
            "FAILED_MESSAGE",
            "CUSTOMER_AWAITING_RESPONSE",
            "UNCONFIRMED_APPOINTMENT",
          ]),
          title: z.string(),
          context: z.string(),
          serviceOrderId: z.string().optional(),
          chargeId: z.string().optional(),
          amountCents: nonnegativeInteger.optional(),
          messageId: z.string().optional(),
          customerId: z.string().optional(),
          conversationId: z.string().optional(),
          lastMessageAt: nullableDate.optional(),
          appointmentId: z.string().optional(),
          startsAt: z.string().optional(),
        })
        .strict()
    ),
    // Totais reais por tipo (a fila é amostra). Opcional: API anterior não envia; sem Financeiro, OVERDUE_CHARGE não vem.
    operationalQueueTotals: z
      .object({
        OVERDUE_SERVICE_ORDER: nonnegativeInteger,
        OVERDUE_CHARGE: nonnegativeInteger.optional(),
        FAILED_MESSAGE: nonnegativeInteger,
        CUSTOMER_AWAITING_RESPONSE: nonnegativeInteger,
        UNCONFIRMED_APPOINTMENT: nonnegativeInteger,
      })
      .strict()
      .optional(),
    overdueOrders: z
      .object({
        count: nonnegativeInteger,
        items: z.array(
          z
            .object({
              id: z.string(),
              title: z.string(),
              dueDate: nullableDate,
              status: z.string(),
              customer: customerSummarySchema,
            })
            .strict()
        ),
      })
      .strict(),
    overdueCharges: z
      .object({
        count: nonnegativeInteger,
        totalAmountCents: nonnegativeInteger,
        items: z.array(
          z
            .object({
              id: z.string(),
              amountCents: nonnegativeInteger,
              dueDate: nullableDate,
              status: z.string(),
              customer: customerSummarySchema,
              serviceOrderId: z.string().nullable(),
            })
            .strict()
        ),
      })
      .strict()
      .nullable(),
    todayServices: z
      .object({
        count: nonnegativeInteger,
        items: z.array(
          z
            .object({
              id: z.string(),
              startsAt: z.string(),
              endsAt: z.string(),
              status: z.string(),
              notes: z.string().nullable(),
              customer: customerSummarySchema,
              label: z.string(),
            })
            .strict()
        ),
      })
      .strict(),
    customersWithPending: z
      .object({
        count: nonnegativeInteger,
        items: z.array(
          z
            .object({
              id: z.string(),
              name: z.string(),
              phone: z.string(),
              pendingCharges: nonnegativeInteger,
              totalPendingCents: nonnegativeInteger,
            })
            .strict()
        ),
      })
      .strict()
      .nullable(),
    doneOrdersWithoutCharge: z
      .object({
        count: nonnegativeInteger,
        totalAmountCents: nonnegativeInteger,
        items: z.array(
          z
            .object({
              id: z.string(),
              title: z.string(),
              amountCents: nonnegativeInteger,
              scheduledFor: nullableDate,
              finishedAt: nullableDate,
              createdAt: z.string(),
              daysWithoutCharge: nonnegativeInteger,
              customer: customerSummarySchema,
            })
            .strict()
        ),
      })
      .strict()
      .nullable(),
    // §34: null for roles without finance access.
    financialDataRestricted: z.literal(true).optional(),
  })
  .strict();

export const dashboardRouter = router({
  status: protectedProcedure.query(async () => ({
    ok: true,
    message: "Dashboard router ativo",
  })),

  notifications: protectedProcedure
    .input(
      z
        .object({
          limit: z.number().int().positive().max(100).default(20),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      if (!ctx.user?.organizationId) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Sessão sem organização",
        });
      }
      const result = await listOperationalNotifications(ctx, {
        limit: input?.limit ?? 20,
      });
      return result.items;
    }),

  notificationCenter: router({
    list: protectedProcedure
      .input(
        z
          .object({
            page: z.number().int().min(1).default(1),
            limit: z.number().int().min(1).max(50).default(10),
            category: z
              .enum(["all", "appointments", "finance", "risk"])
              .default("all"),
          })
          .optional()
      )
      .query(async ({ ctx, input }) => {
        if (!ctx.user?.organizationId) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Sessão sem organização",
          });
        }
        return listOperationalNotifications(ctx, {
          page: input?.page ?? 1,
          limit: input?.limit ?? 10,
          category: input?.category ?? "all",
        });
      }),

    unreadCount: protectedProcedure.query(async ({ ctx }) => {
      if (!ctx.user?.organizationId) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Sessão sem organização",
        });
      }
      return countUnreadOperationalNotifications(ctx);
    }),

    markAsRead: protectedProcedure
      .input(
        z.object({
          id: z.string().min(1),
        })
      )
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user?.organizationId) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Sessão sem organização",
          });
        }
        return markNotificationAsRead(ctx, input.id);
      }),

    markAllAsRead: protectedProcedure.mutation(async ({ ctx }) => {
      if (!ctx.user?.organizationId) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Sessão sem organização",
        });
      }
      return markAllNotificationsAsRead(ctx);
    }),
  }),

  kpis: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<unknown>(ctx, `/dashboard/metrics`, {
      method: "GET",
    });
    return dashboardMetricsSchema.parse(unwrapNexoApiResponse(raw));
  }),

  alerts: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<unknown>(ctx, `/dashboard/alerts?totals=1`, {
      method: "GET",
    });
    return dashboardAlertsSchema.parse(unwrapNexoApiResponse(raw));
  }),

  history: protectedProcedure
    .input(z.object({ days: z.enum(["30", "60", "90"]) }))
    .query(async ({ ctx, input }) => {
      const raw = await nexoFetch<unknown>(ctx, `/dashboard/history?days=${input.days}`, {
        method: "GET",
      });
      return z.array(z.object({
        week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        receivedCents: z.number().int().nonnegative().nullable(),
        appointments: nonnegativeInteger,
        completedOrders: nonnegativeInteger,
      })).parse(unwrapNexoApiResponse(raw));
    }),

  /**
   * Monthly new customers (last 12 months) from GET /dashboard/growth.
   * Read-only, organization-scoped by the API, restricted to ADMIN there (@Roles).
   * Used by the Dashboard Original "Novos clientes" indicator and its sparkline.
   */
  customerGrowth: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<unknown>(ctx, `/dashboard/growth`, {
      method: "GET",
    });
    return z.array(z.object({
      month: z.string(),
      newCustomers: nonnegativeInteger,
      totalCustomers: nonnegativeInteger,
    })).max(24).parse(unwrapNexoApiResponse(raw));
  }),

  /**
   * V5 — equivalent-period comparisons (organization timezone) for the dashboard indicators:
   * new customers and service orders month-to-date vs. the previous month until the same time,
   * and the active/overdue service-order snapshot over the same population. GET /dashboard/kpi-comparison.
   */
  kpiComparison: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<unknown>(ctx, `/dashboard/kpi-comparison`, { method: "GET" });
    return dashboardKpiComparisonSchema.parse(unwrapNexoApiResponse(raw));
  }),

  /** V5 — payments registered per civil day vs. the previous equivalent window. GET /dashboard/performance (finance roles). */
  performance: protectedProcedure
    .input(z.object({ days: z.enum(["7", "30", "90"]) }))
    .query(async ({ ctx, input }) => {
      const raw = await nexoFetch<unknown>(ctx, `/dashboard/performance?days=${input.days}`, { method: "GET" });
      return dashboardPerformanceSchema.parse(unwrapNexoApiResponse(raw));
    }),

  executivePipeline: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<unknown>(ctx, `/dashboard/executive-pipeline`, {
      method: "GET",
    });
    return executivePipelineSchema.parse(unwrapNexoApiResponse(raw));
  }),

  operationalState: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<any>(ctx, "/governance/operational-state", {
      method: "GET",
    });
    return operationalStateSchema.parse(unwrapNexoApiResponse(raw));
  }),

  operationalSignals: protectedProcedure
    .input(
      z.object({ limit: z.number().int().min(1).max(50).default(8) }).optional()
    )
    .query(async ({ ctx, input }) => {
      const limit = input?.limit ?? 8;
      const raw = await nexoFetch<any>(
        ctx,
        `/internal/operational-signals?limit=${limit}`,
        { method: "GET" }
      );
      return z
        .object({
          generatedAt: z.string(),
          totalSignals: z.number().int().nonnegative(),
          signals: z.array(operationalSignalSchema),
        })
        .passthrough()
        .parse(unwrapNexoApiResponse(raw));
    }),

  nextBestAction: protectedProcedure.query(async ({ ctx }) => {
    const raw = await nexoFetch<any>(
      ctx,
      "/internal/operational-signals/next-best-action",
      { method: "GET" }
    );
    const payload = unwrapNexoApiResponse(raw);
    return payload === null ? null : nextBestActionSchema.parse(payload);
  }),
});
