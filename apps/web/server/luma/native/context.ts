/**
 * Luma Native — memória de conversa (L1-D1).
 *
 * O que a Luma lembra entre perguntas: só a ESTRUTURA dos três últimos turnos (consultas, indicadores,
 * períodos, o tipo do plano e, quando pediu esclarecimento, as opções em aberto). Nunca o texto da
 * pergunta ou da resposta, valores, fatos, papel ou permissões. Até 2 KB, expira 15 minutos depois da
 * última pergunta e fica separada por empresa, usuário e sessão (guardada pela API, no Redis).
 *
 * Toda pergunta revalida o contexto contra o papel ATUAL: se uma consulta lembrada deixou de ser
 * permitida, o contexto inteiro é descartado. O contexto só completa a pergunta; nunca amplia acesso,
 * nunca troca de empresa e nunca dispensa o plano, a reserva de leituras ou a verificação.
 */
import { foldText } from "./normalize";
import { LUMA_CAPABILITIES, LUMA_CAPABILITY_BY_ID, capabilitiesForRole } from "./capabilities";
import { qualifierIsUnsupported, qualifierTargets, type LumaInterpretation, type LumaCapabilityRequest } from "./interpret";
import type { LumaPlan, LumaPlanKind } from "./plan";
import { PERIOD_WORDS } from "./templates";
import { LUMA_LEXICON } from "./lexicon";
import { focusOf } from "./brain";
import type { LumaRole } from "../tools";
import type { LumaCapabilityId, LumaIndicatorId, LumaPeriodKind } from "./types";

export const LUMA_CONTEXT_MAX_TURNS = 3;
export const LUMA_CONTEXT_MAX_BYTES = 2048;
export const LUMA_CONTEXT_TTL_MS = 15 * 60 * 1000;

/** Um turno lembrado. Chaves curtas para caber em 2 KB. */
export type LumaContextTurn = {
  /** Tipo do plano. */
  k: LumaPlanKind;
  /** Consultas, na ordem da resposta. */
  c: LumaCapabilityId[];
  /** Indicadores em foco (todas as consultas). */
  i: LumaIndicatorId[];
  /** Período de cada consulta (mesma ordem de `c`). */
  p: LumaPeriodKind[];
  /** Instante do turno (ms). */
  t: number;
  /** Seleção efetiva de cada consulta (mesma ordem de `c`): consultas diferentes podem ter indicadores em comum. */
  s?: LumaIndicatorId[][];
  /** Esclarecimento em aberto: consultas e períodos/indicadores entre os quais a Luma perguntou. */
  q?: {
    c: LumaCapabilityId[];
    i: LumaIndicatorId[];
    /** Períodos entre os quais a Luma perguntou. */
    p: LumaPeriodKind[];
    /** Períodos pedidos e negados junto do qualificador ambíguo ("atrasadas amanhã"). */
    w?: LumaPeriodKind[];
    x?: LumaPeriodKind[];
    /** Consultas cuja fonte não separa o recorte pedido, e o termo do léxico (nunca texto livre). */
    u?: LumaCapabilityId[];
    f?: string;
    /** Demais consultas do pedido composto em espera ("estoque e agenda hoje e amanhã"), com período e seleção. */
    r?: LumaCapabilityId[];
    rp?: LumaPeriodKind[];
    ri?: LumaIndicatorId[];
    /** Seleção e recortes sem fonte de cada consulta em espera (mesma ordem de `r`). */
    rs?: LumaIndicatorId[][];
    rf?: string[][];
  };
};

export type LumaConversationContext = { v: 1; turns: LumaContextTurn[] };

const CAPABILITY_IDS = new Set<string>(LUMA_CAPABILITIES.map((c) => c.id));
const INDICATOR_IDS = new Set<string>(LUMA_CAPABILITIES.flatMap((c) => c.indicators.map((i) => i.id)));
const PERIOD_IDS = new Set<string>(Object.keys(PERIOD_WORDS));
const LEXICON_PHRASES = new Set<string>(LUMA_LEXICON.map((s) => s.phrase));
const PLAN_KINDS = new Set<string>(["answer", "refuse_role", "unsupported_period", "unsupported_filter", "out_of_scope", "clarify", "help", "greeting", "explain"]);

const idList = <T extends string>(value: unknown, allowed: Set<string>, max: number): T[] | null => {
  if (!Array.isArray(value) || value.length > max) return null;
  if (!value.every((v) => typeof v === "string" && allowed.has(v))) return null;
  return [...new Set(value as T[])];
};

/** Lê o contexto guardado. Qualquer coisa fora do formato é descartada (nunca interpretada). */
export function parseContext(raw: unknown, now: number): LumaConversationContext | null {
  if (typeof raw !== "string" || !raw || raw.length > LUMA_CONTEXT_MAX_BYTES) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || (data as { v?: unknown }).v !== 1) return null;
  const turnsRaw = (data as { turns?: unknown }).turns;
  if (!Array.isArray(turnsRaw) || turnsRaw.length > LUMA_CONTEXT_MAX_TURNS) return null;
  const turns: LumaContextTurn[] = [];
  for (const t of turnsRaw) {
    if (!t || typeof t !== "object") return null;
    const r = t as Record<string, unknown>;
    if (typeof r.k !== "string" || !PLAN_KINDS.has(r.k)) return null;
    const c = idList<LumaCapabilityId>(r.c, CAPABILITY_IDS, 5);
    const i = idList<LumaIndicatorId>(r.i, INDICATOR_IDS, 20);
    const p = Array.isArray(r.p) && r.p.length <= 5 && r.p.every((x) => typeof x === "string" && PERIOD_IDS.has(x)) ? (r.p as LumaPeriodKind[]) : null;
    if (!c || !i || !p || typeof r.t !== "number" || !Number.isFinite(r.t)) return null;
    let sel: LumaIndicatorId[][] | undefined;
    if (r.s !== undefined) {
      if (!Array.isArray(r.s) || r.s.length !== c.length) return null;
      const lists = r.s.map((x) => idList<LumaIndicatorId>(x, INDICATOR_IDS, 20));
      if (lists.some((x) => !x)) return null;
      sel = lists as LumaIndicatorId[][];
    }
    let q: LumaContextTurn["q"];
    if (r.q !== undefined) {
      const qr = r.q as Record<string, unknown> | null;
      const qc = qr && idList<LumaCapabilityId>(qr.c, CAPABILITY_IDS, 5);
      const qi = qr && idList<LumaIndicatorId>(qr.i, INDICATOR_IDS, 20);
      const qp = qr && Array.isArray(qr.p) && qr.p.length <= 5 && qr.p.every((x) => typeof x === "string" && PERIOD_IDS.has(x)) ? (qr.p as LumaPeriodKind[]) : null;
      if (!qc || !qi || !qp) return null;
      const periodList = (v: unknown) => (v === undefined ? [] : Array.isArray(v) && v.length <= 5 && v.every((x) => typeof x === "string" && PERIOD_IDS.has(x)) ? (v as LumaPeriodKind[]) : null);
      const qw = periodList(qr!.w);
      const qx = periodList(qr!.x);
      const qu = qr!.u === undefined ? [] : idList<LumaCapabilityId>(qr!.u, CAPABILITY_IDS, 5);
      const qf = qr!.f === undefined ? undefined : typeof qr!.f === "string" && LEXICON_PHRASES.has(qr!.f) ? qr!.f : null;
      const qr2 = qr!.r === undefined ? [] : idList<LumaCapabilityId>(qr!.r, CAPABILITY_IDS, 5);
      const qrp = periodList(qr!.rp);
      const qri = qr!.ri === undefined ? [] : idList<LumaIndicatorId>(qr!.ri, INDICATOR_IDS, 20);
      if (!qw || !qx || !qu || qf === null || !qr2 || !qrp || !qri || qr2.length !== qrp.length) return null;
      const listOf = <T extends string>(v: unknown, ok: (x: unknown) => T[] | null): T[][] | null =>
        v === undefined ? [] : Array.isArray(v) && v.length === qr2.length && v.every((x) => ok(x)) ? v.map((x) => ok(x) as T[]) : null;
      const qrs = listOf<LumaIndicatorId>(qr!.rs, (x) => idList<LumaIndicatorId>(x, INDICATOR_IDS, 20));
      const qrf = listOf<string>(qr!.rf, (x) => (Array.isArray(x) && x.length <= 5 && x.every((y) => typeof y === "string" && LEXICON_PHRASES.has(y)) ? (x as string[]) : null));
      if (!qrs || !qrf) return null;
      q = {
        c: qc, i: qi, p: qp,
        ...(qw.length ? { w: qw } : {}), ...(qx.length ? { x: qx } : {}), ...(qu.length && qf ? { u: qu, f: qf } : {}),
        ...(qr2.length ? { r: qr2, rp: qrp, ri: qri, ...(qrs.length ? { rs: qrs } : {}), ...(qrf.length ? { rf: qrf } : {}) } : {}),
      };
    }
    // Turno vencido (15 min) não vale, mesmo que o armazenamento ainda o tenha.
    if (now - r.t > LUMA_CONTEXT_TTL_MS || r.t - now > 60_000) continue;
    turns.push({ k: r.k as LumaPlanKind, c, i, p, t: r.t, ...(sel ? { s: sel } : {}), ...(q ? { q } : {}) });
  }
  return turns.length ? { v: 1, turns } : null;
}

/** Serializa até 3 turnos em no máximo 2 KB (os mais antigos saem primeiro). */
export function serializeContext(context: LumaConversationContext): string {
  let turns = context.turns.slice(-LUMA_CONTEXT_MAX_TURNS);
  for (;;) {
    const raw = JSON.stringify({ v: 1, turns });
    if (Buffer.byteLength(raw, "utf8") <= LUMA_CONTEXT_MAX_BYTES || turns.length <= 1) return raw;
    turns = turns.slice(1);
  }
}

/** O contexto vale para este papel? Uma consulta lembrada fora do papel atual descarta tudo. */
export function revalidateContext(context: LumaConversationContext | null, role: LumaRole | null): LumaConversationContext | null {
  if (!context) return null;
  const allowed = new Set<string>(capabilitiesForRole(role).map((c) => c.id));
  const remembered = context.turns.flatMap((t) => [...t.c, ...(t.q?.c ?? []), ...(t.q?.r ?? [])]);
  if (remembered.some((c) => !allowed.has(c))) return null;
  return context;
}

/** Turno a lembrar depois de um plano. Fora do escopo, saudação e ajuda não mudam o assunto. */
export function turnFromPlan(plan: LumaPlan, interpretation: LumaInterpretation, now: number): LumaContextTurn | null {
  if (plan.kind === "out_of_scope" || plan.kind === "greeting" || plan.kind === "help" || plan.kind === "guide") return null;
  if (plan.kind === "clarify") {
    const q = pendingFrom(plan, interpretation);
    return q ? { k: "clarify", c: [], i: [], p: [], t: now, q } : null;
  }
  if (plan.kind === "answer" || plan.kind === "explain") {
    // §15.9: comparação lê a mesma consulta em dois períodos; o contexto guarda uma entrada por
    // consulta (o primeiro período), senão a leitura do contexto o rejeitaria (P2 do Codex na #1408).
    const steps = plan.steps.filter((st, i) => plan.steps.findIndex((o) => o.capability.id === st.capability.id) === i);
    return {
      k: plan.kind,
      c: steps.map((s) => s.capability.id),
      // Seleção efetiva: com exclusões ("sem as concluídas"), lembra o que sobrou (P2 do Codex na #1406).
      i: [...new Set(steps.flatMap((s) => (s.indicators.length || !s.excludedIndicators.length ? s.indicators : focusOf(s))))],
      // Por consulta: "resumo e ordens abertas" não restringe o resumo às abertas (P2 do Codex na #1406).
      s: steps.map((s) => (s.indicators.length || !s.excludedIndicators.length ? s.indicators : focusOf(s))),
      p: steps.map((s) => s.period),
      t: now,
    };
  }
  if (plan.kind === "unsupported_period") {
    // O assunto continua (a consulta), o período pedido não tinha fonte: lembra o padrão da consulta.
    const caps = plan.unsupported.map((u) => u.capability);
    return { k: "unsupported_period", c: caps.map((c) => c.id), i: [], p: caps.map((c) => c.periods.default), t: now };
  }
  // Recusa por papel e filtro sem fonte: não viram assunto lembrado.
  return null;
}

function pendingFrom(plan: LumaPlan, interpretation: LumaInterpretation): LumaContextTurn["q"] | null {
  // Esclarecimento de período (vários períodos, ou o único período que sobrou foi negado): guarda o
  // pedido em aberto, com a seleção efetiva e as demais consultas do pedido composto (P2 do Codex na #1406).
  const clarify = plan.clarify;
  const focusReq =
    clarify?.reason === "multiple_periods"
      ? interpretation.capabilities.find((r) => r.id === clarify.capability.id)
      : clarify?.reason === "excluded_period"
        ? interpretation.capabilities.find((r) => r.excludedPeriods.length && plan.offered.some((o) => o.id === r.id))
        : undefined;
  if (focusReq) {
    const cap = LUMA_CAPABILITY_BY_ID.get(focusReq.id)!;
    const selection = (r: LumaCapabilityRequest, spec: typeof cap) =>
      r.indicators.length ? r.indicators : r.excludedIndicators.length ? spec.indicators.map((x) => x.id).filter((id) => !r.excludedIndicators.includes(id)) : [];
    const others = interpretation.capabilities.filter((r) => r.id !== cap.id && r.periods.length <= 1 && plan.offered.some((o) => o.id === r.id));
    // O período pedido fica como foi pedido: ao retomar, o plano recusa o que a fonte não tem.
    const rest = others.map((r) => {
      const spec = LUMA_CAPABILITY_BY_ID.get(r.id)!;
      return { id: r.id, period: r.period ?? spec.periods.default, sel: selection(r, spec), filters: r.unsupportedFilters.filter((f) => LEXICON_PHRASES.has(f)) };
    });
    return {
      c: [cap.id],
      i: selection(focusReq, cap),
      p: clarify?.reason === "multiple_periods" ? clarify.periods : [],
      ...(focusReq.excludedPeriods.length ? { x: focusReq.excludedPeriods } : {}),
      ...(rest.length
        ? {
            r: rest.map((x) => x.id),
            rp: rest.map((x) => x.period),
            ri: [...new Set(rest.flatMap((x) => x.sel))],
            rs: rest.map((x) => x.sel),
            ...(rest.some((x) => x.filters.length) ? { rf: rest.map((x) => x.filters) } : {}),
          }
        : {}),
    };
  }
  const offered = new Set<string>(plan.offered.map((c) => c.id));
  const amb = interpretation.ambiguous.find((a) => a.candidates.some((c) => offered.has(c)));
  if (!amb) return null;
  const caps = amb.candidates.filter((c) => offered.has(c));
  const indicators = caps.flatMap((cap) => qualifierIndicators(amb.phrase, cap));
  // Guarda também o período e o recorte sem fonte, para a escolha não ampliar o pedido (P2 do Codex na #1406).
  const unsupported = caps.filter((cap) => qualifierIsUnsupported(amb.phrase, cap));
  return {
    c: caps,
    i: [...new Set(indicators)],
    p: [],
    ...(interpretation.periodsWanted.length ? { w: interpretation.periodsWanted } : {}),
    ...(interpretation.periodsExcluded.length ? { x: interpretation.periodsExcluded } : {}),
    ...(unsupported.length ? { u: unsupported, f: amb.phrase } : {}),
  };
}

const qualifierIndicators = (phrase: string, cap: LumaCapabilityId) => qualifierTargets(phrase, cap);

/** Acrescenta um turno e mantém os três últimos. */
export function rememberTurn(context: LumaConversationContext | null, turn: LumaContextTurn | null): LumaConversationContext | null {
  if (!turn) return context;
  return { v: 1, turns: [...(context?.turns ?? []), turn].slice(-LUMA_CONTEXT_MAX_TURNS) };
}

// ───────────────────────── sinais de conversa ─────────────────────────

/** Sinais lidos na pergunta original dobrada (sem correção de digitação). */
export type LumaConversationSignals = {
  /** "e amanhã?", "e as atrasadas?", "desses…": continua o assunto anterior. */
  followUp: boolean;
  /** "não, quis dizer…", "na verdade…", "errei…": corrige o turno anterior. */
  correction: boolean;
  /** A correção começa com "não": o "não" é da correção, não nega o que vem depois. */
  leadingNo: boolean;
  /** "isso está errado", "não bate": contesta a resposta anterior. */
  contradiction: boolean;
  /** "de onde veio esse número?": pede a origem da resposta anterior. */
  explain: boolean;
};

const has = (text: string, patterns: readonly RegExp[]) => patterns.some((p) => p.test(text));

const CONTRADICTION = [
  /\b(isso|isto|esse|essa|ai|aí)?\s*(esta|ta|tá|estao|tao)\s+(errad[oa]s?|incorret[oa]s?)\b/,
  /\bnao (bate|confere|condiz|fecha)\b/,
  /\b(numero|valor|resposta|dado)s?\s+(errad[oa]s?|incorret[oa]s?)\b/,
  /^\s*(errado|incorreto)\b/,
  /\bvoce (errou|se enganou)\b/,
];
const EXPLAIN = [
  /\bde onde (veio|vem|vieram|saiu|sairam|tirou)\b/,
  /\bcomo (voce )?(chegou|calculou|achou|contou|obteve)\b/,
  /\bqual (e |foi )?a fonte\b/,
  /\bque fonte\b/,
  /\bpor ?que (deu|veio|esse numero|esse valor)\b/,
  /\bme explica (esse|essa|isso|o numero|o valor)\b/,
];
const CORRECTION = [
  /\bquis dizer\b/,
  /\bna verdade\b/,
  /\b(errei|me enganei|foi mal)\b/,
  /\b(eu )?queria (era |na verdade )?(a|o|as|os|saber)\b/,
  /^\s*nao\s+(eu\s+)?(era|quis|queria)\b/,
  /^\s*nao\s*[,.;:!]/,
  /^\s*era (hoje|amanha|a |o |da |do |de )/,
];
const FOLLOW_UP = [
  /^\s*e\s+/,
  /\b(desses|dessas|deles|delas|disso|destes|destas|nesses|nessas|neles|nelas)\b/,
  /^\s*(e )?(quantos|quantas|quanto)\s+(estao|sao|foram|ja)?\s*(confirmad|atrasad|conclu|vencid|abert|pendent)/,
  /^\s*(e )?(os|as|o|a)\s+(de|da|do|dos|das)\s/,
  /\bentao\b/,
];

export function conversationSignals(question: string): LumaConversationSignals {
  const text = foldText(question).replace(/[?]+/g, " ").replace(/\s+/g, " ").trim();
  const contradiction = has(text, CONTRADICTION);
  const explain = !contradiction && has(text, EXPLAIN);
  // "é amanhã" corrige; "e amanhã" continua (a dobra tira o acento, então olha a pergunta original).
  const isCorrectionVerb = /^\s*é\s+(hoje|amanh|a |o |da |do |de )/i.test(question.trim());
  const correction = !contradiction && !explain && (has(text, CORRECTION) || isCorrectionVerb);
  return {
    followUp: has(text, FOLLOW_UP),
    correction,
    // Só o "não" de correção ("não, …", "não quis…") sai; "não os recebimentos, só a agenda" é negação de
    // verdade e fica (P2 do Codex na #1406).
    leadingNo: correction && /^\s*n[ãa]o\s*([,.;:!]|\s+(eu\s+)?(era|quis|queria)\b)/i.test(question.trim()),
    contradiction,
    explain,
  };
}

/** Tira o "não" inicial de uma correção ("não, da semana que vem"). */
export function stripLeadingNo(question: string): string {
  return question.replace(/^\s*n[ãa]o\b[\s,.;:!]*/i, "");
}

// ───────────────────────── resolução com o contexto ─────────────────────────

export type LumaContextResolution =
  | { mode: "standalone"; interpretation: LumaInterpretation }
  | { mode: "followup" | "correction" | "clarify_answer"; interpretation: LumaInterpretation }
  | { mode: "contradiction"; interpretation: LumaInterpretation }
  | { mode: "explain"; turn: LumaContextTurn }
  /** Referência ao que veio antes, sem nada lembrado: pergunta antes de ler. */
  | { mode: "no_reference"; reason: "explain" | "contradiction" };

const lastAnswered = (ctx: LumaConversationContext | null) => [...(ctx?.turns ?? [])].reverse().find((t) => t.k === "answer" || t.k === "unsupported_period" || t.k === "explain");
/** Último turno que respondeu com fatos (ou a explicação de um). "Período sem fonte" não é origem de dados. */
const lastFactual = (ctx: LumaConversationContext | null) => [...(ctx?.turns ?? [])].reverse().find((t) => t.k === "answer" || t.k === "explain");
const last = (ctx: LumaConversationContext | null) => ctx?.turns[ctx.turns.length - 1] ?? null;

const request = (id: LumaCapabilityId, indicators: LumaIndicatorId[], period: LumaPeriodKind | null, position: number): LumaCapabilityRequest => ({
  id,
  score: 1,
  indicators,
  excludedIndicators: [],
  period,
  excludedPeriods: [],
  periods: period ? [period] : [],
  unsupportedFilters: [],
  revenueTerm: false,
  position,
  anchored: false,
});

/** Qualificadores negados sem consulta própria ("sem os confirmados") excluem indicadores das consultas completadas. */
function withExclusions(caps: LumaCapabilityRequest[], interpretation: LumaInterpretation): LumaCapabilityRequest[] {
  return caps.map((c) => {
    const excludedNow = interpretation.negatedQualifiers.filter((q) => q.candidates.includes(c.id)).flatMap((q) => qualifierIndicators(q.phrase, c.id));
    if (!excludedNow.length) return c;
    const excludedIndicators = [...new Set([...c.excludedIndicators, ...excludedNow])];
    return { ...c, excludedIndicators, indicators: c.indicators.filter((i) => !excludedIndicators.includes(i)) };
  });
}

/** Seleção lembrada da n-ésima consulta do turno (por consulta quando guardada; senão, a lista comum). */
const selectionOf = (turn: LumaContextTurn, n: number): LumaIndicatorId[] => turn.s?.[n] ?? ownIndicators(turn.c[n], turn.i);

const ownIndicators = (cap: LumaCapabilityId, ids: readonly LumaIndicatorId[]) => {
  const spec = LUMA_CAPABILITY_BY_ID.get(cap);
  return ids.filter((i) => spec?.indicators.some((x) => x.id === i));
};

/** Pergunta só com período, qualificador ou referência ("e amanhã?", "e as atrasadas?"). */
const isElliptic = (it: LumaInterpretation) =>
  !it.outOfScope && !it.greeting && !it.help && it.capabilities.every((c) => !c.anchored);

/**
 * Completa a interpretação com o contexto. Sem contexto, ou com pergunta completa (âncora própria),
 * a pergunta vale sozinha: troca de assunto.
 */
export function resolveWithContext(
  interpretation: LumaInterpretation,
  context: LumaConversationContext | null,
  signals: LumaConversationSignals,
): LumaContextResolution {
  const prev = lastAnswered(context);
  const latest = last(context);

  // Só uma âncora própria ("agenda") faz da pergunta uma consulta nova; "valor", "número" não.
  const ownAnchor = interpretation.capabilities.some((c) => c.anchored);
  const factual = lastFactual(context);
  if (signals.explain && !ownAnchor && !interpretation.outOfScope) {
    if (factual && factual.c.length) return { mode: "explain", turn: factual };
    return { mode: "no_reference", reason: "explain" };
  }
  if (signals.contradiction && !ownAnchor && !interpretation.outOfScope) {
    if (factual && factual.c.length) {
      const caps = factual.c.map((id, n) => request(id, selectionOf(factual, n), factual.p[n] ?? null, n));
      return { mode: "contradiction", interpretation: { ...interpretation, capabilities: caps, ambiguous: [], vague: false } };
    }
    return { mode: "no_reference", reason: "contradiction" };
  }
  if (interpretation.outOfScope || interpretation.greeting || interpretation.help) return { mode: "standalone", interpretation };

  // Resposta a um esclarecimento em aberto (o último turno).
  if (latest?.k === "clarify" && latest.q) {
    const q = latest.q;
    const caps = interpretation.capabilities;
    const wanted0 = interpretation.periodsWanted;
    const anchoredCaps = caps.filter((c) => c.anchored);
    // Só o período: escolhe entre os períodos perguntados (ou qualquer período da consulta em aberto).
    if (!anchoredCaps.length && q.c.length === 1 && interpretation.periodsWanted.length === 1 && !caps.some((c) => c.indicators.length)) {
      const period = interpretation.periodsWanted[0];
      // Recortes sem fonte das consultas em espera continuam avisados (P2 do Codex na #1406).
      const resumed = (q.r ?? []).map((id, n) => ({
        ...request(id, q.rs?.[n] ?? ownIndicators(id, q.ri ?? []), q.rp?.[n] ?? null, n + 1),
        unsupportedFilters: q.rf?.[n] ?? [],
      }));
      const main = { ...request(q.c[0], q.i.length ? ownIndicators(q.c[0], q.i) : [], period, 0), excludedPeriods: q.x ?? [] };
      // Consultas excluídas na resposta ("amanhã sem o estoque") saem da retomada (P2 do Codex na #1406, 11ª rodada).
      const kept = [main, ...resumed].filter((r) => !interpretation.negatedCapabilities.includes(r.id));
      if (!kept.length) return { mode: "standalone", interpretation };
      return { mode: "clarify_answer", interpretation: { ...interpretation, capabilities: withExclusions(kept, interpretation), ambiguous: [], vague: false } };
    }
    // A consulta escolhida: os indicadores em aberto que pertencem a ela.
    // Só vale como resposta uma das consultas oferecidas; outra consulta é assunto novo (P2 do Codex na #1406).
    if (anchoredCaps.length === 1 && q.c.includes(anchoredCaps[0].id) && !anchoredCaps[0].indicators.some((i) => !q.i.includes(i)) && caps.length === 1) {
      const chosen = anchoredCaps[0];
      const pending = ownIndicators(chosen.id, q.i);
      const periods = chosen.periods.length ? chosen.periods : q.w ?? [];
      const restored: LumaCapabilityRequest = {
        ...chosen,
        indicators: pending.length ? pending : chosen.indicators,
        periods,
        period: periods.length ? periods[periods.length - 1] : null,
        excludedPeriods: [...new Set([...chosen.excludedPeriods, ...(q.x ?? [])])],
        unsupportedFilters: q.u?.includes(chosen.id) && q.f ? [...new Set([...chosen.unsupportedFilters, q.f])] : chosen.unsupportedFilters,
      };
      return { mode: "clarify_answer", interpretation: { ...interpretation, capabilities: withExclusions([restored], interpretation), ambiguous: [], vague: false } };
    }
    // Ambíguo de novo, mas só uma das opções em aberto bate.
    if (!caps.length && interpretation.ambiguous.length) {
      const hit = interpretation.ambiguous.flatMap((a) => a.candidates).filter((c) => q.c.includes(c));
      if (new Set(hit).size === 1) {
        // O novo qualificador vale dentro da consulta escolhida ("atrasadas" → "concluídas" = ordens
        // concluídas), com o período do pedido em aberto (P2 do Codex na #1406).
        const id = hit[0];
        const indicators = [...new Set(interpretation.ambiguous.flatMap((a) => (a.candidates.includes(id) ? qualifierIndicators(a.phrase, id) : [])))];
        const periods = wanted0.length ? wanted0 : q.w ?? [];
        // Recorte que a fonte não separa ("canceladas") continua avisado (P2 do Codex na #1406, 11ª rodada).
        const filters = interpretation.ambiguous.filter((a) => a.candidates.includes(id) && qualifierIsUnsupported(a.phrase, id)).map((a) => a.phrase);
        const chosen = {
          ...request(id, indicators, null, 0),
          periods,
          period: periods.length ? periods[periods.length - 1] : null,
          excludedPeriods: [...new Set([...interpretation.periodsExcluded, ...(q.x ?? [])])],
          unsupportedFilters: [...new Set([...filters, ...(q.u?.includes(id) && q.f ? [q.f] : [])])],
        };
        return { mode: "clarify_answer", interpretation: { ...interpretation, capabilities: withExclusions([chosen], interpretation), ambiguous: [], vague: false } };
      }
    }
  }

  if (!prev || !prev.c.length || !isElliptic(interpretation)) return { mode: "standalone", interpretation };
  const mode = signals.correction ? "correction" : "followup";
  const wanted = interpretation.periodsWanted;
  const excluded = interpretation.periodsExcluded;
  const hasPeriod = wanted.length > 0 || excluded.length > 0;
  const hasQualifier = interpretation.capabilities.length > 0 || interpretation.ambiguous.length > 0;
  // Sem período, sem qualificador e sem marca de conversa: pergunta vaga, não continuação.
  if (!hasPeriod && !hasQualifier && !signals.followUp && !signals.correction) return { mode: "standalone", interpretation };
  // Conteúdo que a Luma não reconhece, sem marca de continuação ou correção: não completa com o
  // assunto anterior (um "agora" no meio de outro pedido não vira "a mesma consulta, agora").
  if (interpretation.unknownWords > 0 && !signals.followUp && !signals.correction) return { mode: "standalone", interpretation };

  // Qualificador ambíguo resolvido pelo assunto anterior ("e as atrasadas?" depois de ordens).
  const fromAmbiguous: LumaCapabilityRequest[] = [];
  for (const amb of interpretation.ambiguous) {
    const inPrev = amb.candidates.filter((c) => prev.c.includes(c));
    if (inPrev.length !== 1) continue;
    const id = inPrev[0];
    const req = request(id, qualifierIndicators(amb.phrase, id), null, fromAmbiguous.length);
    // Recorte que a fonte não separa continua sendo avisado, sem números (P2 do Codex na #1406).
    if (qualifierIsUnsupported(amb.phrase, id)) req.unsupportedFilters = [amb.phrase];
    fromAmbiguous.push(req);
  }
  const ambiguousLeft = interpretation.ambiguous.filter((a) => a.candidates.filter((c) => prev.c.includes(c)).length !== 1);

  let caps: LumaCapabilityRequest[];
  if (interpretation.capabilities.length || fromAmbiguous.length) {
    // Qualificador: só vale dentro do assunto anterior. Fora dele, é troca de assunto.
    const merged = [...interpretation.capabilities, ...fromAmbiguous];
    if (!merged.every((c) => prev.c.includes(c.id))) return { mode: "standalone", interpretation };
    // Período dito na pergunta vale (todos, para o plano esclarecer se houver mais de um); só sem
    // período algum herda o do turno anterior (P2 do Codex na #1406).
    caps = merged.map((c) => {
      const n = prev.c.indexOf(c.id);
      const periods = c.periods.length ? c.periods : wanted.length ? wanted : prev.p[n] ? [prev.p[n]] : [];
      const period = periods.length ? periods[periods.length - 1] : null;
      return { ...c, period, periods, excludedPeriods: excluded };
    });
  } else if (hasPeriod) {
    // Só o período: as consultas anteriores (as que têm esse período; se nenhuma, todas, para avisar).
    // Períodos negados ("e não hoje?") ficam como exclusão, nunca como pedido (P2 do Codex na #1406).
    // Consultas excluídas na própria pergunta ("sem os recebimentos") não voltam (P2 do Codex na #1406).
    const remaining = prev.c.filter((id) => !interpretation.negatedCapabilities.includes(id));
    if (!remaining.length) return { mode: "standalone", interpretation };
    const supporting = remaining.filter((id) => wanted.every((k) => LUMA_CAPABILITY_BY_ID.get(id)?.periods.supported.includes(k)));
    const targets = supporting.length ? supporting : remaining;
    caps = targets.map((id) => {
      const n = prev.c.indexOf(id);
      const periods = wanted.length ? wanted : prev.p[n] ? [prev.p[n]] : [];
      return { ...request(id, selectionOf(prev, n), null, n), periods, period: periods.length ? periods[periods.length - 1] : null, excludedPeriods: excluded };
    });
  } else {
    return { mode: "standalone", interpretation };
  }
  if (ambiguousLeft.length) return { mode: "standalone", interpretation };
  // Qualificador negado sem consulta própria ("e amanhã sem os confirmados?") vale como exclusão na
  // consulta herdada (P2 do Codex na #1406).
  return { mode, interpretation: { ...interpretation, capabilities: withExclusions(caps, interpretation), ambiguous: [], vague: false } };
}

/** Explicação da origem da resposta anterior, sem números e sem ler dados de novo. */
export function explainText(turn: LumaContextTurn): string {
  const lines = turn.c.map((id, n) => {
    const cap = LUMA_CAPABILITY_BY_ID.get(id);
    if (!cap) return null;
    const period = turn.p[n] ? PERIOD_WORDS[turn.p[n]] : null;
    const focus = selectionOf(turn, n).map((i) => cap.indicators.find((x) => x.id === i)?.label.toLowerCase()).filter(Boolean);
    return `• ${cap.title}: ${focus.length ? `${focus.join(", ")}, ` : ""}${period ? `${period}, ` : ""}lidos na fonte oficial do app (tela ${cap.screenRoute}), com o seu acesso e no momento da pergunta.`;
  });
  return [
    "A resposta anterior veio destas fontes:",
    ...lines.filter((l): l is string => Boolean(l)),
    "Cada valor é o que a fonte informou, sem estimativa. Se quiser, pergunte de novo que eu consulto agora.",
  ].join("\n");
}

export const NO_REFERENCE_TEXT = {
  explain: "Não tenho uma resposta anterior nesta conversa para explicar. Sobre o que você quer saber?",
  contradiction: "Não tenho uma resposta anterior nesta conversa para conferir. Pode repetir a pergunta?",
} as const;

export const CONTRADICTION_PREFIX = "Conferi de novo na fonte, agora:";
