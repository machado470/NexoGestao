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

export type LumaBeginDenial = "user_daily_limit" | "organization_daily_limit" | "busy_user" | "busy_organization";
export type LumaReadsDenial = "question_reads" | "organization_daily_reads" | "question_invalid";

export type LumaNativeUsage = {
  /** Conta a pergunta e abre a concessão de concorrência. Erro = livro fora do ar (falha fechada). */
  begin(): Promise<{ ok: true; questionId: string } | { ok: false; reason: LumaBeginDenial }>;
  /** Reserva leituras da pergunta, antes de ler. */
  reads(questionId: string, count: number): Promise<{ ok: true } | { ok: false; reason: LumaReadsDenial }>;
  /** Encerra a pergunta e libera a concorrência. Falha aqui não muda a resposta (a concessão expira). */
  finish(questionId: string): Promise<void>;
};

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

  constructor(private readonly limits: LumaNativeLimits = LUMA_NATIVE_DEFAULT_LIMITS, private readonly now: () => Date = () => new Date()) {}

  for(organizationKey: string, userKey: string): LumaNativeUsage {
    const owner = `${organizationKey}|${userKey}`;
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
        return { ok: true, questionId };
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
      finish: async (questionId) => {
        const lock = this.userLocks.get(owner);
        if (lock?.questionId === questionId) this.userLocks.delete(owner);
        this.orgInflight.get(organizationKey)?.delete(questionId);
        const ticket = this.tickets.get(questionId);
        if (ticket?.owner === owner) this.tickets.delete(questionId);
      },
    };
  }

  readsToday(organizationKey: string): number {
    return this.counters.get(`${organizationKey}|reads|${this.now().toISOString().slice(0, 10)}`) ?? 0;
  }
}
