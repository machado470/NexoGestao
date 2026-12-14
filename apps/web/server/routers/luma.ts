/**
 * Luma L1-A — rota `luma.ask` (somente leitura, interruptor desligado por padrão).
 *
 * Entrada: só a pergunta. Empresa, usuário e papel vêm da sessão validada; as leituras passam pelos
 * procedimentos do próprio BFF com o mesmo contexto, e portanto pelas mesmas guardas de papel, pela
 * redação de valores da API (§34), pelo isolamento entre empresas e pelos direitos comerciais.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { createLogger } from "../_core/logger";
import type { TrpcContext } from "../_core/context";
import { askLuma, type LumaLogEvent, type LumaModel } from "../luma/engine";
import { LumaUsageLimiter, readLumaConfig, type LumaConfig } from "../luma/limits";
import { forgeLumaModel } from "../luma/model";
import { normalizeLumaRole, type LumaReader } from "../luma/tools";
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

/** Chave de uso sem dado pessoal em memória: hash do id (ou do token, se a sessão não trouxer id). */
function usageKeyFor(ctx: TrpcContext) {
  const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);
  const user = ctx.user;
  return {
    userKey: hash(`user:${user?.id ?? user?.token ?? "anonymous"}`),
    organizationKey: hash(`org:${user?.organizationId ?? user?.id ?? user?.token ?? "anonymous"}`),
  };
}

const logger = createLogger("luma");

export type LumaRouterDeps = {
  model: LumaModel;
  config: () => LumaConfig;
  reader: (ctx: TrpcContext) => LumaReader;
  now: () => Date;
  log: (event: LumaLogEvent) => void;
};

export function createLumaRouter(deps: LumaRouterDeps) {
  let limiter: LumaUsageLimiter | null = null;
  return router({
    ask: protectedProcedure
      .input(lumaAskInput)
      .output(lumaAskOutput)
      .mutation(async ({ ctx, input }) => {
        const config = deps.config();
        limiter ??= new LumaUsageLimiter(config);
        return askLuma(input.question, {
          config,
          model: deps.model,
          reader: deps.reader(ctx),
          limiter,
          role: normalizeLumaRole(ctx.user?.role),
          usageKey: usageKeyFor(ctx),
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
  now: () => new Date(),
  // Registro de uso e custo, sem o texto da pergunta nem da resposta.
  log: (event) => logger.info("luma.ask", event),
});
