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

const count = z.number().int().nonnegative();
const when = z.string().datetime();
const storageAlerts = z.array(z.object({ severity: z.enum(["warning", "info"]), title: z.string(), description: z.string() }).strict());

/** TL-09: Central de Armazenamento da própria empresa. */
const storageSchema = z
  .object({
    evaluatedAt: when,
    readOnly: z.literal(true),
    platform: z.boolean(),
    totals: z.object({ rows: count, bytes: count }).strict(),
    tables: z.array(z.object({ key: z.string(), label: z.string(), rows: count, bytes: count.nullable() }).strict()),
    growth: z.array(z.object({ from: when, events: count }).strict()),
    alerts: storageAlerts,
    archives: z.array(
      z.object({ category: z.string(), fromAt: when, toAt: when, records: count, bytes: count, verifiedAt: when.nullable(), prunedAt: when.nullable() }).strict()
    ),
    runs: z.array(
      z
        .object({ kind: z.string(), category: z.string(), status: z.string(), affected: count, skipped: count, detail: z.string().nullable(), startedAt: when, finishedAt: when.nullable() })
        .strict()
    ),
    policies: z.array(z.object({ category: z.string(), days: count, enabled: z.boolean() }).strict()),
    lastBackupAt: when.nullable(),
  })
  .strict();

/** Todas as empresas; a API só responde a operadores da plataforma. */
const platformStorageSchema = z
  .object({
    evaluatedAt: when,
    readOnly: z.literal(true),
    databaseBytes: count,
    volumeBytes: count.nullable(),
    alerts: storageAlerts,
    organizations: z.array(z.object({ id: z.string(), name: z.string(), rows: count, bytes: z.number().nonnegative(), timeline: count }).strict()),
    tables: z.array(z.object({ key: z.string(), bytes: count }).strict()),
    backups: z.array(z.object({ finishedAt: when, sha256: z.string().nullable() }).strict()),
  })
  .strict();

export type StorageOverview = z.infer<typeof storageSchema>;
export type PlatformStorage = z.infer<typeof platformStorageSchema>;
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

  /** TL-09: armazenamento da própria empresa, somente leitura (ADMIN na API). */
  storage: protectedProcedure.query(async ({ ctx }) =>
    storageSchema.parse(await authedGet(ctx as NexoContext, "/organization-settings/storage"))
  ),

  /** TL-09: todas as empresas (operador da plataforma na API). */
  platformStorage: protectedProcedure.query(async ({ ctx }) =>
    platformStorageSchema.parse(await authedGet(ctx as NexoContext, "/admin/storage"))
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
        /** Valores lidos ao começar a edição: a API recusa desfazer a mudança de outra pessoa. */
        expected: z.object({ name: z.string(), timezone: z.string(), currency: z.string() }).partial().strict().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return authedPatch(ctx as NexoContext, "/organization-settings", input);
    }),
});
