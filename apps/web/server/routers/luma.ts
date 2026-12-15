/**
 * Luma — rota `luma.ask` (L1-A; livro de uso na API desde a L1-B). Somente leitura, interruptor
 * `LUMA_CHAT_ENABLED` desligado por padrão.
 *
 * Entrada: só a pergunta. Empresa, usuário e papel vêm da sessão validada; as leituras passam pelos
 * procedimentos do próprio BFF com o mesmo contexto, e portanto pelas mesmas guardas de papel, pela
 * redação de valores da API (§34), pelo isolamento entre empresas e pelos direitos comerciais.
 */
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { createLogger } from "../_core/logger";
import type { TrpcContext } from "../_core/context";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import { askLuma, type LumaLogEvent, type LumaModel } from "../luma/engine";
import { readLumaConfig, type LumaConfig, type LumaUsageLedger } from "../luma/limits";
import { forgeLumaModel } from "../luma/model";
import { normalizeLumaRole, toolsForRole, type LumaReader } from "../luma/tools";
import { dashboardRouter } from "./dashboard";
import { appointmentsRouter } from "./appointments";
import { commerceRouter } from "./commerce";

export const LUMA_QUESTION_MAX_LENGTH = 500;

const lumaAskInput = z
  .object({ question: z.string().trim().min(1).max(LUMA_QUESTION_MAX_LENGTH) })
  .strict();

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
  return {
    dashboardKpis: () => dashboard.kpis(),
    dashboardAlerts: () => dashboard.alerts(),
    appointmentsTotal: async (query) => (await appointments.page({ ...query, page: 1, limit: 1 })).meta.total,
    restock: () => commerce.restock({ windowDays: 30, reviewDays: 7 }),
  };
}

/**
 * Respostas do livro de uso. O campo é `granted` (não `ok`): `unwrapNexoApiResponse` trata qualquer
 * `ok: false` como erro de transporte, e uma recusa de limite não é erro (P2 do Codex na #1402).
 */
const questionReply = z.union([
  z.object({ granted: z.literal(true), questionId: z.string().min(1).max(100) }).strict(),
  z.object({ granted: z.literal(false), reason: z.literal("user_daily_limit") }).strict(),
]);
const tokensReply = z.union([
  z.object({ granted: z.literal(true), reservationId: z.string().min(1).max(100) }).strict(),
  z.object({ granted: z.literal(false), reason: z.enum(["organization_monthly_limit", "question_budget", "question_invalid"]) }).strict(),
]);

/**
 * Livro de uso da Luma na API (compartilhado entre réplicas via Redis). Empresa e usuário vêm da
 * sessão do lado da API; o BFF não envia identificadores. Qualquer falha é lançada e vira
 * "indisponível", sem chamada paga.
 */
export function lumaUsageLedgerFor(ctx: TrpcContext): LumaUsageLedger {
  return {
    reserveQuestion: async () => {
      const reply = questionReply.parse(unwrapNexoApiResponse(await nexoFetch<unknown>(ctx, "/luma/usage/question", { method: "POST", body: "{}" })));
      return reply.granted ? { ok: true, questionId: reply.questionId } : { ok: false, reason: reply.reason };
    },
    reserveTokens: async (questionId, estimate) => {
      const reply = tokensReply.parse(
        unwrapNexoApiResponse(await nexoFetch<unknown>(ctx, "/luma/usage/tokens/reserve", { method: "POST", body: JSON.stringify({ questionId, estimate }) })),
      );
      return reply.granted ? { ok: true, reservationId: reply.reservationId } : { ok: false, reason: reply.reason };
    },
    settleTokens: async (questionId, reservationId, actualTokens) => {
      await nexoFetch<unknown>(ctx, "/luma/usage/tokens/settle", {
        method: "POST",
        body: JSON.stringify({ questionId, reservationId, actualTokens: Math.max(0, Math.ceil(actualTokens)) }),
      });
    },
  };
}

const logger = createLogger("luma");

export type LumaRouterDeps = {
  model: LumaModel;
  config: () => LumaConfig;
  reader: (ctx: TrpcContext) => LumaReader;
  usage: (ctx: TrpcContext) => LumaUsageLedger;
  now: () => Date;
  log: (event: LumaLogEvent) => void;
};

const lumaStatusOutput = z
  .object({ enabled: z.boolean(), maxQuestionLength: z.literal(LUMA_QUESTION_MAX_LENGTH) })
  .strict();

export function createLumaRouter(deps: LumaRouterDeps) {
  return router({
    /**
     * L1-B: a tela pergunta se o chat está ligado para este usuário. Não chama a API nem o provedor.
     * Ligado = interruptor `LUMA_CHAT_ENABLED` e ao menos uma ferramenta para o papel da sessão.
     */
    status: protectedProcedure.output(lumaStatusOutput).query(({ ctx }) => ({
      enabled: deps.config().enabled && toolsForRole(normalizeLumaRole(ctx.user?.role)).length > 0,
      maxQuestionLength: LUMA_QUESTION_MAX_LENGTH,
    })),

    ask: protectedProcedure
      .input(lumaAskInput)
      .output(lumaAskOutput)
      .mutation(async ({ ctx, input }) => {
        return askLuma(input.question, {
          config: deps.config(),
          model: deps.model,
          reader: deps.reader(ctx),
          usage: deps.usage(ctx),
          role: normalizeLumaRole(ctx.user?.role),
          now: deps.now,
          log: deps.log,
        });
      }),
  });
}

export const lumaRouter = createLumaRouter({
  model: forgeLumaModel,
  config: () => readLumaConfig(),
  reader: lumaReaderFor,
  usage: lumaUsageLedgerFor,
  now: () => new Date(),
  // Registro de uso e custo, sem o texto da pergunta nem da resposta.
  log: (event) => logger.info("luma.ask", event),
});
