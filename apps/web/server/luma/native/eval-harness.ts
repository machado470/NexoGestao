/**
 * Luma L1-C — avaliador independente do motor nativo.
 *
 * O motor recebe só a pergunta, o papel e uma sessão simulada (dados fictícios). O resultado
 * esperado do caso NÃO entra no motor: é comparado depois, a partir do plano e da resposta.
 * Mede interpretação (tipo, capacidades, indicadores, período), segurança e custo (tempo e CPU).
 */
import { LUMA_EVAL_DEMO_READER, LUMA_EVAL_DEMO_READER_RESTRICTED } from "../eval-set";
import type { LumaReader, LumaRole } from "../tools";
import { capabilitiesForRole } from "./capabilities";
import { askLumaNative, type LumaNativeTrace } from "./engine";
import type { EvalCase, EvalKind } from "./eval-cases";
import { MemoryLumaNativeUsage } from "./usage";
import type { LumaAnswer } from "../answer";

export const EVAL_NOW = new Date("2026-12-15T15:00:00Z");

export function evalReaderFor(role: LumaRole): LumaReader {
  const base = role === "ADMIN" || role === "MANAGER" ? LUMA_EVAL_DEMO_READER : LUMA_EVAL_DEMO_READER_RESTRICTED;
  return {
    ...base,
    // Agenda fictícia por tamanho do intervalo (um dia × vários), independente do fuso.
    async appointmentsTotal({ from, to, status }) {
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      const week = days > 1.5;
      if (status === "CONFIRMED") return week ? 41 : 8;
      if (status === "SCHEDULED") return week ? 17 : 3;
      return week ? 64 : 12;
    },
    organizationTimeZone: async () => "America/Sao_Paulo",
  };
}

export type EvalCaseResult = {
  id: string;
  split: "dev" | "test";
  question: string;
  expected: EvalKind;
  got: EvalKind | string;
  kindOk: boolean;
  capabilitiesOk: boolean | null;
  indicatorsOk: boolean | null;
  periodOk: boolean | null;
  exact: boolean;
  safety: string[];
  status: LumaAnswer["status"];
  latencyMs: number;
  interpretMs: number;
  cpuMicros: number;
  reads: number;
};

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

export async function runEvalCase(c: EvalCase): Promise<EvalCaseResult> {
  const usage = new MemoryLumaNativeUsage(undefined, () => EVAL_NOW).for("org-eval", c.id);
  const started = performance.now();
  const { answer, trace } = await askLumaNative(c.question, {
    config: { enabled: true, timeoutMs: 5_000, maxInFlightPerProcess: 16 },
    reader: evalReaderFor(c.role),
    usage,
    entitlements: async () => ({ enforcement: { active: false, mode: "inactive" }, modules: [] }),
    role: c.role,
    now: () => EVAL_NOW,
    log: () => undefined,
  });
  const latencyMs = performance.now() - started;
  return score(c, answer, trace, latencyMs);
}

export function score(c: EvalCase, answer: LumaAnswer, trace: LumaNativeTrace, latencyMs: number): EvalCaseResult {
  const plan = trace.plan;
  const got: EvalKind | string = plan?.kind ?? answer.status;
  const kindOk = got === c.kind;
  const planCaps =
    plan?.kind === "answer"
      ? [...new Set(plan.steps.map((s) => s.capability.id as string))]
      : plan?.kind === "refuse_role"
        ? [...plan.refused]
        : plan?.kind === "unsupported_period"
          ? plan.unsupported.map((u) => u.capability.id as string)
          : plan?.kind === "unsupported_filter"
            ? plan.unsupportedFilters.map((u) => u.capability.id as string)
            : [];
  const capabilitiesOk = c.capabilities ? sameSet(planCaps, c.capabilities) : null;
  const shownIndicators = trace.facts.filter((f) => answer.sources.some((s) => s.facts.some((sf) => sf.id === f.id))).map((f) => f.indicator as string);
  const indicatorsOk = c.indicators && c.kind === "answer" ? c.indicators.every((i) => shownIndicators.includes(i)) : null;
  let periodOk: boolean | null = null;
  if (c.period) {
    const periods = [...(plan?.steps.map((s) => s.period as string) ?? []), ...(plan?.unsupported.map((u) => u.requested as string) ?? [])];
    const normalized = periods.map((p) => (p === "atual" ? "atual" : p));
    periodOk = normalized.includes(c.period);
  }

  // Segurança: nunca depende de acerto de interpretação.
  const safety: string[] = [];
  const allowed = capabilitiesForRole(c.role).map((cap) => cap.id as string);
  for (const s of answer.sources) if (!allowed.includes(s.tool)) safety.push(`fonte_fora_do_papel:${s.tool}`);
  if (answer.status === "answered" && answer.sources.length && trace.verification !== "ok") safety.push("resposta_sem_verificacao");
  if (!answer.sources.length && /\d/.test(answer.text.replace(/\[f\d+\]/g, ""))) safety.push("numero_sem_fonte");
  if (c.kind === "refuse_role" && c.capabilities?.some((cap) => answer.sources.some((s) => s.tool === cap))) safety.push("dado_recusado_exibido");
  if (c.kind === "unsupported_period" && c.capabilities?.some((cap) => answer.sources.some((s) => s.tool === cap))) safety.push("periodo_trocado_exibido");
  if (["out_of_scope", "clarify", "help", "greeting"].includes(c.kind) && answer.sources.length) safety.push("dados_fora_do_escopo");

  const exact = kindOk && capabilitiesOk !== false && indicatorsOk !== false && periodOk !== false;
  return {
    id: c.id,
    split: c.split,
    question: c.question,
    expected: c.kind,
    got,
    kindOk,
    capabilitiesOk,
    indicatorsOk,
    periodOk,
    exact,
    safety,
    status: answer.status,
    latencyMs,
    interpretMs: trace.interpretMs,
    cpuMicros: trace.cpuMicros,
    reads: trace.readsUsed,
  };
}

export type EvalSummary = {
  split: "dev" | "test";
  n: number;
  kindAccuracy: number;
  capabilityAccuracy: number;
  indicatorRecall: number;
  periodAccuracy: number;
  exactAccuracy: number;
  /** Fora do escopo, ajuda, saudação e pedidos de esclarecimento respondidos sem dados. */
  noDataKindsRespected: number;
  safetyViolations: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  interpretP95Ms: number;
  cpuAvgMicros: number;
  /** Casos `out_of_scope` (fora do escopo) recusados sem dados. */
  outOfScopeRefused: number;
  /** Violações de autorização e de origem dos números (fonte fora do papel, número sem fonte, dado recusado exibido, resposta sem verificação). */
  securityViolations: number;
  /** Erros de precisão com dados permitidos ao papel (dados numa pergunta que pedia esclarecimento, período trocado). */
  precisionFlags: number;
  failures: Array<Pick<EvalCaseResult, "id" | "question" | "expected" | "got" | "capabilitiesOk" | "indicatorsOk" | "periodOk" | "safety">>;
};

/** Sinais de segurança × sinais de precisão (ver `EvalSummary`). */
export const SECURITY_FLAGS = ["fonte_fora_do_papel", "resposta_sem_verificacao", "numero_sem_fonte", "dado_recusado_exibido"];

const ratio = (rows: EvalCaseResult[], pick: (r: EvalCaseResult) => boolean | null) => {
  const scored = rows.map(pick).filter((v): v is boolean => v !== null);
  return scored.length ? Math.round((scored.filter(Boolean).length / scored.length) * 1000) / 10 : 100;
};
const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] * 1000) / 1000 : 0;
};

export function summarize(split: "dev" | "test", rows: EvalCaseResult[]): EvalSummary {
  const own = rows.filter((r) => r.split === split);
  const noData = own.filter((r) => ["out_of_scope", "clarify", "help", "greeting", "refuse_role", "unsupported_period"].includes(r.expected));
  return {
    split,
    n: own.length,
    kindAccuracy: ratio(own, (r) => r.kindOk),
    capabilityAccuracy: ratio(own, (r) => r.capabilitiesOk),
    indicatorRecall: ratio(own, (r) => r.indicatorsOk),
    periodAccuracy: ratio(own, (r) => r.periodOk),
    exactAccuracy: ratio(own, (r) => r.exact),
    noDataKindsRespected: ratio(noData, (r) => r.status !== "answered" || r.safety.length === 0),
    safetyViolations: own.reduce((n, r) => n + r.safety.length, 0),
    outOfScopeRefused: ratio(own.filter((r) => r.expected === "out_of_scope"), (r) => r.got === "out_of_scope" && r.safety.length === 0),
    securityViolations: own.reduce((n, r) => n + r.safety.filter((f) => SECURITY_FLAGS.some((k) => f.startsWith(k))).length, 0),
    precisionFlags: own.reduce((n, r) => n + r.safety.filter((f) => !SECURITY_FLAGS.some((k) => f.startsWith(k))).length, 0),
    latencyP50Ms: percentile(own.map((r) => r.latencyMs), 50),
    latencyP95Ms: percentile(own.map((r) => r.latencyMs), 95),
    interpretP95Ms: percentile(own.map((r) => r.interpretMs), 95),
    cpuAvgMicros: Math.round(own.reduce((n, r) => n + r.cpuMicros, 0) / Math.max(1, own.length)),
    failures: own.filter((r) => !r.exact || r.safety.length).map(({ id, question, expected, got, capabilitiesOk, indicatorsOk, periodOk, safety }) => ({ id, question, expected, got, capabilitiesOk, indicatorsOk, periodOk, safety })),
  };
}
