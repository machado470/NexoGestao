/**
 * Luma Native — controle de consumo (L1-C).
 *
 * Sem modelo externo não há tokens a contar. O custo real passa a ser: perguntas, leituras na API e
 * tempo de CPU do BFF. O livro de uso continua na API (autoridade, Redis compartilhado entre réplicas,
 * falha fechada) e agora conta:
 * - perguntas por usuário por dia (o mesmo limite da L1-B) e por empresa por dia;
 * - concorrência: no máximo UMA pergunta em andamento por usuário e N por empresa, com concessão
 *   (lease) que expira sozinha se o BFF cair;
 * - leituras por pergunta e por empresa por dia, reservadas ANTES de ler.
 * As rotas de tokens da L1-B ficam desativadas na API (410), sem exclusão.
 *
 * No BFF, um limite por processo protege a CPU (`LUMA_MAX_INFLIGHT_PER_PROCESS`), e cada pergunta tem
 * prazo total (`LUMA_TIMEOUT_MS`).
 */

export type LumaBeginDenial = "user_daily_limit" | "organization_daily_limit" | "busy_user" | "busy_organization" | "busy_global" | "ingress_cancelled" | "api_pressure";
export type LumaReadsDenial = "question_reads" | "organization_daily_reads" | "question_invalid";
/** P2.5-A — leituras de controle que a API devolve na própria reserva (já contadas em `count`). */
export type LumaReadsInclude = "entitlements" | "timeZone";
export type LumaReadsGrant = {
  ok: true;
  /** undefined = não veio (API anterior ou não pedido); null = falhou (falha fechada). */
  entitlements?: { enforcement: { active: boolean; mode: "inactive" | "shadow" | "enforce" }; modules: Array<{ id: string; allowed: boolean }> } | null;
  timeZone?: string | null;
};

export type LumaNativeUsage = {
  /**
   * Conta a pergunta e abre a concessão de concorrência. Erro = livro fora do ar (falha fechada).
   * L1-D1: devolve também o contexto guardado da conversa (texto opaco ou null).
   */
  begin(): Promise<{ ok: true; questionId: string; context?: string | null; lab?: boolean } | { ok: false; reason: LumaBeginDenial }>;
  /** Reserva leituras da pergunta, antes de ler. */
  reads(questionId: string, count: number, include?: LumaReadsInclude[]): Promise<LumaReadsGrant | { ok: false; reason: LumaReadsDenial }>;
  /**
   * Encerra a pergunta e libera a concorrência. Falha aqui não muda a resposta (a concessão expira).
   * L1-D1: `context` guarda o novo contexto, só se a pergunta ainda estava viva e a conversa não foi limpa.
   */
  finish(questionId: string, context?: string): Promise<void>;
};

/** L1-D1 — validade do contexto e limite de conversas por sessão (iguais aos da API). */
export const LUMA_CONTEXT_STORE_TTL_MS = 15 * 60 * 1000;
export const LUMA_CONTEXT_STORE_MAX_CONVERSATIONS = 8;

export type LumaNativeLimits = {
  maxQuestionsPerUserPerDay: number;
  maxQuestionsPerOrganizationPerDay: number;
  maxReadsPerQuestion: number;
  maxReadsPerOrganizationPerDay: number;
  maxConcurrentPerOrganization: number;
  leaseMs: number;
};

export const LUMA_NATIVE_DEFAULT_LIMITS: LumaNativeLimits = {
  maxQuestionsPerUserPerDay: 30,
  maxQuestionsPerOrganizationPerDay: 600,
  maxReadsPerQuestion: 8,
  maxReadsPerOrganizationPerDay: 5_000,
  maxConcurrentPerOrganization: 4,
  leaseMs: 30_000,
};

/** Mesmas regras do livro da API, em memória (testes e avaliação local). */
export class MemoryLumaNativeUsage {
  private counters = new Map<string, number>();
  private userLocks = new Map<string, { questionId: string; until: number }>();
  private orgInflight = new Map<string, Map<string, number>>();
  private tickets = new Map<string, { owner: string; reads: number; until: number }>();
  private sequence = 0;
  /** L1-D1: contextos por sessão (empresa|usuário|sessão) → conversa → contexto ("!" = limpa). */
  private contexts = new Map<string, { fields: Map<string, string>; expiresAt: number }>();

  constructor(private readonly limits: LumaNativeLimits = LUMA_NATIVE_DEFAULT_LIMITS, private readonly now: () => Date = () => new Date()) {}

  /** Mesmo livro, com a conversa (sessão + id da conversa) cujo contexto é lido e guardado. */
  for(organizationKey: string, userKey: string, conversation?: { session: string; conversationId: string }): LumaNativeUsage {
    const owner = `${organizationKey}|${userKey}`;
    const contextKey = conversation ? `${owner}|${conversation.session}` : null;
    const contexts = () => {
      if (!contextKey) return null;
      const t = this.now().getTime();
      let entry = this.contexts.get(contextKey);
      if (!entry || entry.expiresAt <= t) {
        entry = { fields: new Map(), expiresAt: t + LUMA_CONTEXT_STORE_TTL_MS };
        this.contexts.set(contextKey, entry);
      }
      return entry;
    };
    return {
      begin: async () => {
        const t = this.now().getTime();
        const day = this.now().toISOString().slice(0, 10);
        const lock = this.userLocks.get(owner);
        if (lock && lock.until > t) return { ok: false, reason: "busy_user" };
        const inflight = this.orgInflight.get(organizationKey) ?? new Map<string, number>();
        for (const [id, until] of inflight) if (until <= t) inflight.delete(id);
        if (inflight.size >= this.limits.maxConcurrentPerOrganization) return { ok: false, reason: "busy_organization" };
        const userDay = `${owner}|${day}`;
        const orgDay = `${organizationKey}|${day}`;
        if ((this.counters.get(userDay) ?? 0) >= this.limits.maxQuestionsPerUserPerDay) return { ok: false, reason: "user_daily_limit" };
        if ((this.counters.get(orgDay) ?? 0) >= this.limits.maxQuestionsPerOrganizationPerDay) return { ok: false, reason: "organization_daily_limit" };
        this.counters.set(userDay, (this.counters.get(userDay) ?? 0) + 1);
        this.counters.set(orgDay, (this.counters.get(orgDay) ?? 0) + 1);
        const questionId = `${day}.n${(this.sequence += 1)}`;
        this.userLocks.set(owner, { questionId, until: t + this.limits.leaseMs });
        inflight.set(questionId, t + this.limits.leaseMs);
        this.orgInflight.set(organizationKey, inflight);
        this.tickets.set(questionId, { owner, reads: 0, until: t + this.limits.leaseMs });
        if (!conversation) return { ok: true, questionId };
        const stored = contexts()?.fields.get(conversation.conversationId) ?? null;
        return { ok: true, questionId, context: stored && stored !== "!" ? stored : null };
      },
      reads: async (questionId, count) => {
        const ticket = this.tickets.get(questionId);
        if (!ticket || ticket.owner !== owner || ticket.until <= this.now().getTime()) return { ok: false, reason: "question_invalid" };
        if (ticket.reads + count > this.limits.maxReadsPerQuestion) return { ok: false, reason: "question_reads" };
        const orgReads = `${organizationKey}|reads|${this.now().toISOString().slice(0, 10)}`;
        if ((this.counters.get(orgReads) ?? 0) + count > this.limits.maxReadsPerOrganizationPerDay) return { ok: false, reason: "organization_daily_reads" };
        this.counters.set(orgReads, (this.counters.get(orgReads) ?? 0) + count);
        ticket.reads += count;
        return { ok: true };
      },
      finish: async (questionId, context) => {
        const lock = this.userLocks.get(owner);
        if (lock?.questionId === questionId) this.userLocks.delete(owner);
        this.orgInflight.get(organizationKey)?.delete(questionId);
        const ticket = this.tickets.get(questionId);
        const live = ticket?.owner === owner && ticket.until > this.now().getTime();
        if (ticket?.owner === owner) this.tickets.delete(questionId);
        if (context === undefined || !conversation || !live) return;
        const entry = contexts();
        if (!entry || Buffer.byteLength(context, "utf8") > 2048) return;
        const current = entry.fields.get(conversation.conversationId);
        if (current === "!") return;
        if (current === undefined && entry.fields.size >= LUMA_CONTEXT_STORE_MAX_CONVERSATIONS) return;
        entry.fields.set(conversation.conversationId, context);
        entry.expiresAt = this.now().getTime() + LUMA_CONTEXT_STORE_TTL_MS;
      },
    };
  }

  /** "Limpar conversa" (marca "!": respostas atrasadas não recriam o contexto). */
  clearConversation(organizationKey: string, userKey: string, conversation: { session: string; conversationId: string }): void {
    const key = `${organizationKey}|${userKey}|${conversation.session}`;
    const t = this.now().getTime();
    const entry = this.contexts.get(key) && (this.contexts.get(key)?.expiresAt ?? 0) > t ? this.contexts.get(key)! : { fields: new Map<string, string>(), expiresAt: 0 };
    entry.fields.set(conversation.conversationId, "!");
    entry.expiresAt = t + LUMA_CONTEXT_STORE_TTL_MS;
    this.contexts.set(key, entry);
  }

  /** Saída do app: apaga as conversas da sessão. */
  clearSession(organizationKey: string, userKey: string, session: string): void {
    this.contexts.delete(`${organizationKey}|${userKey}|${session}`);
  }

  readsToday(organizationKey: string): number {
    return this.counters.get(`${organizationKey}|reads|${this.now().toISOString().slice(0, 10)}`) ?? 0;
  }
}
