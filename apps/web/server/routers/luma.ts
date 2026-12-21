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
import { protectedProcedure, protectedWithSessionFallback, router } from "../_core/trpc";
import { lumaIngress } from "../luma/native/ingress";
import { cancelLumaGate, lumaFairGate, recordLumaApiLatency, recordLumaApiPressure } from "../luma/native/fair-gate";
import { createLogger } from "../_core/logger";
import type { TrpcContext } from "../_core/context";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import { capabilitiesForRole } from "../luma/native/capabilities";
import type { LumaEntitlements } from "../luma/native/commercial";
import { readLumaNativeConfig } from "../luma/native/config";
import { LUMA_BLOCK_REASONS } from "../luma/answer";
import { nativeLumaBrain } from "../luma/native/brain";
import { LUMA_LEXICON_VERSION } from "../luma/native/lexicon";
import { LUMA_MESSAGES, askLumaNative, lumaGuardian, lumaInFlight, type LumaNativeConfig, type LumaNativeLogEvent } from "../luma/native/engine";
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
    // §15.9: motivo do bloqueio e consumo do dia (opcionais).
    reason: z.enum(LUMA_BLOCK_REASONS).optional(),
    usage: z
      .object({ quota: z.number(), consumed: z.number(), remaining: z.number(), renewsAt: z.string(), tester: z.boolean() })
      .strict()
      .optional(),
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
    operationalCounts: async () => {
      const raw = await nexoFetch<unknown>(ctx, "/dashboard/metrics?view=operations", { method: "GET" });
      const count = z.number().int().nonnegative().safe();
      return z.object({
        totalCustomers: count, openServiceOrders: count, overdueServiceOrders: count,
        inProgressOrders: count, completedOrders: count,
      }).parse(unwrapNexoApiResponse(raw));
    },
    openBalances: async () => {
      const cents = z.number().int().nonnegative().safe();
      const raw = await nexoFetch<unknown>(ctx, "/finance/open-balances", { method: "GET" });
      return z.object({
        currency: z.string(), mixed: z.boolean(), pending: cents,
        overdueCharges: z.object({ count: cents, totalAmountCents: cents }),
      }).parse(unwrapNexoApiResponse(raw));
    },
    appointmentCounts: async ({ from, to }) => {
      const query = new URLSearchParams({ from, to, summary: "counts" });
      const raw = await nexoFetch<unknown>(ctx, `/appointments?${query}`, { method: "GET" });
      const count = z.number().int().nonnegative().safe();
      return z.object({ total: count, confirmed: count, scheduled: count }).strict()
        .refine((v) => v.confirmed + v.scheduled <= v.total).parse(unwrapNexoApiResponse(raw));
    },
    appointmentsTotal: async (query) => (await appointments.page({ ...query, page: 1, limit: 1 })).meta.total,
    restock: () => commerce.restock({ windowDays: 30, reviewDays: 7 }),
    organizationTimeZone: async () => (await settings.displayPreferences()).timezone,
  };
}

/**
 * Direitos comerciais da organização: mesma rota e mesma regra de coerência da navegação modular
 * (`billing.entitlements`, MOD-06a e Lote L): só `mode = enforce` com `active` restringe; sem `mode`
 * (API anterior), vale `inactive`. Lido com a sessão da pergunta (`nexoFetch(ctx)`), como as demais
 * leituras da Luma. Direitos ilegíveis, inclusive 403, bloqueiam os módulos fora do Core.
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
/** P2.5-B: pressão da API (só com o orçamento ligado na API). */
const apiPressure = z.object({ inflight: z.number().int().nonnegative(), waiting: z.number().int().nonnegative(),
  limit: z.number().int().positive(), lagMs: z.number().nonnegative(), pressured: z.boolean().optional() }).strict().optional();
const beginReply = z.union([
  z.object({ granted: z.literal(true), questionId: z.string().min(1).max(100), context: z.string().max(2048).nullable().optional(), lab: z.literal(true).optional(), pressure: apiPressure }).strict(),
  z.object({ granted: z.literal(false), reason: z.enum(["user_daily_limit", "organization_daily_limit", "busy_user", "busy_organization", "busy_global", "ingress_cancelled", "api_pressure"]), pressure: apiPressure }).strict(),
]);
/** P2.5-A: direitos resumidos e fuso horário na própria reserva (null = falhou, falha fechada). */
const compositeEntitlements = z.object({
  enforcement: z.object({ active: z.boolean(), mode: z.enum(["inactive", "shadow", "enforce"]) }).strict()
    .transform(({ active, mode }) => ({ active: active && mode === "enforce", mode })),
  modules: z.array(z.object({ id: z.string(), allowed: z.boolean() }).strict()).max(200),
}).strict().nullable().optional();
const readsReply = z.union([
  z.object({ granted: z.literal(true), entitlements: compositeEntitlements, timeZone: z.string().max(64).nullable().optional() }).strict(),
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
      const sent = performance.now();
      const raw = await post("/luma/usage/native/begin", conversationId ? { conversationId, ...(ctx.lumaWaitMs ? { ingress: "queued" } : {}) } : {});
      recordLumaApiLatency(performance.now() - sent);
      const reply = beginReply.parse(raw);
      if (reply.pressure) recordLumaApiPressure(reply.pressure);
      if (!reply.granted) return { ok: false, reason: reply.reason };
      // L1-D1: com conversa, o contexto guardado (ou null) volta junto; sem conversa, fica de fora.
      const lab = reply.lab === true ? { lab: true } : {};
      return conversationId ? { ok: true, questionId: reply.questionId, context: reply.context ?? null, ...lab } : { ok: true, questionId: reply.questionId, ...lab };
    },
    reads: async (questionId, count, include) => {
      const sent = performance.now();
      // P2.5-A (LUMA_COMPOSITE_READS, desligado): leituras de controle na mesma requisição da reserva.
      let composite: { include?: typeof include } = process.env.LUMA_COMPOSITE_READS === "true" && include?.length ? { include } : {};
      let raw: unknown;
      try {
        raw = await post("/luma/usage/native/reads", { questionId, count, ...composite });
      } catch (error) {
        // API anterior recusa `include` na validação (400, antes de reservar): repete sem ele.
        if (!("include" in composite) || (error as { code?: string })?.code !== "BAD_REQUEST") throw error;
        composite = {};
        raw = await post("/luma/usage/native/reads", { questionId, count });
      }
      recordLumaApiLatency(performance.now() - sent);
      const reply = readsReply.parse(raw);
      if (!reply.granted) return { ok: false, reason: reply.reason };
      if (!("include" in composite)) return { ok: true };
      return { ok: true,
        ...(reply.entitlements !== undefined ? { entitlements: reply.entitlements } : {}),
        ...(reply.timeZone !== undefined ? { timeZone: reply.timeZone } : {}) };
    },
    finish: async (questionId, context) => {
      await post("/luma/usage/native/finish", context !== undefined && conversationId ? { questionId, conversationId, context } : { questionId });
    },
  };
}

/** L1-D1 — "Limpar conversa" na API (apaga o contexto e barra respostas atrasadas da conversa). */
export async function lumaClearConversation(ctx: TrpcContext, conversationId: string): Promise<void> {
  if (ctx.user?.token) {
    lumaIngress.cancel(ctx.user.token);
    cancelLumaGate(ctx.user.token);
  }
  await nexoFetch<unknown>(ctx, "/luma/usage/native/context/clear", { method: "POST", body: JSON.stringify({ conversationId }) });
}

/** L1-D1 — saída do app: apaga as conversas da sessão. Melhor esforço: falha não impede a saída. */
export async function lumaClearSession(ctx: TrpcContext): Promise<void> {
  if (ctx.user?.token) {
    lumaIngress.cancel(ctx.user.token);
    cancelLumaGate(ctx.user.token);
  }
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
  /** §15.9: consumo e saldo do dia; chamadas do Laboratório (todas na API, com a sessão). */
  lab?: LumaLabDeps;
};

export type LumaLabDeps = {
  quotaStatus: (ctx: TrpcContext) => Promise<LumaQuotaStatus>;
  quotaReset: (ctx: TrpcContext, userId?: string) => Promise<unknown>;
  record: (ctx: TrpcContext, record: LumaLabRecordInput) => Promise<void>;
  list: (ctx: TrpcContext, limit: number) => Promise<unknown>;
  feedback: (ctx: TrpcContext, input: LumaLabFeedbackInput) => Promise<unknown>;
  metrics: (ctx: TrpcContext) => Promise<unknown>;
  regressionCase: (ctx: TrpcContext, id: string) => Promise<unknown>;
};

const quotaStatusSchema = z.object({
  testMode: z.boolean(),
  tester: z.boolean(),
  quota: z.number(),
  consumed: z.number(),
  resetCredit: z.number(),
  remaining: z.number(),
  renewsAt: z.string(),
});
export type LumaQuotaStatus = z.infer<typeof quotaStatusSchema>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const labFeedbackInput = z
  .object({
    id: z.string().regex(UUID),
    verdict: z.enum(["correct", "incorrect", "incomplete", "ambiguous"]),
    errorClass: z.enum(["interpretacao", "periodo", "indicador", "permissao", "fonte", "resposta", "esclarecimento", "fora_escopo", "desempenho", "outro"]).optional(),
    note: z.string().trim().max(280).optional(),
  })
  .strict();
export type LumaLabFeedbackInput = z.infer<typeof labFeedbackInput>;
export type LumaLabRecordInput = {
  question: string;
  role: string;
  status: string;
  text: string;
  plan: string | null;
  capabilities: string[];
  periods: string[];
  sources: string[];
  context: string | null;
  verification: string | null;
  readsReserved: number;
  readsUsed: number;
  latencyMs: number;
  interpretMs: number;
  brain: string;
  lexicon: string;
  admission?: string | null;
};

/** Erros da API viram erros tRPC genéricos (403 continua 403; o resto, indisponível). */
async function labCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof TRPCError && (error.code === "FORBIDDEN" || error.code === "NOT_FOUND" || error.code === "BAD_REQUEST")) throw error;
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Laboratório indisponível." });
  }
}

/** Horário de renovação no fuso de Brasília (o dia do livro de uso é UTC). */
export function renewalText(renewsAt: string): string {
  const d = new Date(renewsAt);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(d);
}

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

    ask: protectedWithSessionFallback((ctx) =>
      ctx.lumaOverloaded
        ? lumaAskOutput.parse({ status: "unavailable", text: LUMA_MESSAGES.saturated, sources: [], reason: "resource_protection" })
        : lumaAskOutput.parse({ status: "unavailable", text: LUMA_MESSAGES.unavailable, sources: [] })
    )
      .input(lumaAskInput)
      .output(lumaAskOutput)
      .mutation(async ({ ctx, input }) => {
        let releaseGate: (() => void) | undefined;
        try {
          const role = normalizeLumaRole(ctx.user?.role);
          const started = Date.now();
          const config = deps.config();
          // P2.4 — etapa B (experimental, desligada por padrão): fila justa por empresa antes do begin.
          let gateWaitMs = 0;
          if (process.env.LUMA_INGRESS_ENABLED === "true" && config.enabled && ctx.user?.token && ctx.user.organizationId) {
            const remaining = Math.min(3000, Math.floor(config.timeoutMs / 2)) - (ctx.lumaWaitMs ?? 0);
            const gate = lumaFairGate(config.maxInFlightPerProcess);
            const { release, ...result } = await gate.enter(ctx.res, ctx.user.token, ctx.user.organizationId, Math.max(0, remaining));
            gateWaitMs = result.waitMs;
            if (result.waitMs || result.decision !== "accepted") logger.info("luma.ingress", { stage: "B", ...result, ...gate.snapshot() });
            if (result.decision !== "accepted") {
              return lumaAskOutput.parse({ status: "unavailable", text: LUMA_MESSAGES.saturated, sources: [], reason: "resource_protection" });
            }
            const held = performance.now();
            releaseGate = () => {
              release?.();
              logger.info("luma.ingress", { stage: "B", decision: "released", holdMs: Math.round(performance.now() - held), ...gate.snapshot() });
            };
          }
          const waited = (ctx.lumaWaitMs ?? 0) + gateWaitMs;
          const { answer, trace } = await askLumaNative(input.question, {
            config: { ...config, timeoutMs: Math.max(1, config.timeoutMs - waited) },
            reader: deps.reader(ctx),
            // A espera em qualquer etapa marca a pergunta como "queued" para a barreira de limpeza na API.
            usage: deps.usage(waited && !ctx.lumaWaitMs ? { ...ctx, lumaWaitMs: waited } : ctx, input.conversationId),
            entitlements: deps.entitlements(ctx),
            role,
            now: deps.now,
            log: deps.log,
          });
          // §15.9: limite diário mostra consumo, saldo e renovação (uma leitura só nesse caso).
          if (answer.reason === "user_daily_limit" && deps.lab) {
            const usage = await deps.lab.quotaStatus(ctx).catch(() => null);
            if (usage) {
              answer.usage = { quota: usage.quota, consumed: usage.consumed, remaining: usage.remaining, renewsAt: usage.renewsAt, tester: usage.tester };
              const used = Math.max(0, usage.consumed - usage.resetCredit);
              answer.text = `${answer.text} Hoje: ${used} de ${usage.quota} perguntas; renova às ${renewalText(usage.renewsAt)} (horário de Brasília).`;
            }
          }
          // §15.9: pergunta de testador vai para o Laboratório (sem bloquear a resposta).
          if (trace.lab && deps.lab && role) {
            const plan = trace.plan;
            void deps.lab
              .record(ctx, {
                question: input.question.slice(0, 500),
                role,
                status: answer.status,
                text: answer.text.slice(0, 2000),
                plan: plan?.kind ?? null,
                capabilities: (plan?.steps.map((st) => st.capability.id) ?? []).slice(0, 5),
                periods: (plan?.steps.map((st) => st.period) ?? []).slice(0, 5),
                sources: answer.sources.map((src) => src.tool).slice(0, 5),
                context: trace.contextMode,
                verification: trace.verification,
                readsReserved: trace.readsReserved,
                readsUsed: trace.readsUsed,
                latencyMs: Math.min(120_000, Date.now() - started),
                interpretMs: Math.min(120_000, trace.interpretMs),
                brain: nativeLumaBrain.version,
                lexicon: LUMA_LEXICON_VERSION,
              })
              .catch(() => undefined);
          }
          return answer;
        } catch {
          // Nenhum detalhe interno chega ao navegador.
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Luma indisponível." });
        } finally {
          releaseGate?.();
        }
      }),

    /**
     * §15.9 — consumo, saldo e renovação do dia do próprio usuário (para a tela e o Laboratório).
     * Com o chat desligado, não chama a API.
     */
    quota: protectedProcedure.query(async ({ ctx }) => {
      if (!deps.config().enabled || !deps.lab) return null;
      try {
        return await deps.lab.quotaStatus(ctx);
      } catch {
        return null;
      }
    }),

    /**
     * §15.9 — Laboratório Luma (homologação, modo de teste). A API decide tudo: modo de teste, papel
     * (ADMIN ou testador), empresa da sessão. Fora do modo de teste, a API recusa (403).
     */
    lab: router({
      list: protectedProcedure.input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).strict()).query(async ({ ctx, input }) => {
        if (!deps.lab) throw new TRPCError({ code: "NOT_FOUND", message: "Laboratório indisponível." });
        return labCall(() => deps.lab!.list(ctx, input.limit));
      }),
      metrics: protectedProcedure.query(async ({ ctx }) => {
        if (!deps.lab) throw new TRPCError({ code: "NOT_FOUND", message: "Laboratório indisponível." });
        return labCall(() => deps.lab!.metrics(ctx));
      }),
      feedback: protectedProcedure.input(labFeedbackInput).mutation(async ({ ctx, input }) => {
        if (!deps.lab) throw new TRPCError({ code: "NOT_FOUND", message: "Laboratório indisponível." });
        if (input.verdict !== "correct" && !input.errorClass) throw new TRPCError({ code: "BAD_REQUEST", message: "Classifique o erro." });
        return labCall(() => deps.lab!.feedback(ctx, input));
      }),
      regressionCase: protectedProcedure.input(z.object({ id: z.string().regex(UUID) }).strict()).query(async ({ ctx, input }) => {
        if (!deps.lab) throw new TRPCError({ code: "NOT_FOUND", message: "Laboratório indisponível." });
        return labCall(() => deps.lab!.regressionCase(ctx, input.id));
      }),
      resetQuota: protectedProcedure.input(z.object({ userId: z.string().regex(UUID).optional() }).strict()).mutation(async ({ ctx, input }) => {
        if (!deps.lab) throw new TRPCError({ code: "NOT_FOUND", message: "Laboratório indisponível." });
        return labCall(() => deps.lab!.quotaReset(ctx, input.userId));
      }),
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

/** §15.9 — chamadas do Laboratório e da cota na API (assinadas pelo `nexoFetch`, com a sessão). */
export function lumaLabDepsFor(): LumaLabDeps {
  // Chamadas explícitas (caminho e campos literais) para a análise estática do contrato BFF → API.
  const json = async (res: Promise<unknown>) => unwrapNexoApiResponse(await res);
  return {
    quotaStatus: async (ctx) => quotaStatusSchema.parse(await json(nexoFetch<unknown>(ctx, "/luma/lab/quota/status", { method: "POST", body: "{}" }))),
    quotaReset: (ctx, userId) => json(nexoFetch<unknown>(ctx, "/luma/lab/quota/reset", { method: "POST", body: JSON.stringify({ userId }) })),
    record: async (ctx, r) => {
      await nexoFetch<unknown>(ctx, "/luma/lab/records", {
        method: "POST",
        body: JSON.stringify({
          question: r.question,
          role: r.role,
          status: r.status,
          text: r.text,
          plan: r.plan,
          capabilities: r.capabilities,
          periods: r.periods,
          sources: r.sources,
          context: r.context,
          verification: r.verification,
          readsReserved: r.readsReserved,
          readsUsed: r.readsUsed,
          latencyMs: r.latencyMs,
          interpretMs: r.interpretMs,
          brain: r.brain,
          lexicon: r.lexicon,
        }),
      });
    },
    list: (ctx, limit) => json(nexoFetch<unknown>(ctx, "/luma/lab/records/list", { method: "POST", body: JSON.stringify({ limit }) })),
    feedback: (ctx, input) =>
      json(nexoFetch<unknown>(ctx, "/luma/lab/records/feedback", { method: "POST", body: JSON.stringify({ id: input.id, verdict: input.verdict, errorClass: input.errorClass, note: input.note }) })),
    metrics: (ctx) => json(nexoFetch<unknown>(ctx, "/luma/lab/metrics", { method: "POST", body: "{}" })),
    regressionCase: (ctx, id) => json(nexoFetch<unknown>(ctx, "/luma/lab/records/regression-case", { method: "POST", body: JSON.stringify({ id }) })),
  };
}

export const lumaRouter = createLumaRouter({
  config: () => readLumaNativeConfig(),
  reader: lumaReaderFor,
  usage: lumaNativeUsageFor,
  clear: lumaClearConversation,
  entitlements: lumaEntitlementsFor,
  lab: lumaLabDepsFor(),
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

