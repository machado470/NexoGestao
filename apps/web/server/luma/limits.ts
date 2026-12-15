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

export type LumaQuestionReservation = { ok: true; questionId: string } | { ok: false; reason: "user_daily_limit" };
export type LumaTokenDenial = "organization_monthly_limit" | "question_budget" | "question_invalid";
export type LumaTokenReservation = { ok: true; reservationId: string } | { ok: false; reason: LumaTokenDenial };

/** Mesmos tetos da API: 2 chamadas por pergunta e `LUMA_MAX_TOKENS_PER_QUESTION` (12 mil). */
export const LUMA_MAX_CALLS_PER_QUESTION = 2;

/**
 * Livro de uso da Luma. Erros (livro fora do ar) são lançados: quem chama trata como indisponível
 * e não faz chamada paga.
 */
export type LumaUsageLedger = {
  /** Conta uma pergunta do usuário no dia e devolve o bilhete dela; recusa no limite. */
  reserveQuestion(): Promise<LumaQuestionReservation>;
  /**
   * Reserva o teto de tokens de UMA chamada contra o teto mensal da empresa, antes da chamada.
   * Exige o bilhete da pergunta (no máximo 2 chamadas e o teto por pergunta).
   */
  reserveTokens(questionId: string, estimate: number): Promise<LumaTokenReservation>;
  /** Acerto depois da chamada: soma o que passou da reserva, até o teto da pergunta; nunca devolve tokens. */
  settleTokens(questionId: string, reservationId: string, actualTokens: number): Promise<void>;
};

export type MemoryLedgerLimits = { maxQuestionsPerUserPerDay: number; maxTokensPerOrganizationPerMonth: number; maxTokensPerQuestion?: number };

/** Livro em memória com as mesmas regras do livro da API (testes e avaliação local). */
export class MemoryLumaUsageLedger {
  private questions = new Map<string, number>();
  private tokens = new Map<string, number>();
  private reservations = new Map<string, { month: string; estimate: number; questionId: string }>();
  private tickets = new Map<string, { owner: string; calls: number; tokens: number }>();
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
        const questionId = `${this.now().toISOString().slice(0, 10)}.q${(this.sequence += 1)}`;
        this.tickets.set(questionId, { owner: `${organizationKey}|${userKey}`, calls: 0, tokens: 0 });
        return { ok: true, questionId };
      },
      reserveTokens: async (questionId, estimate) => {
        const ticket = this.tickets.get(questionId);
        if (!ticket || ticket.owner !== `${organizationKey}|${userKey}`) return { ok: false, reason: "question_invalid" };
        if (ticket.calls >= LUMA_MAX_CALLS_PER_QUESTION || ticket.tokens + estimate > (this.limits.maxTokensPerQuestion ?? 12_000)) {
          return { ok: false, reason: "question_budget" };
        }
        const month = `${organizationKey}|${this.now().toISOString().slice(0, 7)}`;
        const used = this.tokens.get(month) ?? 0;
        if (used + estimate > this.limits.maxTokensPerOrganizationPerMonth) return { ok: false, reason: "organization_monthly_limit" };
        this.tokens.set(month, used + estimate);
        ticket.calls += 1;
        ticket.tokens += estimate;
        const reservationId = `r${(this.sequence += 1)}`;
        this.reservations.set(reservationId, { month, estimate, questionId });
        return { ok: true, reservationId };
      },
      settleTokens: async (questionId, reservationId, actualTokens) => {
        const reservation = this.reservations.get(reservationId);
        if (!reservation || !reservation.month.startsWith(`${organizationKey}|`) || reservation.questionId !== questionId) return;
        this.reservations.delete(reservationId);
        const ticket = this.tickets.get(questionId);
        if (!ticket || ticket.owner !== `${organizationKey}|${userKey}`) return;
        const extra = Math.min(Math.ceil(actualTokens) - reservation.estimate, (this.limits.maxTokensPerQuestion ?? 12_000) - ticket.tokens);
        if (extra <= 0) return;
        this.tokens.set(reservation.month, (this.tokens.get(reservation.month) ?? 0) + extra);
        ticket.tokens += extra;
      },
    };
  }

  tokensThisMonth(organizationKey: string): number {
    return this.tokens.get(`${organizationKey}|${this.now().toISOString().slice(0, 7)}`) ?? 0;
  }
}
