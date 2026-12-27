import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import {
  authedGet,
  authedPatch,
  authedPost,
  type NexoContext,
} from "../_core/nexoTransport";

const retentionReportSchema = z
  .object({
    evaluatedAt: z.string().datetime(),
    readOnly: z.literal(true),
    status: z.literal("PROPOSTA"),
    notice: z.string(),
    totals: z.object({ records: z.number().int().nonnegative(), eligible: z.number().int().nonnegative() }).strict(),
    categories: z.array(
      z
        .object({
          key: z.string(),
          label: z.string(),
          group: z.string(),
          total: z.number().int().nonnegative(),
          eligible: z.number().int().nonnegative().nullable(),
          rule: z.string(),
          action: z.enum(["MANTER", "APAGAR", "ANONIMIZAR", "AGREGAR"]),
          note: z.string().optional(),
        })
        .strict()
    ),
    planWindows: z.array(
      z.object({ plan: z.string(), days: z.number().int().positive(), outside: z.number().int().nonnegative() }).strict()
    ),
  })
  .strict();

export type RetentionReport = z.infer<typeof retentionReportSchema>;

export const settingsRouter = router({
  displayPreferences: protectedProcedure
    .output(
      z
        .object({
          timezone: z
            .string()
            .min(1)
            .refine(value => {
              try {
                new Intl.DateTimeFormat("pt-BR", { timeZone: value });
                return true;
              } catch {
                return false;
              }
            }),
          currency: z.enum(["BRL", "USD", "EUR"]),
        })
        .strict()
    )
    .query(({ ctx }) =>
      authedGet(
        ctx as NexoContext,
        "/organization-settings/display-preferences"
      )
    ),

  get: protectedProcedure.query(async ({ ctx }) => {
    return authedGet(ctx as NexoContext, "/organization-settings");
  }),

  /** F2 · Lote 12.1: relatório de retenção somente leitura (ADMIN na API). */
  retentionReport: protectedProcedure.query(async ({ ctx }) =>
    retentionReportSchema.parse(await authedGet(ctx as NexoContext, "/organization-settings/retention-report"))
  ),

  administrativeSummary: protectedProcedure.query(async ({ ctx }) => {
    return authedGet(
      ctx as NexoContext,
      "/organization-settings/administrative-summary"
    );
  }),

  update: protectedProcedure
    .input(
      z.object({
        name: z.string().optional(),
        timezone: z.string().optional(),
        currency: z.enum(["BRL", "USD", "EUR"]).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return authedPatch(ctx as NexoContext, "/organization-settings", input);
    }),
});
