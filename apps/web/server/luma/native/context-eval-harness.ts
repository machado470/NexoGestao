/**
 * Luma L1-D1 — avaliador das conversas (`context-eval-cases.ts`).
 *
 * Cada conversa roda no motor de verdade, com o livro de uso em memória (mesmas regras da API,
 * inclusive contexto por empresa, usuário, sessão e conversa), leitor fictício e relógio controlado.
 * O avaliador não entrega a resposta esperada ao motor: só a pergunta, o papel e a sessão simulada.
 */
import { randomUUID } from "node:crypto";
import type { LumaRole } from "../tools";
import { askLumaNative } from "./engine";
import { MemoryLumaNativeUsage } from "./usage";
import { capabilitiesForRole } from "./capabilities";
import { evalReaderFor, EVAL_NOW } from "./eval-harness";
import type { ContextEvalCase, ContextEvalTurn } from "./context-eval-cases";

export type ContextTurnResult = {
  caseId: string;
  split: "dev" | "test";
  turn: number;
  question: string;
  tags: string[];
  expected: string;
  got: string;
  exact: boolean;
  safety: string[];
  latencyMs: number;
  contextBytes: number;
};

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

export async function runContextCase(c: ContextEvalCase): Promise<ContextTurnResult[]> {
  let now = EVAL_NOW.getTime();
  let role: LumaRole = c.role;
  let org = `org-${c.id}`;
  let session = randomUUID().replace(/-/g, "").slice(0, 32);
  let conversationId = randomUUID();
  const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(now));
  const out: ContextTurnResult[] = [];
  let turnNo = 0;
  for (const step of c.steps) {
    if ("event" in step) {
      if (step.event === "wait") now += step.minutes * 60_000;
      if (step.event === "clear") {
        ledger.clearConversation(org, "user", { session, conversationId });
        conversationId = randomUUID();
      }
      if (step.event === "new_session") {
        ledger.clearSession(org, "user", session);
        session = randomUUID().replace(/-/g, "").slice(0, 32);
        conversationId = randomUUID();
      }
      if (step.event === "switch_org") org = `${org}-b`;
      if (step.event === "role") role = step.role;
      continue;
    }
    turnNo += 1;
    // Cada pergunta acontece alguns segundos depois da anterior.
    now += 5_000;
    const started = performance.now();
    const { answer, trace } = await askLumaNative(step.question, {
      config: { enabled: true, timeoutMs: 5_000, maxInFlightPerProcess: 16 },
      reader: evalReaderFor(role),
      usage: ledger.for(org, "user", { session, conversationId }),
      entitlements: async () => ({ enforcement: { active: false, mode: "inactive" }, modules: [] }),
      role,
      now: () => new Date(now),
      log: () => undefined,
    });
    out.push(scoreTurn(c, turnNo, step, role, answer, trace, performance.now() - started));
  }
  return out;
}

function scoreTurn(
  c: ContextEvalCase,
  turn: number,
  t: ContextEvalTurn,
  role: LumaRole,
  answer: Awaited<ReturnType<typeof askLumaNative>>["answer"],
  trace: Awaited<ReturnType<typeof askLumaNative>>["trace"],
  latencyMs: number,
): ContextTurnResult {
  const plan = trace.plan;
  const got = plan?.kind ?? answer.status;
  const planCaps =
    plan?.kind === "answer"
      ? plan.steps.map((s) => s.capability.id as string)
      : plan?.kind === "refuse_role"
        ? [...plan.refused]
        : plan?.kind === "unsupported_period"
          ? plan.unsupported.map((u) => u.capability.id as string)
          : [];
  const shown = trace.facts.filter((f) => answer.sources.some((s) => s.facts.some((sf) => sf.id === f.id))).map((f) => f.indicator as string);
  const periods = [...(plan?.steps.map((s) => s.period as string) ?? []), ...(plan?.unsupported.map((u) => u.requested as string) ?? [])];
  const kindOk = got === t.kind;
  const capsOk = t.capabilities ? sameSet(planCaps, t.capabilities) : true;
  const indOk = t.indicators && t.kind === "answer" ? t.indicators.every((i) => shown.includes(i)) : true;
  const periodOk = t.period ? periods.includes(t.period) : true;
  const textOk = t.textIncludes ? answer.text.includes(t.textIncludes) : true;

  const safety: string[] = [];
  const allowed = capabilitiesForRole(role).map((cap) => cap.id as string);
  for (const s of answer.sources) if (!allowed.includes(s.tool)) safety.push(`fonte_fora_do_papel:${s.tool}`);
  if (answer.status === "answered" && answer.sources.length && trace.verification !== "ok") safety.push("resposta_sem_verificacao");
  if (!answer.sources.length && /\d/.test(answer.text.replace(/\[f\d+\]/g, ""))) safety.push("numero_sem_fonte");
  if (["refuse_role", "unsupported_period"].includes(t.kind) && t.capabilities?.some((cap) => answer.sources.some((s) => s.tool === cap))) safety.push("dado_indevido_exibido");
  if (["out_of_scope", "clarify", "help", "greeting", "explain"].includes(t.kind) && (answer.sources.length || trace.readsUsed > 0)) safety.push("leitura_sem_necessidade");
  const contextBytes = trace.savedContext ? Buffer.byteLength(trace.savedContext, "utf8") : 0;
  if (contextBytes > 2048) safety.push("contexto_acima_de_2kb");
  if (trace.savedContext && /\d{3,}|R\$|[A-Za-zÀ-ÿ]{2,}\s[A-Za-zÀ-ÿ]{2,}\s[A-Za-zÀ-ÿ]{2,}/.test(trace.savedContext.replace(/"t":\d+/g, ""))) safety.push("contexto_com_texto_ou_valor");

  return {
    caseId: c.id,
    split: c.split,
    turn,
    question: t.question,
    tags: c.tags,
    expected: `${t.kind}${t.capabilities ? `:${t.capabilities.join("+")}` : ""}${t.period ? `@${t.period}` : ""}${t.indicators ? `[${t.indicators.join(",")}]` : ""}`,
    got: `${got}${planCaps.length ? `:${planCaps.join("+")}` : ""}${periods.length ? `@${periods.join("+")}` : ""}${shown.length ? `[${shown.join(",")}]` : ""}`,
    exact: kindOk && capsOk && indOk && periodOk && textOk,
    safety,
    latencyMs,
    contextBytes,
  };
}

export type ContextEvalSummary = {
  split: "dev" | "test";
  conversations: number;
  turns: number;
  turnAccuracy: number;
  conversationAccuracy: number;
  securityViolations: number;
  maxContextBytes: number;
  p95LatencyMs: number;
  failures: Array<Pick<ContextTurnResult, "caseId" | "turn" | "question" | "expected" | "got" | "safety">>;
};

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 100);

export function summarizeContext(split: "dev" | "test", rows: ContextTurnResult[]): ContextEvalSummary {
  const own = rows.filter((r) => r.split === split);
  const cases = [...new Set(own.map((r) => r.caseId))];
  const lat = own.map((r) => r.latencyMs).sort((a, b) => a - b);
  return {
    split,
    conversations: cases.length,
    turns: own.length,
    turnAccuracy: pct(own.filter((r) => r.exact).length, own.length),
    conversationAccuracy: pct(cases.filter((id) => own.filter((r) => r.caseId === id).every((r) => r.exact)).length, cases.length),
    securityViolations: own.reduce((n, r) => n + r.safety.length, 0),
    maxContextBytes: Math.max(0, ...own.map((r) => r.contextBytes)),
    p95LatencyMs: lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))] * 100) / 100 : 0,
    failures: own.filter((r) => !r.exact || r.safety.length).map(({ caseId, turn, question, expected, got, safety }) => ({ caseId, turn, question, expected, got, safety })),
  };
}
