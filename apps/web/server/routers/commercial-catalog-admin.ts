import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";

/**
 * MOD-07b: administração do catálogo comercial (somente operadores da plataforma).
 *
 * Camada fina sobre as rotas do MOD-07a (`/admin/commercial/catalog`). O BFF não decide
 * acesso: toda chamada leva a sessão do usuário e a API exige ADMIN ativo cujo id esteja
 * em PLATFORM_ADMIN_USER_IDS (403 para ADMIN de organização). Publicar e retirar dependem
 * ainda de COMMERCIAL_CATALOG_PUBLISHING_ENABLED=true na API, desligado por padrão.
 *
 * Os contratos de saída são estritos: só o que a tela usa chega ao navegador.
 */



export const CATALOG_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
export const DECISION_REASON_MIN = 10;
export const DECISION_REASON_MAX = 500;

const versionParam = z.string().regex(CATALOG_VERSION_PATTERN, "Versão inválida");
const statusSchema = z.enum(["DRAFT", "PROPOSAL", "PUBLISHED", "RETIRED"]);
const date = z.string().nullable();
const cents = z.number().int().nullable();

const integritySchema = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

const versionSummarySchema = z.object({
  version: z.string(),
  status: statusSchema,
  contentHash: z.string(),
  effectiveFrom: date,
  effectiveUntil: date,
  publishedAt: date,
  retiredAt: date,
  notes: z.string().nullable(),
  createdAt: z.string(),
  integrity: integritySchema,
});

const overviewSchema = z.object({
  current: z.object({
    version: z.string(),
    status: z.string(),
    source: z.enum(["database", "code"]),
    effectiveFrom: date,
  }),
  publishingEnabled: z.boolean(),
  versions: z.array(versionSummarySchema),
});

/** Só os campos de preço e disponibilidade. Definição ilegível (integridade falha) vira `null`. */
const definitionSchema = z
  .object({
    version: z.string(),
    currency: z.string(),
    billingInterval: z.string(),
    trialDays: z.number(),
    core: z.object({ id: z.string(), name: z.string(), priceCents: cents, includedUsers: z.number() }),
    modules: z.array(z.object({ id: z.string(), name: z.string(), priceCents: cents, availability: z.string() })),
    addons: z.array(z.object({ id: z.string(), name: z.string(), unit: z.string(), billing: z.string(), priceCents: cents, availability: z.string() })),
  })
  .nullable()
  .catch(null);

const itemKindSchema = z.enum(["PLAN", "CORE", "MODULE", "ADDON"]);

const versionDetailSchema = versionSummarySchema.extend({
  definition: definitionSchema,
  priceRevisions: z.array(z.object({
    itemKind: itemKindSchema,
    itemKey: z.string(),
    amountCents: cents,
    source: z.string(),
    recordedAt: z.string(),
  })),
  comparedWith: z.object({ version: z.string(), status: z.string(), source: z.enum(["database", "code"]) }),
  priceChanges: z
    .array(z.object({
      itemKind: z.enum(["CORE", "MODULE", "ADDON"]),
      itemKey: z.string(),
      name: z.string(),
      currentCents: cents,
      proposedCents: cents,
    }))
    .nullable(),
});

const priceHistorySchema = z.array(z.object({
  amountCents: cents,
  source: z.string(),
  recordedAt: z.string(),
  catalogVersion: z.object({ version: z.string(), status: statusSchema, effectiveFrom: date }).nullable(),
}));

const decisionResultSchema = z.object({
  version: z.string(),
  status: statusSchema,
  effectiveFrom: date,
  effectiveUntil: date,
  publishedAt: date,
  retiredAt: date,
});

const reasonInput = z
  .string()
  .transform(value => value.replace(/\s+/g, " ").trim())
  .pipe(z.string().min(DECISION_REASON_MIN, `Explique o motivo em pelo menos ${DECISION_REASON_MIN} caracteres.`).max(DECISION_REASON_MAX));

const retireInput = z.object({
  version: versionParam,
  contentHash: z.string().regex(CONTENT_HASH_PATTERN, "Hash da versão revisada inválido"),
  reason: reasonInput,
});

const publishInput = retireInput.extend({
  effectiveFrom: z.string().datetime({ offset: true, message: "Início de vigência inválido" }),
});

async function get<T extends z.ZodTypeAny>(req: unknown, path: string, schema: T): Promise<z.infer<T>> {
  const raw = await nexoFetch<unknown>(req as any, path, { method: "GET" });
  return schema.parse(unwrapNexoApiResponse(raw));
}

async function post<T extends z.ZodTypeAny>(req: unknown, path: string, body: unknown, schema: T): Promise<z.infer<T>> {
  const raw = await nexoFetch<unknown>(req as any, path, { method: "POST", body: JSON.stringify(body) });
  return schema.parse(unwrapNexoApiResponse(raw));
}

export const commercialCatalogAdminRouter = router({
  overview: protectedProcedure
    .output(overviewSchema)
    .query(({ ctx }) => get(ctx.req, "/admin/commercial/catalog", overviewSchema)),

  version: protectedProcedure
    .input(z.object({ version: versionParam }))
    .output(versionDetailSchema)
    .query(({ ctx, input }) => get(ctx.req, `/admin/commercial/catalog/versions/${encodeURIComponent(input.version)}`, versionDetailSchema)),

  priceHistory: protectedProcedure
    .input(z.object({ itemKind: itemKindSchema, itemKey: z.string().regex(/^[a-z0-9_]{1,64}$/i, "Item inválido") }))
    .output(priceHistorySchema)
    .query(({ ctx, input }) =>
      get(ctx.req, `/admin/commercial/catalog/price-history/${input.itemKind}/${encodeURIComponent(input.itemKey)}`, priceHistorySchema),
    ),

  publish: protectedProcedure
    .input(publishInput)
    .output(decisionResultSchema)
    .mutation(({ ctx, input }) =>
      post(ctx.req, `/admin/commercial/catalog/versions/${encodeURIComponent(input.version)}/publish`, {
        contentHash: input.contentHash,
        reason: input.reason,
        effectiveFrom: input.effectiveFrom,
      }, decisionResultSchema),
    ),

  retire: protectedProcedure
    .input(retireInput)
    .output(decisionResultSchema)
    .mutation(({ ctx, input }) =>
      post(ctx.req, `/admin/commercial/catalog/versions/${encodeURIComponent(input.version)}/retire`, {
        contentHash: input.contentHash,
        reason: input.reason,
      }, decisionResultSchema),
    ),
});
