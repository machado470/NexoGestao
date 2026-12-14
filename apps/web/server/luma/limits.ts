/**
 * Luma — interruptor, tetos por chamada e livro de uso.
 *
 * L1-A guardava os limites em memória do BFF. No L1-B o livro de uso passa a ser da API
 * (`/luma/usage/*`), compartilhado entre réplicas pelo Redis que já atende às filas e ao rate limit
 * (`LUMA_USAGE_STORAGE=redis`). A API tira empresa e usuário da sessão e decide os limites; o BFF só
 * pede reservas. Em produção, sem Redis a API recusa as reservas e a Luma fica indisponível.
 *
 * `MemoryLumaUsageLedger` reproduz as regras do livro da API e só é usado em testes e na avaliação
 * local (`scripts/luma-eval.ts`).
 */

export type LumaConfig = {
  enabled: boolean;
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
    maxOutputTokens: positiveInt(env.LUMA_MAX_OUTPUT_TOKENS, 600, 4_000),
    timeoutMs: positiveInt(env.LUMA_TIMEOUT_MS, 20_000, 60_000),
  };
}

export type LumaQuestionReservation = { ok: true } | { ok: false; reason: "user_daily_limit" };
export type LumaTokenReservation = { ok: true; reservationId: string } | { ok: false; reason: "organization_monthly_limit" };

/**
 * Livro de uso da Luma. Erros (livro fora do ar) são lançados: quem chama trata como indisponível
 * e não faz chamada paga.
 */
export type LumaUsageLedger = {
  /** Conta uma pergunta do usuário no dia; recusa no limite. */
  reserveQuestion(): Promise<LumaQuestionReservation>;
  /** Reserva o teto de tokens de UMA chamada contra o teto mensal da empresa, antes da chamada. */
  reserveTokens(estimate: number): Promise<LumaTokenReservation>;
  /** Acerto depois da chamada: soma o que passou da reserva; nunca devolve tokens. */
  settleTokens(reservationId: string, actualTokens: number): Promise<void>;
};

export type MemoryLedgerLimits = { maxQuestionsPerUserPerDay: number; maxTokensPerOrganizationPerMonth: number };

/** Livro em memória com as mesmas regras do livro da API (testes e avaliação local). */
export class MemoryLumaUsageLedger {
  private questions = new Map<string, number>();
  private tokens = new Map<string, number>();
  private reservations = new Map<string, { month: string; estimate: number }>();
  private sequence = 0;

  constructor(private readonly limits: MemoryLedgerLimits, private readonly now: () => Date = () => new Date()) {}

  /** Visão de um usuário de uma empresa, como a API faria a partir da sessão. */
  for(organizationKey: string, userKey: string): LumaUsageLedger {
    return {
      reserveQuestion: async () => {
        const day = `${organizationKey}|${userKey}|${this.now().toISOString().slice(0, 10)}`;
        const used = this.questions.get(day) ?? 0;
        if (used >= this.limits.maxQuestionsPerUserPerDay) return { ok: false, reason: "user_daily_limit" };
        this.questions.set(day, used + 1);
        return { ok: true };
      },
      reserveTokens: async (estimate) => {
        const month = `${organizationKey}|${this.now().toISOString().slice(0, 7)}`;
        const used = this.tokens.get(month) ?? 0;
        if (used + estimate > this.limits.maxTokensPerOrganizationPerMonth) return { ok: false, reason: "organization_monthly_limit" };
        this.tokens.set(month, used + estimate);
        const reservationId = `r${(this.sequence += 1)}`;
        this.reservations.set(reservationId, { month, estimate });
        return { ok: true, reservationId };
      },
      settleTokens: async (reservationId, actualTokens) => {
        const reservation = this.reservations.get(reservationId);
        this.reservations.delete(reservationId);
        if (!reservation || !reservation.month.startsWith(`${organizationKey}|`)) return;
        const extra = Math.ceil(actualTokens) - reservation.estimate;
        if (extra > 0) this.tokens.set(reservation.month, (this.tokens.get(reservation.month) ?? 0) + extra);
      },
    };
  }

  tokensThisMonth(organizationKey: string): number {
    return this.tokens.get(`${organizationKey}|${this.now().toISOString().slice(0, 7)}`) ?? 0;
  }
}
