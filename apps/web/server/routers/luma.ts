/**
 * Luma — rota `luma.ask`. Desde a L1-C responde com o motor NATIVO (Plano Mestre §15): sem modelo,
 * sem chamada externa de IA e sem fallback pago. Somente leitura; `LUMA_CHAT_ENABLED` desligado por padrão.
 *
 * Entrada: a pergunta e, desde a L1-D1, o id aleatório da conversa na tela (UUID). Empresa, usuário e papel vêm da sessão validada; as leituras passam pelos
 * procedimentos do próprio BFF com o mesmo contexto, e portanto pelas mesmas guardas de papel, pela
 * redação de valores da API (§34), pelo isolamento entre empresas e pelos direitos comerciais.
 * O livro de uso (perguntas, leituras, concorrência) é da API, compartilhado entre réplicas.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { createLogger } from "../_core/logger";
import type { TrpcContext } from "../_core/context";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import { capabilitiesForRole } from "../luma/native/capabilities";
import type { LumaEntitlements } from "../luma/native/commercial";
import { readLumaNativeConfig } from "../luma/native/config";
import { askLumaNative, lumaGuardian, lumaInFlight, type LumaNativeConfig, type LumaNativeLogEvent } from "../luma/native/engine";
import type { LumaNativeUsage } from "../luma/native/usage";
import { normalizeLumaRole, type LumaReader } from "../luma/tools";
import { dashboardRouter } from "./dashboard";
import { appointmentsRouter } from "./appointments";
import { commerceRouter } from "./commerce";
import { settingsRouter } from "./settings";

export const LUMA_QUESTION_MAX_LENGTH = 500;

const LUMA_CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const lumaAskInput = z
  .object({
    question: z.string().trim().min(1).max(LUMA_QUESTION_MAX_LENGTH),
    /** L1-D1: conversa da tela. Sem ela, a pergunta vale sozinha (como na L1-C). */
    conversationId: z.string().regex(LUMA_CONVERSATION_ID).optional(),
  })
  .strict();

const lumaClearInput = z.object({ conversationId: z.string().regex(LUMA_CONVERSATION_ID) }).strict();

const lumaAskOutput = z
  .object({
    status: z.enum(["answered", "facts_only", "no_data", "limit", "disabled", "unavailable"]),
    text: z.string(),
    sources: z.array(
      z
        .object({
          tool: z.enum(["resumo_painel", "recebimentos", "ordens_servico", "agenda", "estoque"]),
          route: z.string(),
          period: z.string(),
          facts: z.array(z.object({ id: z.string(), label: z.string(), value: z.string() }).strict()),
        })
        .strict(),
    ),
  })
  .strict();

/** Leituras da Luma pelos procedimentos do BFF, com o contexto (sessão) de quem pergunta. */
export function lumaReaderFor(ctx: TrpcContext): LumaReader {
  const dashboard = dashboardRouter.createCaller(ctx);
  const appointments = appointmentsRouter.createCaller(ctx);
  const commerce = commerceRouter.createCaller(ctx);
  const settings = settingsRouter.createCaller(ctx);
  return {
    dashboardKpis: () => dashboard.kpis(),
    dashboardAlerts: () => dashboard.alerts(),
    appointmentsTotal: async (query) => (await appointments.page({ ...query, page: 1, limit: 1 })).meta.total,
    restock: () => commerce.restock({ windowDays: 30, reviewDays: 7 }),
    organizationTimeZone: async () => (await settings.displayPreferences()).timezone,
  };
}

/**
 * Direitos comerciais da organização: mesma rota e mesma regra de coerência da navegação modular
 * (`billing.entitlements`, MOD-06a e Lote L): só `mode = enforce` com `active` restringe; sem `mode`
 * (API anterior), vale `inactive`. Lido com a sessão da pergunta (`nexoFetch(ctx)`), como as demais
 * leituras da Luma. Papel sem leitura dos direitos (403) segue só o RBAC.
 */
const lumaEntitlementsSchema = z.object({
  enforcement: z
    .object({ active: z.boolean(), mode: z.enum(["inactive", "shadow", "enforce"]).default("inactive") })
    .transform(({ active, mode }) => ({ active: active && mode === "enforce", mode })),
  modules: z.array(z.object({ id: z.string(), allowed: z.boolean() }).passthrough()),
});

export function lumaEntitlementsFor(ctx: TrpcContext): () => Promise<LumaEntitlements> {
  return async () => {
    try {
      const value = lumaEntitlementsSchema.parse(unwrapNexoApiResponse(await nexoFetch<unknown>(ctx, "/commercial/entitlements", { method: "GET" })));
      return { enforcement: value.enforcement, modules: value.modules.map((m) => ({ id: m.id, allowed: m.allowed })) };
    } catch (error) {
      if (error instanceof TRPCError && error.code === "FORBIDDEN") return null;
      throw error;
    }
  };
}

/**
 * Respostas do livro de uso nativo. O campo é `granted` (não `ok`): `unwrapNexoApiResponse` trata
 * qualquer `ok: false` como erro de transporte, e uma recusa de limite não é erro (P2 do Codex na #1402).
 */
const beginReply = z.union([
  z.object({ granted: z.literal(true), questionId: z.string().min(1).max(100), context: z.string().max(2048).nullable().optional() }).strict(),
  z.object({ granted: z.literal(false), reason: z.enum(["user_daily_limit", "organization_daily_limit", "busy_user", "busy_organization", "busy_global"]) }).strict(),
]);
const readsReply = z.union([
  z.object({ granted: z.literal(true) }).strict(),
  z.object({ granted: z.literal(false), reason: z.enum(["question_reads", "organization_daily_reads", "question_invalid"]) }).strict(),
]);

/**
 * Livro de uso da Luma na API (Redis compartilhado entre réplicas). Empresa e usuário vêm da sessão
 * do lado da API; o BFF não envia identificadores. Qualquer falha é lançada e vira "indisponível".
 */
export function lumaNativeUsageFor(ctx: TrpcContext, conversationId?: string): LumaNativeUsage {
  const post = async (path: string, body: unknown) => unwrapNexoApiResponse(await nexoFetch<unknown>(ctx, path, { method: "POST", body: JSON.stringify(body) }));
  return {
    begin: async () => {
      const reply = beginReply.parse(await post("/luma/usage/native/begin", conversationId ? { conversationId } : {}));
      if (!reply.granted) return { ok: false, reason: reply.reason };
      // L1-D1: com conversa, o contexto guardado (ou null) volta junto; sem conversa, fica de fora.
      return conversationId ? { ok: true, questionId: reply.questionId, context: reply.context ?? null } : { ok: true, questionId: reply.questionId };
    },
    reads: async (questionId, count) => {
      const reply = readsReply.parse(await post("/luma/usage/native/reads", { questionId, count }));
      return reply.granted ? { ok: true } : { ok: false, reason: reply.reason };
    },
    finish: async (questionId, context) => {
      await post("/luma/usage/native/finish", context !== undefined && conversationId ? { questionId, conversationId, context } : { questionId });
    },
  };
}

/** L1-D1 — "Limpar conversa" na API (apaga o contexto e barra respostas atrasadas da conversa). */
export async function lumaClearConversation(ctx: TrpcContext, conversationId: string): Promise<void> {
  await nexoFetch<unknown>(ctx, "/luma/usage/native/context/clear", { method: "POST", body: JSON.stringify({ conversationId }) });
}

/** L1-D1 — saída do app: apaga as conversas da sessão. Melhor esforço: falha não impede a saída. */
export async function lumaClearSession(ctx: TrpcContext): Promise<void> {
  await nexoFetch<unknown>(ctx, "/luma/usage/native/context/clear-session", { method: "POST", body: "{}" });
}

const logger = createLogger("luma");

export type LumaRouterDeps = {
  config: () => LumaNativeConfig;
  reader: (ctx: TrpcContext) => LumaReader;
  usage: (ctx: TrpcContext, conversationId?: string) => LumaNativeUsage;
  /** L1-D1: "Limpar conversa". */
  clear: (ctx: TrpcContext, conversationId: string) => Promise<void>;
  entitlements: (ctx: TrpcContext) => () => Promise<LumaEntitlements>;
  now: () => Date;
  log: (event: LumaNativeLogEvent) => void;
};

const lumaStatusOutput = z
  .object({ enabled: z.boolean(), maxQuestionLength: z.literal(LUMA_QUESTION_MAX_LENGTH) })
  .strict();

export function createLumaRouter(deps: LumaRouterDeps) {
  return router({
    /**
     * A tela pergunta se o chat está ligado para este usuário. Não chama a API.
     * Ligado = interruptor `LUMA_CHAT_ENABLED` e ao menos uma capacidade para o papel da sessão.
     */
    status: protectedProcedure.output(lumaStatusOutput).query(({ ctx }) => ({
      enabled: deps.config().enabled && capabilitiesForRole(normalizeLumaRole(ctx.user?.role)).length > 0,
      maxQuestionLength: LUMA_QUESTION_MAX_LENGTH,
    })),

    ask: protectedProcedure
      .input(lumaAskInput)
      .output(lumaAskOutput)
      .mutation(async ({ ctx, input }) => {
        try {
          const { answer } = await askLumaNative(input.question, {
            config: deps.config(),
            reader: deps.reader(ctx),
            usage: deps.usage(ctx, input.conversationId),
            entitlements: deps.entitlements(ctx),
            role: normalizeLumaRole(ctx.user?.role),
            now: deps.now,
            log: deps.log,
          });
          return answer;
        } catch {
          // Nenhum detalhe interno chega ao navegador.
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Luma indisponível." });
        }
      }),

    /**
     * L1-D1 — "Limpar conversa": a tela troca de conversa e a API marca a anterior como limpa, de modo
     * que uma resposta atrasada não recrie o contexto. Sem efeito com o chat desligado.
     */
    clear: protectedProcedure
      .input(lumaClearInput)
      .output(z.object({ cleared: z.boolean() }).strict())
      .mutation(async ({ ctx, input }) => {
        if (!deps.config().enabled) return { cleared: false };
        try {
          await deps.clear(ctx, input.conversationId);
          return { cleared: true };
        } catch {
          // O contexto expira sozinho em 15 minutos e a tela já trocou de conversa.
          return { cleared: false };
        }
      }),
  });
}

export const lumaRouter = createLumaRouter({
  config: () => readLumaNativeConfig(),
  reader: lumaReaderFor,
  usage: lumaNativeUsageFor,
  clear: lumaClearConversation,
  entitlements: lumaEntitlementsFor,
  now: () => new Date(),
  // Registro de uso e custo, sem o texto da pergunta nem da resposta.
  log: (event) => logger.info("luma.ask", event),
});

/**
 * L1-D1.1 — resumo periódico de recursos da Luma neste processo (`luma.resources`), no mesmo log
 * estruturado. Só contadores agregados e pressão do processo: sem empresa, usuário ou texto. Sai a
 * cada minuto, e só quando houve atividade ou algo fora do normal (disjuntor, leituras pendentes).
 */
export const LUMA_RESOURCES_INTERVAL_MS = 60_000;
if (process.env.NODE_ENV !== "test") {
  const timer = setInterval(() => {
    if (!readLumaNativeConfig().enabled) return;
    const snap = lumaGuardian.drain(lumaInFlight());
    const quiet = !Object.keys(snap.counters).length && snap.inFlight === 0 && snap.pendingReads === 0 && snap.breaker === "closed";
    if (quiet) return;
    logger.info("luma.resources", {
      event: "luma.resources",
      inFlight: snap.inFlight,
      pendingReads: snap.pendingReads,
      heapRatio: Math.round(snap.heapRatio * 1000) / 1000,
      eventLoopP99Ms: Math.round(snap.eventLoopP99Ms * 10) / 10,
      breaker: snap.breaker,
      disabledCapabilities: snap.disabledCapabilities,
      counters: snap.counters,
    });
  }, LUMA_RESOURCES_INTERVAL_MS);
  timer.unref?.();
}

