/**
 * Luma Native — fluxo de uma pergunta (L1-C). Sem modelo, sem chamada externa de IA, sem fallback pago.
 *
 * 1. Interruptor e papel. Limite por processo (CPU do BFF).
 * 2. Livro de uso na API: pergunta do dia, concorrência (usuário e empresa). Livro fora do ar → indisponível.
 * 3. Luma Language + Reasoning: interpretação e plano (só capacidades do catálogo permitidas ao papel).
 * 4. Leituras reservadas ANTES de ler (pior caso do catálogo + leituras de controle).
 * 5. Direitos comerciais por módulo de cada fato (achado nº 11) e fuso da organização (agenda).
 * 6. Ferramentas oficiais, com a sessão de quem pergunta, prazo total e leituras repetidas reaproveitadas.
 * 7. Redação por modelos de frase e verificação semântica; se a verificação falhar, só os fatos.
 *
 * O texto da pergunta nunca muda empresa, papel, ferramentas ou limites.
 */
import type { LumaAnswer, LumaAnswerSource, LumaAnswerStatus } from "../answer";
import { factsAsText, formatFactValue, type LumaFact, type LumaToolName } from "../facts";
import { isBalance, runTool, type LumaReader, type LumaRole, type LumaToolArgs, type LumaToolFailure } from "../tools";
import { focusOf, nativeLumaBrain, type LumaBrain, type LumaStepResult } from "./brain";
import { capabilitiesForRole } from "./capabilities";
import { commercialView, type LumaCommercialView, type LumaEntitlements } from "./commercial";
import { readsFor, type LumaPlan, type LumaPlanKind, type LumaPlanStep } from "./plan";
import {
  CONTRADICTION_PREFIX,
  NO_REFERENCE_TEXT,
  conversationSignals,
  explainText,
  parseContext,
  rememberTurn,
  resolveWithContext,
  revalidateContext,
  serializeContext,
  stripLeadingNo,
  turnFromPlan,
  type LumaContextResolution,
  type LumaContextTurn,
} from "./context";
import type { LumaNativeUsage, LumaReadsGrant, LumaReadsInclude } from "./usage";
import { LumaGuardian, readLumaGuardianConfig, type LumaAdmissionRefusal } from "./guardian";
import { runWithAbortSignal } from "../../_core/abortScope";
import type { LumaIndicatorId } from "./types";

export type LumaNativeConfig = {
  enabled: boolean;
  /** Prazo total de uma pergunta (leituras incluídas). */
  timeoutMs: number;
  /** Perguntas simultâneas por processo do BFF (proteção de CPU). */
  maxInFlightPerProcess: number;
};

export type LumaNativeLogEvent = {
  event: "luma.ask";
  engine: "native";
  brain: string;
  outcome: LumaAnswerStatus;
  plan: LumaPlanKind | null;
  role: LumaRole | null;
  capabilities: LumaToolName[];
  periods: string[];
  refused: LumaToolName[];
  unsupported: LumaToolName[];
  failures: Array<{ tool: LumaToolName; reason: LumaToolFailure }>;
  verification?: "ok" | string;
  commercial?: { mode: LumaCommercialView["mode"]; wouldBlock: string[]; blocked: string[] };
  readsReserved: number;
  readsUsed: number;
  corrections: number;
  /** L1-D1.1: recusa na admissão (pressão do processo ou disjuntor) e estado do disjuntor. */
  admission?: LumaAdmissionRefusal;
  breaker?: "closed" | "open" | "half_open";
  /** L1-D1.1: leituras evitadas por reaproveitamento dentro da pergunta. */
  readsDeduplicated?: number;
  /** L1-D1.1: capacidades desligadas em emergência que a pergunta pediu. */
  disabled?: string[];
  /** L1-D1: como a pergunta usou a conversa (sem conteúdo). */
  context?: LumaContextResolution["mode"] | "none";
  /** L1-D1: turnos lembrados antes da pergunta. */
  contextTurns?: number;
  interpretMs: number;
  cpuMicros: number;
  latencyMs: number;
};

/** Rastro da decisão (avaliação e testes). Nunca sai na resposta ao navegador. */
export type LumaNativeTrace = {
  plan: LumaPlan | null;
  facts: LumaFact[];
  verification: "ok" | string | null;
  readsReserved: number;
  readsUsed: number;
  interpretMs: number;
  cpuMicros: number;
  /** L1-D1: modo de uso da conversa e o contexto guardado ao fim (texto opaco, sem valores). */
  contextMode: LumaContextResolution["mode"] | "none";
  savedContext: string | null;
  /** §15.9: a API marcou a pergunta como de testador (registrar no Laboratório). */
  lab?: boolean;
};

export type LumaNativeDeps = {
  /** L1-D1.1: guardião de recursos (padrão: o do processo). */
  guardian?: LumaGuardian;
  config: LumaNativeConfig;
  reader: LumaReader;
  usage: LumaNativeUsage;
  /** Direitos comerciais da organização (`billing.entitlements`). */
  entitlements: () => Promise<LumaEntitlements>;
  role: LumaRole | null;
  now: () => Date;
  log: (event: LumaNativeLogEvent) => void;
  brain?: LumaBrain;
};

export const LUMA_MESSAGES = {
  disabled: "A Luma ainda não está disponível. O chat está em preparação.",
  noTools: "A Luma ainda não tem consultas liberadas para o seu perfil.",
  userLimit: "Você chegou ao limite de perguntas à Luma por hoje. Tente novamente amanhã.",
  organizationLimit: "A empresa chegou ao limite diário de perguntas à Luma.",
  busyUser: "Ainda estou respondendo a sua pergunta anterior. Aguarde um instante.",
  busyOrganization: "Muitas perguntas à Luma ao mesmo tempo na empresa. Tente de novo em alguns segundos.",
  readsLimit: "A empresa chegou ao limite diário de consultas da Luma.",
  unavailable: "A Luma está indisponível no momento. Tente novamente em alguns instantes.",
  /** L1-D1.1: o sistema está ocupado; a operação principal tem prioridade. */
  saturated: "A Luma pausou por alguns instantes para não atrasar o sistema. Tente novamente em seguida.",
  unverified: "Não consegui montar uma resposta conferida. Estes são os números da fonte:",
} as const;

/** Leituras de controle: direitos comerciais (se algum fato não é do Core) e fuso (agenda). */
/** Leituras reservadas por pergunta (definidas no plano, que também respeita o orçamento). */
export { readsFor };

/** Leitor com memória por pergunta: "painel" lido uma vez serve resumo, ordens e recebimentos. */
export function memoizedReader(
  reader: LumaReader,
  track: <T>(read: Promise<T>) => Promise<T> = (read) => read,
  includeReceipts = false,
): { reader: LumaReader; used: () => number; hits: () => number; errorCodes: () => string[] } {
  const cache = new Map<string, Promise<unknown>>();
  let used = 0;
  let hits = 0;
  const errors: string[] = [];
  const once = <T>(key: string, run: () => Promise<T>): Promise<T> => {
    let hit = cache.get(key) as Promise<T> | undefined;
    if (!hit) {
      used += 1;
      // L1-D1.1: a leitura é acompanhada até terminar de fato (o guardião conta as órfãs).
      hit = track(
        run().catch((error: unknown) => {
          // Só o código (ex.: TOO_MANY_REQUESTS), para o disjuntor separar limite do usuário de pane.
          const code = (error as { code?: unknown })?.code;
          errors.push(typeof code === "string" ? code : "error");
          throw error;
        }),
      );
      cache.set(key, hit);
    } else {
      hits += 1;
    }
    return hit;
  };
  return {
    used: () => used,
    hits: () => hits,
    errorCodes: () => [...errors],
    reader: {
      operationalCounts: !includeReceipts && reader.operationalCounts
        ? () => once("operations", () => reader.operationalCounts!())
        : undefined,
      dashboardKpis: () => once("kpis", () => reader.dashboardKpis()),
      openBalances: () => once("balances", () => reader.openBalances()),
      appointmentCounts: reader.appointmentCounts
        ? (query) => once(`counts:${JSON.stringify(query)}`, () => reader.appointmentCounts!(query))
        : undefined,
      appointmentsTotal: (query) => once(`appointments:${JSON.stringify(query)}`, () => reader.appointmentsTotal(query)),
      restock: () => once("restock", () => reader.restock()),
      organizationTimeZone: reader.organizationTimeZone ? () => once("tz", () => (reader.organizationTimeZone as () => Promise<string>)()) : undefined,
    },
  };
}

function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    new Intl.DateTimeFormat("pt-BR", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function withDeadline<T>(promise: Promise<T>, deadline: number): Promise<T> {
  const left = deadline - Date.now();
  if (left <= 0) return Promise.reject(new Error("luma_deadline"));
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("luma_deadline")), left);
    }),
  ]).finally(() => timer && clearTimeout(timer));
}

/** Uma fonte por consulta E período: na comparação, os números de amanhã não ficam sob "hoje" (P2 do Codex na #1408). */
function sourcesFor(facts: LumaFact[]): LumaAnswerSource[] {
  const byKey = new Map<string, LumaAnswerSource>();
  for (const fact of facts) {
    const key = `${fact.source.tool as LumaToolName}|${fact.source.period}`;
    const existing = byKey.get(key) ?? { ...fact.source, facts: [] };
    existing.facts.push({ id: fact.id, label: fact.label, value: formatFactValue(fact) });
    byKey.set(key, existing);
  }
  return [...byKey.values()];
}

/** Espera máxima pelo encerramento da pergunta no livro de uso, dentro do prazo total. */
export const LUMA_FINISH_GRACE_MS = 1_000;

/** Recusas da própria pessoa (limite de requisições, permissão): não são pane da infraestrutura. */
const PERSONAL_ERROR_CODES = new Set(["TOO_MANY_REQUESTS", "FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND", "BAD_REQUEST"]);
const isPersonalError = (error: unknown) => {
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && PERSONAL_ERROR_CODES.has(code);
};

let inFlight = 0;
/** Guardião do processo (L1-D1.1): admissão, disjuntor, leituras órfãs, capacidades desligadas. */
export const lumaGuardian = new LumaGuardian(readLumaGuardianConfig);
/** Só para testes: perguntas em andamento neste processo. */
export const lumaInFlight = () => inFlight;

const agendaArgs = (step: LumaPlanStep): LumaToolArgs =>
  step.capability.id === "agenda" ? { periodo: step.period as LumaToolArgs["periodo"] } : {};

export async function askLumaNative(question: string, deps: LumaNativeDeps): Promise<{ answer: LumaAnswer; trace: LumaNativeTrace }> {
  const brain = deps.brain ?? nativeLumaBrain;
  const started = Date.now();
  const deadline = started + deps.config.timeoutMs;
  const cpuStart = process.cpuUsage();
  const trace: LumaNativeTrace = { plan: null, facts: [], verification: null, readsReserved: 0, readsUsed: 0, interpretMs: 0, cpuMicros: 0, contextMode: "none", savedContext: null };
  let contextTurns = 0;
  let failures: LumaNativeLogEvent["failures"] = [];
  let corrections = 0;
  let commercial: LumaNativeLogEvent["commercial"];
  const guardian = deps.guardian ?? lumaGuardian;
  let admission: LumaAdmissionRefusal | undefined;
  let readsDeduplicated = 0;
  let disabledAsked: string[] = [];
  /** Pergunta admitida: o disjuntor recebe exatamente um resultado. */
  let admitted: { probe: boolean } | null = null;
  let infraFailure = false;

  const finish = (answer: LumaAnswer) => {
    const cpu = process.cpuUsage(cpuStart);
    trace.cpuMicros = cpu.user + cpu.system;
    const plan = trace.plan;
    deps.log({
      event: "luma.ask",
      engine: "native",
      brain: brain.version,
      outcome: answer.status,
      plan: plan?.kind ?? null,
      role: deps.role,
      capabilities: plan?.steps.map((s) => s.capability.id) ?? [],
      periods: plan?.steps.map((s) => s.period) ?? [],
      refused: plan?.refused ?? [],
      unsupported: plan?.unsupported.map((u) => u.capability.id) ?? [],
      failures,
      ...(trace.verification ? { verification: trace.verification } : {}),
      ...(commercial ? { commercial } : {}),
      readsReserved: trace.readsReserved,
      readsUsed: trace.readsUsed,
      corrections,
      context: trace.contextMode,
      contextTurns,
      ...(admission ? { admission } : {}),
      breaker: guardian.breakerState(),
      ...(readsDeduplicated ? { readsDeduplicated } : {}),
      ...(disabledAsked.length ? { disabled: disabledAsked } : {}),
      interpretMs: trace.interpretMs,
      cpuMicros: trace.cpuMicros,
      latencyMs: Date.now() - started,
    });
    return { answer, trace };
  };

  if (!deps.config.enabled) return finish({ status: "disabled", text: LUMA_MESSAGES.disabled, sources: [], reason: "disabled" });
  if (!capabilitiesForRole(deps.role).length) return finish({ status: "unavailable", text: LUMA_MESSAGES.noTools, sources: [] });
  if (inFlight >= deps.config.maxInFlightPerProcess) {
    // L1-D1.1: limite por processo (já existia) agora aparece no log e no resumo.
    admission = "process_inflight";
    guardian.note("refused.process_inflight");
    return finish({ status: "unavailable", text: LUMA_MESSAGES.saturated, sources: [], reason: "process_inflight" });
  }
  // L1-D1.1: admissão antes de qualquer consumo (livro de uso, leituras). A operação principal vem antes.
  const gate = guardian.admit();
  if (!gate.ok) {
    admission = gate.reason;
    return finish({
      status: "unavailable",
      text: gate.reason === "breaker_open" ? LUMA_MESSAGES.unavailable : LUMA_MESSAGES.saturated,
      sources: [],
      reason: gate.reason === "breaker_open" ? "breaker_open" : gate.reason === "process_inflight" ? "process_inflight" : "resource_protection",
    });
  }
  admitted = { probe: gate.probe };

  inFlight += 1;
  // Corta as leituras ainda em andamento quando a pergunta termina (inclusive por prazo).
  const abort = new AbortController();
  let questionId: string | null = null;
  let storedContext: string | null | undefined;
  /** Contexto a guardar no fim (undefined = não mexe). */
  let nextContext: string | undefined;
  try {
    try {
      const opening = deps.usage.begin();
      const begun = await withDeadline(opening, deadline).catch((error) => {
        // Uma concessão tardia precisa ser devolvida mesmo se o prazo local já venceu.
        void opening.then((late) => late.ok ? deps.usage.finish(late.questionId) : undefined)
          .catch(() => undefined);
        throw error;
      });
      if (!begun.ok) {
        if (begun.reason === "api_pressure") {
          // P2.5-B: a API recusou antes de contar a pergunta (sem consumo de cota).
          guardian.note("api.pressure");
          return finish({ status: "unavailable", text: LUMA_MESSAGES.saturated, sources: [], reason: "resource_protection" });
        }
        if (begun.reason === "ingress_cancelled") {
          guardian.note("ingress.cancelled");
          return finish({ status: "unavailable", text: LUMA_MESSAGES.unavailable, sources: [], reason: "resource_protection" });
        }
        const text =
          begun.reason === "user_daily_limit"
            ? LUMA_MESSAGES.userLimit
            : begun.reason === "organization_daily_limit"
              ? LUMA_MESSAGES.organizationLimit
              : begun.reason === "busy_user"
                ? LUMA_MESSAGES.busyUser
                : begun.reason === "busy_global"
                  ? LUMA_MESSAGES.saturated
                  : LUMA_MESSAGES.busyOrganization;
        return finish({ status: "limit", text, sources: [], reason: begun.reason });
      }
      questionId = begun.questionId;
      storedContext = begun.context;
      trace.lab = begun.lab === true;
    } catch (error) {
      // Livro de uso indisponível: sem contagem confiável, a Luma não lê dados. Limite ou permissão da
      // própria pessoa (429/403) não conta para o disjuntor (P2 do Codex na #1407).
      if (!isPersonalError(error)) infraFailure = true;
      return finish({ status: "unavailable", text: LUMA_MESSAGES.unavailable, sources: [], reason: "usage_unavailable" });
    }

    // Language + Reasoning (síncronos, medidos). L1-D1: a conversa completa a pergunta, revalidada
    // contra o papel ATUAL; ela nunca amplia acesso nem dispensa plano, reserva e verificação.
    const t0 = performance.now();
    const nowMs = deps.now().getTime();
    const conversationOn = storedContext !== undefined;
    const context = conversationOn ? revalidateContext(parseContext(storedContext, nowMs), deps.role) : null;
    contextTurns = context?.turns.length ?? 0;
    const signals = conversationSignals(question);
    const interpretation0 = brain.interpret(signals.leadingNo ? stripLeadingNo(question) : question);
    const resolution = resolveWithContext(interpretation0, context, signals);
    trace.contextMode = resolution.mode;
    const remember = (turn: LumaContextTurn | null) => {
      if (!conversationOn) return;
      nextContext = serializeContext(rememberTurn(context, turn) ?? { v: 1, turns: [] });
      trace.savedContext = nextContext;
    };

    if (resolution.mode === "explain" || resolution.mode === "no_reference") {
      const base = { steps: [], refused: [], unsupported: [], outOfScope: null, missingIndicator: false, dropped: [], offered: capabilitiesForRole(deps.role), unsupportedFilters: [] };
      const plan: LumaPlan = { ...base, kind: resolution.mode === "explain" ? "explain" : "clarify" };
      trace.interpretMs = Math.round((performance.now() - t0) * 1000) / 1000;
      trace.plan = plan;
      corrections = interpretation0.corrections;
      if (resolution.mode === "explain") {
        remember({ ...resolution.turn, k: "explain", t: nowMs });
        return finish({ status: "answered", text: explainText(resolution.turn), sources: [] });
      }
      remember(null);
      return finish({ status: "answered", text: NO_REFERENCE_TEXT[resolution.reason], sources: [] });
    }

    const interpretation = resolution.interpretation;
    const plan = brain.plan(interpretation, deps.role);
    trace.interpretMs = Math.round((performance.now() - t0) * 1000) / 1000;
    trace.plan = plan;
    corrections = interpretation.corrections;
    const prefix = resolution.mode === "contradiction" ? `${CONTRADICTION_PREFIX}\n` : "";

    if (!plan.steps.length) {
      remember(turnFromPlan(plan, interpretation, nowMs));
      const status: LumaAnswerStatus = plan.kind === "refuse_role" || plan.kind === "unsupported_period" || plan.kind === "unsupported_filter" ? "no_data" : "answered";
      return finish({ status, text: brain.respondWithoutData(plan, interpretation), sources: [] });
    }

    // Consulta com dados: só vira assunto lembrado depois de responder com fatos da fonte (P2 do Codex
    // na #1406). Até lá, limite, falha ou bloqueio mantêm o contexto como estava.
    remember(null);

    // L1-D1.1: capacidades desligadas em emergência não leem nem reservam leituras.
    const enabledSteps = plan.steps.filter((st) => !guardian.isDisabled(st.capability.id));
    disabledAsked = plan.steps.filter((st) => guardian.isDisabled(st.capability.id)).map((st) => st.capability.id);
    if (disabledAsked.length) guardian.note("capability.disabled", disabledAsked.length);

    // Leituras reservadas antes de ler (pior caso).
    const needed = enabledSteps.length ? readsFor(enabledSteps, !!deps.reader.appointmentCounts) : 0;
    const needsEntitlements = enabledSteps.some((s) => s.capability.module !== "core" || s.capability.indicators.some((i) => i.module !== "core"));
    const wantsTimeZone = enabledSteps.some((s) => s.capability.needsTimeZone) && !!deps.reader.organizationTimeZone;
    // P2.5-A: as leituras de controle já estão em `needed`; a API pode devolvê-las na própria reserva.
    const include: LumaReadsInclude[] = [...(needsEntitlements ? ["entitlements" as const] : []), ...(wantsTimeZone ? ["timeZone" as const] : [])];
    let composite: LumaReadsGrant | null = null;
    try {
      if (needed > 0) {
        const granted = await withDeadline(deps.usage.reads(questionId, needed, include), deadline);
        if (!granted.ok) return finish({ status: "limit", text: LUMA_MESSAGES.readsLimit, sources: [], reason: "reads_limit" });
        composite = granted;
      }
      trace.readsReserved = needed;
    } catch (error) {
      if (!isPersonalError(error)) infraFailure = true;
      return finish({ status: "unavailable", text: LUMA_MESSAGES.unavailable, sources: [], reason: "usage_unavailable" });
    }

    const memo = memoizedReader(deps.reader, (read) => guardian.track(read),
      enabledSteps.some(step => step.capability.id === "recebimentos"));
    /** Erros das leituras de controle (direitos comerciais), para o disjuntor. */
    const controlErrors: string[] = [];
    const compositeEntitlements = composite?.entitlements;
    const compositeTimeZone = composite?.timeZone;
    const [entitlements, timeZone] = await runWithAbortSignal(abort.signal, () => Promise.all([
      needsEntitlements && compositeEntitlements !== undefined
        ? Promise.resolve(compositeEntitlements === null ? ("error" as const) : compositeEntitlements)
        : needsEntitlements
        ? withDeadline(deps.entitlements(), deadline).then(
            (e) => e,
            (error: unknown) => {
              // O código entra na mesma classificação das leituras (P2 do Codex na #1407).
              const code = (error as { code?: unknown })?.code;
              controlErrors.push(typeof code === "string" ? code : "error");
              return "error" as const;
            },
          )
        : Promise.resolve("not_needed" as const),
      wantsTimeZone && compositeTimeZone !== undefined
        ? Promise.resolve(compositeTimeZone !== null && isValidTimeZone(compositeTimeZone) ? compositeTimeZone : null)
        : enabledSteps.some((s) => s.capability.needsTimeZone) && memo.reader.organizationTimeZone
        ? withDeadline(memo.reader.organizationTimeZone(), deadline).then((tz) => (isValidTimeZone(tz) ? tz : null), () => null)
        : Promise.resolve(null),
    ]));
    if (needsEntitlements) trace.readsUsed += 1;
    // A leitura do fuso pela reserva composta conta como a do leitor memorizado contaria.
    if (wantsTimeZone && compositeTimeZone !== undefined) trace.readsUsed += 1;
    if (needsEntitlements && compositeEntitlements === null) controlErrors.push("error");
    const view = commercialView(entitlements);

    const results: LumaStepResult[] = await runWithAbortSignal(abort.signal, () => Promise.all(
      plan.steps.map(async (step): Promise<LumaStepResult> => {
        if (guardian.isDisabled(step.capability.id)) return { step, status: "indisponivel" };
        // Capacidade inteira fora do plano (ou direitos ilegíveis): não lê.
        const decision = view.decide(step.capability.module);
        if (decision === "deny") return { step, status: "modulo_nao_contratado" };
        if (decision === "unknown") return { step, status: "indisponivel" };
        if (step.capability.needsTimeZone && !timeZone) return { step, status: "indisponivel" };
        // FI-1 cobre o ciclo da cobrança. A consulta agregada de saldos exige também Financeiro.
        const withheld: Array<{ indicator: LumaIndicatorId; reason: "plan" | "unknown" }> = [];
        const focus = focusOf(step).filter((indicator) => {
          if (!isBalance(indicator)) return true;
          const permission = view.decide("financeiro");
          if (permission === "allow") return true;
          withheld.push({ indicator, reason: permission === "deny" ? "plan" : "unknown" });
          return false;
        });
        if (!focus.length && withheld.length) {
          return { step, status: withheld.some((item) => item.reason === "plan") ? "modulo_nao_contratado" : "indisponivel" };
        }
        const outcome = await withDeadline(runTool(step.capability.tool, memo.reader, agendaArgs(step), deps.now(), { timeZone: timeZone ?? undefined, focus }), deadline).catch(
          () => ({ tool: step.capability.id, status: "indisponivel" as const }),
        );
        if (outcome.status !== "ok") return { step, status: outcome.status };
        const facts: LumaFact[] = [];
        for (const fact of outcome.facts) {
          const spec = step.capability.indicators.find((i) => i.id === fact.indicator);
          const moduleDecision = spec ? view.decide(spec.module) : "unknown";
          if (moduleDecision !== "allow") {
            if (fact.indicator) withheld.push({ indicator: fact.indicator, reason: moduleDecision === "deny" ? "plan" : "unknown" });
            continue;
          }
          facts.push({ ...fact, id: "", periodKind: fact.indicator && isBalance(fact.indicator) ? "atual" : step.period });
        }
        return { step, status: "ok", facts, notes: outcome.notes, withheld };
      }),
    ));
    trace.readsUsed += memo.used();
    readsDeduplicated = memo.hits();
    guardian.note("reads.deduplicated", readsDeduplicated);
    // Todas as consultas tentadas falharam por indisponibilidade: conta para o disjuntor.
    const attempted = results.filter((r) => !guardian.isDisabled(r.step.capability.id) && r.status !== "modulo_nao_contratado");
    // Recusas da própria pessoa (limite de requisições, permissão) não são pane da infraestrutura.
    const allErrors = [...memo.errorCodes(), ...controlErrors];
    const infraErrors = allErrors.filter((code) => !PERSONAL_ERROR_CODES.has(code));
    if (attempted.length && attempted.every((r) => r.status === "indisponivel") && (infraErrors.length || !allErrors.length)) infraFailure = true;
    const enforced = view.mode === "enforce" && typeof entitlements === "object" && entitlements?.enforcement.active;
    commercial = { mode: view.mode, wouldBlock: [...view.wouldBlock], blocked: enforced ? [...view.wouldBlock] : [] };
    failures = results.flatMap((r) => (r.status === "ok" ? [] : [{ tool: r.step.capability.id, reason: r.status }]));

    // Identificadores na ordem da resposta: primeiro os fatos em foco (citados), depois os demais.
    let n = 0;
    for (const r of results) if (r.status === "ok") for (const f of r.facts) if (f.indicator && focusOf(r.step).includes(f.indicator)) f.id = `f${(n += 1)}`;
    for (const r of results) if (r.status === "ok") for (const f of r.facts) if (!f.id) f.id = `f${(n += 1)}`;
    const allFacts = results.flatMap((r) => (r.status === "ok" ? r.facts : []));
    trace.facts = allFacts;

    const composition = brain.compose(plan, results);
    const answeredSteps = results.filter((r) => r.status === "ok" && composition.used.some((f) => r.facts.includes(f))).map((r) => r.step);
    if (answeredSteps.length) remember(turnFromPlan({ ...plan, steps: answeredSteps }, interpretation, nowMs));
    const notesText = composition.notes.length ? `\n\n${composition.notes.join("\n")}` : "";
    if (!composition.used.length) {
      const text = composition.body ? `${composition.body}${notesText}` : composition.notes.join("\n") || "Não encontrei dados para responder a essa pergunta.";
      return finish({ status: "no_data", text, sources: [] });
    }
    const check = brain.verify(composition.body, allFacts);
    trace.verification = check.ok ? "ok" : check.reason;
    if (!check.ok) {
      return finish({ status: "facts_only", text: `${prefix}${LUMA_MESSAGES.unverified}\n${factsAsText(composition.used)}${notesText}`, sources: sourcesFor(composition.used) });
    }
    const cited = allFacts.filter((f) => check.citedFactIds.includes(f.id));
    return finish({ status: "answered", text: `${prefix}${composition.body}${notesText}`, sources: sourcesFor(cited) });
  } finally {
    inFlight -= 1;
    abort.abort("luma_done");
    if (admitted) guardian.settle(infraFailure ? "infra_failure" : "ok", admitted.probe);
    if (questionId) {
      // Encerrar a pergunta não pode estourar o prazo (P2 do Codex na #1405): espera no máximo o que
      // resta do prazo (até 1 s). Se não der tempo, o encerramento segue em segundo plano e, se falhar,
      // a concessão expira sozinha no livro (`LUMA_QUESTION_LEASE_MS`).
      const release = (nextContext === undefined ? deps.usage.finish(questionId) : deps.usage.finish(questionId, nextContext)).catch(() => undefined);
      await withDeadline(release, Math.min(deadline, Date.now() + LUMA_FINISH_GRACE_MS)).catch(() => undefined);
    }
  }
}
