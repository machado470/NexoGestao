/**
 * Luma L1-A — interruptor e limites de uso.
 *
 * O chat nasce desligado (`LUMA_CHAT_ENABLED` diferente de "true" = nenhuma chamada ao provedor).
 * Os limites contam perguntas por usuário por dia e tokens por empresa por mês, e são conferidos
 * ANTES de qualquer chamada paga. Ficam em memória do processo: reiniciar o BFF zera a contagem e
 * cada réplica conta sozinha. Isso basta para homologação com o interruptor desligado por padrão;
 * a persistência entra antes de ligar a Luma para clientes (registrado no Plano Mestre, §15).
 */

export type LumaConfig = {
  enabled: boolean;
  maxQuestionsPerUserPerDay: number;
  maxTokensPerOrganizationPerMonth: number;
  /** Teto de tokens de saída por chamada ao modelo. */
  maxOutputTokens: number;
  /** Tempo máximo de cada chamada ao modelo. */
  timeoutMs: number;
};

function positiveInt(raw: string | undefined, fallback: number, max: number): number {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

export function readLumaConfig(env: NodeJS.ProcessEnv = process.env): LumaConfig {
  return {
    enabled: (env.LUMA_CHAT_ENABLED ?? "").trim().toLowerCase() === "true",
    maxQuestionsPerUserPerDay: positiveInt(env.LUMA_MAX_QUESTIONS_PER_USER_PER_DAY, 30, 500),
    maxTokensPerOrganizationPerMonth: positiveInt(env.LUMA_MAX_TOKENS_PER_ORG_PER_MONTH, 200_000, 50_000_000),
    maxOutputTokens: positiveInt(env.LUMA_MAX_OUTPUT_TOKENS, 600, 4_000),
    timeoutMs: positiveInt(env.LUMA_TIMEOUT_MS, 20_000, 60_000),
  };
}

export type LumaUsageKey = { userKey: string; organizationKey: string };

export class LumaUsageLimiter {
  private questions = new Map<string, number>();
  private tokens = new Map<string, number>();

  constructor(private readonly config: Pick<LumaConfig, "maxQuestionsPerUserPerDay" | "maxTokensPerOrganizationPerMonth">) {}

  private dayKey(key: LumaUsageKey, now: Date) {
    return `${key.userKey}|${now.toISOString().slice(0, 10)}`;
  }

  private monthKey(key: LumaUsageKey, now: Date) {
    return `${key.organizationKey}|${now.toISOString().slice(0, 7)}`;
  }

  /**
   * Reserva uma pergunta. Recusa sem reservar quando o usuário chegou ao limite do dia ou a empresa
   * ao teto do mês. A reserva vem antes da chamada, para que pedidos simultâneos não passem do limite.
   */
  reserve(key: LumaUsageKey, now: Date): { ok: true } | { ok: false; reason: "user_daily_limit" | "organization_monthly_limit" } {
    if ((this.tokens.get(this.monthKey(key, now)) ?? 0) >= this.config.maxTokensPerOrganizationPerMonth) {
      return { ok: false, reason: "organization_monthly_limit" };
    }
    const day = this.dayKey(key, now);
    const used = this.questions.get(day) ?? 0;
    if (used >= this.config.maxQuestionsPerUserPerDay) return { ok: false, reason: "user_daily_limit" };
    this.questions.set(day, used + 1);
    return { ok: true };
  }

  recordTokens(key: LumaUsageKey, now: Date, tokens: number) {
    if (!Number.isFinite(tokens) || tokens <= 0) return;
    const month = this.monthKey(key, now);
    this.tokens.set(month, (this.tokens.get(month) ?? 0) + Math.ceil(tokens));
  }

  tokensThisMonth(key: LumaUsageKey, now: Date): number {
    return this.tokens.get(this.monthKey(key, now)) ?? 0;
  }
}
