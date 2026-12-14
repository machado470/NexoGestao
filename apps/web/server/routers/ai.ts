import { z } from "zod";
import { router, protectedProcedure } from "../_core/trpc";

/**
 * AI Router legado — DESATIVADO (Luma L1-A, Plano Mestre §15).
 *
 * As rotas `analyze`, `suggestAction` e `generateReport` aceitavam prompt e dados livres vindos do
 * navegador e chamavam o provedor de IA sem limite de uso, de custo ou de escopo. Nenhuma tela as usa.
 *
 * Desativação controlada, sem exclusão imediata: os nomes e as entradas continuam aceitos, para não
 * quebrar nenhum cliente antigo, mas as rotas respondem sempre "desativado", sem chamar o provedor,
 * sem custo e sem chamada externa. Este arquivo não importa o cliente de IA (teste de auditoria em
 * `luma/legacy-ai-disabled.test.ts`). A remoção definitiva fica para depois da validação da Luma.
 *
 * O caminho oficial de IA é `luma.ask` (somente leitura, com fontes, limites e interruptor).
 */
export const LEGACY_AI_DISABLED_MESSAGE =
  "Recurso de IA desativado. Use a Luma, a assistente oficial do NexoGestão.";

export const aiRouter = router({
  analyze: protectedProcedure
    .input(z.object({ prompt: z.string().min(1).max(4000), data: z.record(z.string(), z.unknown()).optional() }))
    .mutation(() => ({
      ok: false as const,
      disabled: true as const,
      data: { analysis: LEGACY_AI_DISABLED_MESSAGE, prompt: "" },
    })),

  suggestAction: protectedProcedure
    .input(
      z.object({
        customerId: z.string(),
        customerName: z.string(),
        riskScore: z.number().min(0).max(100),
        issues: z.array(z.string()).optional(),
      })
    )
    .mutation(({ input }) => ({
      ok: false as const,
      disabled: true as const,
      data: { customerId: input.customerId, suggestions: LEGACY_AI_DISABLED_MESSAGE },
    })),

  generateReport: protectedProcedure
    .input(
      z.object({
        period: z.string().max(100).optional().default("mês atual"),
        metrics: z.record(z.string(), z.unknown()),
      })
    )
    .mutation(({ input }) => ({
      ok: false as const,
      disabled: true as const,
      data: { period: input.period, report: LEGACY_AI_DISABLED_MESSAGE },
    })),
});
