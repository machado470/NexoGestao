/**
 * Luma Language — interpretação da pergunta (L1-C).
 *
 * Pergunta → `LumaInterpretation`: uma ESTRUTURA (capacidades, indicadores, períodos, negações,
 * ambiguidades, fora do escopo), nunca um texto pronto. Determinística e sem chamada externa.
 *
 * Etapas: normalização → expressões de tempo → sinais do léxico (a expressão mais longa vence) →
 * escopo de negação → âncoras e qualificadores → período por capacidade (o mais próximo) →
 * fora do escopo, saudação, ajuda ou pergunta vaga.
 */
import { buildVocabulary, foldText, normalizeQuestion, type Vocabulary } from "./normalize";
import {
  COMMON_WORDS,
  GREETING_TRIGGERS,
  GREETING_WORDS,
  HELP_PHRASES,
  LUMA_LEXICON,
  LUMA_LEXICON_VERSION,
  NEGATION_BOUNDARIES,
  NEGATION_MAX_SPAN,
  NEGATION_TRIGGERS,
  OUT_OF_SCOPE_SIGNALS,
  STOPWORDS,
  VAGUE_DATA_WORDS,
  type LexiconSignal,
  type OutOfScopeReason,
} from "./lexicon";
import { findTemporal, type TemporalMatch } from "./temporal";
import { LUMA_CAPABILITY_BY_ID } from "./capabilities";
import type { LumaCapabilityId, LumaIndicatorId, LumaPeriodKind } from "./types";
import { guideOperationFor, guideTopicFor, isHowTo, type LumaGuideOperation, type LumaGuideTopicId } from "./guide";

/** Radical simples do português: plural e algumas terminações, para "clientes" = "cliente". */
export function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  if (/(oes|aes)$/.test(word)) return `${word.slice(0, -3)}ao`;
  if (/ns$/.test(word)) return `${word.slice(0, -2)}m`;
  if (/[rsz]es$/.test(word) && word.length > 4) return word.slice(0, -2);
  if (/s$/.test(word)) return word.slice(0, -1);
  return word;
}

const words = (phrase: string) => foldText(phrase).split(/\s+/).filter(Boolean);

type CompiledSignal = { signal: LexiconSignal; stems: string[] };
const COMPILED: readonly CompiledSignal[] = LUMA_LEXICON.map((signal) => ({ signal, stems: words(signal.phrase).map(stem) }));
const OOS_COMPILED = OUT_OF_SCOPE_SIGNALS.map((group) => ({ reason: group.reason, phrases: group.phrases.map((p) => words(p).map(stem)) }));
const HELP_COMPILED = HELP_PHRASES.map((p) => words(p).map(stem));
const GREETING_COMPILED = GREETING_TRIGGERS.map((p) => words(p).map(stem));

/** Vocabulário da correção de digitação: o léxico, as expressões de tempo e as listas de apoio. */
const VOCABULARY_WORDS = [
  ...LUMA_LEXICON.flatMap((s) => words(s.phrase)),
  ...OUT_OF_SCOPE_SIGNALS.flatMap((g) => g.phrases.flatMap(words)),
  ...HELP_PHRASES.flatMap(words),
  ...GREETING_WORDS,
  ...STOPWORDS.flatMap(words),
  ...VAGUE_DATA_WORDS,
  ...NEGATION_TRIGGERS,
  ...COMMON_WORDS,
  ...["hoje", "amanha", "ontem", "semana", "mes", "ano", "proximos", "proxima", "proximo", "passada", "passado", "dias", "dia", "sete", "momento", "atualmente"],
  ...["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"],
  ...["falta", "faltam", "resta", "restam", "ainda", "pra", "para", "por", "receber"],
  ...["segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo", "feira", "fim"],
  // Plurais comuns do léxico, para que "ordens" não seja "corrigida" e sim reduzida pelo radical.
  ...["ordens", "servicos", "clientes", "produtos", "itens", "atendimentos", "agendamentos", "compromissos", "visitas", "pagamentos", "cobrancas", "recebimentos", "abertas", "atrasadas", "atrasados", "concluidas", "concluidos", "finalizadas", "confirmados", "confirmadas", "vencidas", "vencidos", "pendentes", "zerados", "marcados", "marcadas", "agendados"],
];
export const LUMA_VOCABULARY: Vocabulary = buildVocabulary(VOCABULARY_WORDS);

export type LumaMention = {
  capability: LumaCapabilityId | null;
  /** Capacidades possíveis (qualificador ambíguo antes da resolução). */
  candidates: LumaCapabilityId[];
  indicators: LumaIndicatorId[];
  anchor: boolean;
  weight: number;
  start: number;
  end: number;
  negated: boolean;
  phrase: string;
  flag?: LexiconSignal["flag"];
};

export type LumaCapabilityRequest = {
  id: LumaCapabilityId;
  score: number;
  /** Indicadores pedidos (vazio = todos os da capacidade). */
  indicators: LumaIndicatorId[];
  /** Indicadores negados ("sem contar as atrasadas"). */
  excludedIndicators: LumaIndicatorId[];
  /** Período pedido para esta capacidade (null = não disse). */
  period: LumaPeriodKind | null;
  /** Períodos excluídos na pergunta ("não a de hoje"): o padrão da capacidade não pode ser um deles. */
  excludedPeriods: LumaPeriodKind[];
  /** Mais de um período pedido para a mesma consulta ("agenda de hoje e amanhã"). */
  periods: LumaPeriodKind[];
  /** Filtros que a fonte não separa ("cancelados"): a resposta avisa em vez de mostrar o total sem filtro. */
  unsupportedFilters: string[];
  /** A pergunta usou "faturamento"/"fatura": a resposta avisa que mostra recebimentos. */
  revenueTerm: boolean;
  /** Posição da primeira menção (ordem da resposta). */
  position: number;
  /** L1-D1: a consulta foi nomeada por uma âncora ("agenda"), não só deduzida de um qualificador ("confirmados"). */
  anchored: boolean;
};

export type LumaInterpretation = {
  lexiconVersion: string;
  tokens: string[];
  corrections: number;
  truncated: boolean;
  capabilities: LumaCapabilityRequest[];
  negatedCapabilities: LumaCapabilityId[];
  ambiguous: Array<{ phrase: string; candidates: LumaCapabilityId[] }>;
  periods: TemporalMatch[];
  outOfScope: OutOfScopeReason | null;
  /** Indicador inexistente pedido junto de consultas válidas ("lucro e agenda"). */
  missingIndicator: boolean;
  greeting: boolean;
  help: boolean;
  /** Sem capacidade e sem conteúdo desconhecido: pede esclarecimento. */
  vague: boolean;
  /** L1-D1: palavras que a Luma não reconheceu (nem léxico, nem tempo, nem apoio). */
  unknownWords: number;
  /** L1-D1: períodos pedidos e períodos negados ("não hoje"), para completar pela conversa. */
  periodsWanted: LumaPeriodKind[];
  periodsExcluded: LumaPeriodKind[];
  /** L1-D1: qualificadores negados sem consulta na pergunta ("sem os confirmados"), para a conversa. */
  negatedQualifiers: Array<{ phrase: string; candidates: LumaCapabilityId[] }>;
  /** §15.9: pedido de orientação ("como cadastro um cliente?") e o tópico da tela que já existe. */
  guideTopic: LumaGuideTopicId | null;
  guideOperation: LumaGuideOperation | null;
  /** §15.9: comparação explícita entre períodos ("compare", "versus", "em relação a"). */
  compare: boolean;
};

function matchesAt(stems: readonly string[], phrase: readonly string[], at: number): boolean {
  return phrase.every((w, k) => stems[at + k] === w);
}

function containsPhrase(stems: readonly string[], phrase: readonly string[]): number {
  for (let i = 0; i + phrase.length <= stems.length; i += 1) if (matchesAt(stems, phrase, i)) return i;
  return -1;
}

const asList = (value: LumaIndicatorId | readonly LumaIndicatorId[] | null | "unsupported" | undefined): LumaIndicatorId[] =>
  value == null || value === "unsupported" ? [] : Array.isArray(value) ? [...value] : [value as LumaIndicatorId];

/** Indicadores de um qualificador dentro de uma consulta (L1-D1: resolução pelo contexto). */
export function qualifierTargets(phrase: string, cap: LumaCapabilityId): LumaIndicatorId[] {
  const target = (LUMA_LEXICON.find((s) => s.phrase === phrase)?.targets ?? {})[cap];
  return target === "unsupported" ? [] : asList(target);
}

/** O qualificador pede um recorte que a fonte da consulta não separa ("cancelados" na agenda). */
export function qualifierIsUnsupported(phrase: string, cap: LumaCapabilityId): boolean {
  return (LUMA_LEXICON.find((s) => s.phrase === phrase)?.targets ?? {})[cap] === "unsupported";
}

/** Marcadores de pendência antes de "receber" (L1-D1). */
const PENDING_MARKERS: readonly string[] = ["falta", "faltam", "resta", "restam", "ainda", "pra", "para", "por"];
const A_RECEBER: CompiledSignal = (() => {
  const found = COMPILED.find((c) => c.signal.phrase === "a receber");
  if (!found) throw new Error("léxico sem 'a receber'");
  return found;
})();

/** Nome próprio depois de "empresa" na pergunta original ("dados da empresa Acme"). */
const OTHER_COMPANY = /\bempresa\s+(?!de\b|do\b|da\b)([A-ZÀ-Ý][\wÀ-ÿ&.-]*)/;

export function interpretQuestion(question: string): LumaInterpretation {
  // Pontuação de frase vira separador "|" (escopo de negação e de período). "o.s." é tratado antes.
  const bounded = question.replace(/\b([oO])\.\s?([sS])\b\.?/g, "$1$2").replace(/[,;:!?]|\.(?!\d)/g, " | ");
  const normalized = normalizeQuestion(bounded, LUMA_VOCABULARY);
  const tokens = normalized.tokens;
  const stems = tokens.map(stem);
  const periods = findTemporal(tokens);
  const temporalAt = new Set(periods.flatMap((p) => Array.from({ length: p.end - p.start }, (_, k) => p.start + k)));

  // 1. Sinais do léxico: candidatos em todas as posições; o mais longo vence, sem sobreposição.
  const candidates: Array<{ c: CompiledSignal; start: number; end: number }> = [];
  for (let i = 0; i < stems.length; i += 1) {
    for (const c of COMPILED) if (matchesAt(stems, c.stems, i)) candidates.push({ c, start: i, end: i + c.stems.length });
  }
  candidates.sort((a, b) => b.end - b.start - (a.end - a.start) || b.c.signal.weight - a.c.signal.weight || a.start - b.start);
  const taken = new Set<number>();
  const chosen: typeof candidates = [];
  for (const cand of candidates) {
    let free = true;
    for (let k = cand.start; k < cand.end; k += 1) if (taken.has(k) || temporalAt.has(k)) free = false;
    if (!free) continue;
    for (let k = cand.start; k < cand.end; k += 1) taken.add(k);
    chosen.push(cand);
  }
  chosen.sort((a, b) => a.start - b.start);
  // "valor em atraso DOS CLIENTES": "clientes" logo depois de outra consulta, com preposição, só a
  // qualifica; não pede o total de clientes.
  for (let k = chosen.length - 1; k > 0; k -= 1) {
    const cur = chosen[k];
    const prev = chosen[k - 1];
    const indicator = cur.c.signal.targets.resumo_painel;
    const isCustomers = indicator === "clientes_total";
    const preposition = ["de", "do", "dos", "da", "das"].includes(tokens[cur.start - 1] ?? "");
    if (isCustomers && preposition && !prev.c.signal.targets.resumo_painel && cur.start - prev.end <= 2) {
      for (let t = cur.start; t < cur.end; t += 1) taken.delete(t);
      chosen.splice(k, 1);
    }
  }

  // L1-D1 (regra geral, "receber" com marcador de pendência): "falta receber", "ainda tenho pra
  // receber", "resta receber" pedem o valor a receber, como "a receber".
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] !== "receber" || taken.has(i) || temporalAt.has(i)) continue;
    const before = tokens.slice(Math.max(0, i - 3), i);
    if (!before.some((t) => PENDING_MARKERS.includes(t))) continue;
    taken.add(i);
    chosen.push({ c: A_RECEBER, start: i, end: i + 1 });
  }
  chosen.sort((a, b) => a.start - b.start);

  // 2. Negação: gatilho fora de uma expressão do léxico abre escopo até a fronteira.
  const negatedAt = new Set<number>();
  for (let i = 0; i < tokens.length; i += 1) {
    if (taken.has(i) || !NEGATION_TRIGGERS.includes(tokens[i])) continue;
    for (let k = i + 1, n = 0; k < tokens.length && n < NEGATION_MAX_SPAN; k += 1, n += 1) {
      if (NEGATION_BOUNDARIES.includes(tokens[k])) break;
      negatedAt.add(k);
    }
  }

  const mentions: LumaMention[] = chosen.map(({ c, start, end }) => {
    const caps = Object.keys(c.signal.targets) as LumaCapabilityId[];
    return {
      capability: caps.length === 1 ? caps[0] : null,
      candidates: caps,
      indicators: caps.length === 1 ? asList(c.signal.targets[caps[0]]) : [],
      anchor: Boolean(c.signal.anchor),
      weight: c.signal.weight,
      start,
      end,
      negated: negatedAt.has(start),
      phrase: c.signal.phrase,
      flag: c.signal.flag,
    };
  });

  // 3. Âncoras (não negadas) definem as capacidades pedidas.
  const anchored = new Map<LumaCapabilityId, LumaCapabilityRequest>();
  const request = (id: LumaCapabilityId, at: number): LumaCapabilityRequest => {
    let r = anchored.get(id);
    if (!r) {
      r = { id, score: 0, indicators: [], excludedIndicators: [], period: null, excludedPeriods: [], periods: [], unsupportedFilters: [], revenueTerm: false, position: at, anchored: false };
      anchored.set(id, r);
    }
    return r;
  };
  const negatedAnchors = new Set<LumaCapabilityId>();
  for (const m of mentions) {
    if (!m.anchor || !m.capability) continue;
    if (m.negated) {
      negatedAnchors.add(m.capability);
      continue;
    }
    const r = request(m.capability, m.start);
    r.anchored = true;
    r.score += m.weight;
    for (const ind of m.indicators) if (!r.indicators.includes(ind)) r.indicators.push(ind);
    if (m.flag === "revenue_term") r.revenueTerm = true;
  }

  // Âncora negada que nomeia um indicador de consulta já pedida ("recebimentos sem pagamentos"):
  // o indicador sai do foco (P2 do Codex na #1405).
  for (const m of mentions) {
    if (!m.anchor || !m.negated || !m.capability || !m.indicators.length) continue;
    const r = anchored.get(m.capability);
    if (r) for (const ind of m.indicators) if (!r.excludedIndicators.includes(ind)) r.excludedIndicators.push(ind);
  }

  // 4. Qualificadores: indicador dentro da capacidade ancorada mais próxima; sem âncora, só se não houver dúvida.
  const ambiguous: LumaInterpretation["ambiguous"] = [];
  const negatedQualifiers: LumaInterpretation["negatedQualifiers"] = [];
  const anchorsOf = (cap: LumaCapabilityId) => mentions.filter((m) => m.anchor && !m.negated && m.capability === cap);
  for (const m of mentions) {
    if (m.anchor) continue;
    const possible = m.candidates.filter((cap) => anchored.has(cap));
    let cap: LumaCapabilityId | null = null;
    if (possible.length === 1) cap = possible[0];
    else if (possible.length > 1) {
      const distance = (c: LumaCapabilityId) => Math.min(...anchorsOf(c).map((a) => Math.abs(a.start - m.start)));
      cap = [...possible].sort((a, b) => distance(a) - distance(b))[0];
    } else if (!m.negated && m.candidates.length === 1 && m.flag === "ambiguous_alone") {
      // L1-D1: qualificador que sozinho não basta ("vencidos"): pergunta antes de ler.
      ambiguous.push({ phrase: m.phrase, candidates: m.candidates });
      continue;
    } else if (!m.negated && m.candidates.length === 1 && !negatedAnchors.has(m.candidates[0])) {
      cap = m.candidates[0];
    } else if (!m.negated && m.candidates.length > 1) {
      ambiguous.push({ phrase: m.phrase, candidates: m.candidates });
      continue;
    }
    if (!cap) {
      if (m.negated) negatedQualifiers.push({ phrase: m.phrase, candidates: m.candidates });
      continue;
    }
    const target = (LUMA_LEXICON.find((s) => s.phrase === m.phrase)?.targets ?? {})[cap];
    if (target === "unsupported") {
      if (!m.negated) {
        const r = request(cap, m.start);
        if (!r.unsupportedFilters.includes(m.phrase)) r.unsupportedFilters.push(m.phrase);
      }
      continue;
    }
    const inds = asList(target);
    if (m.negated) {
      const r = anchored.get(cap);
      if (r) for (const ind of inds) if (!r.excludedIndicators.includes(ind)) r.excludedIndicators.push(ind);
      continue;
    }
    const r = request(cap, m.start);
    r.score += m.weight;
    for (const ind of inds) if (!r.indicators.includes(ind)) r.indicators.push(ind);
  }
  // Consulta excluída cujos indicadores também vêm por outra ("resumo sem ordens de serviço"): os
  // indicadores em comum saem do foco da outra (P2 do Codex na #1405).
  for (const negated of negatedAnchors) {
    if (anchored.has(negated)) continue;
    const ids = LUMA_CAPABILITY_BY_ID.get(negated)?.indicators.map((i) => i.id) ?? [];
    for (const r of anchored.values()) {
      const own = LUMA_CAPABILITY_BY_ID.get(r.id)?.indicators.map((i) => i.id) ?? [];
      for (const id of ids) if (own.includes(id) && !r.excludedIndicators.includes(id)) r.excludedIndicators.push(id);
    }
  }
  for (const r of anchored.values()) r.indicators = r.indicators.filter((i) => !r.excludedIndicators.includes(i));

  // 5. Período por capacidade: cada expressão de tempo vai para a capacidade mencionada mais perto.
  // Expressão negada ("amanhã, não a de hoje") não escolhe período (P2 do Codex na #1405).
  const caps = [...anchored.values()].sort((a, b) => a.position - b.position);
  const wanted = periods.filter((p) => !negatedAt.has(p.start));
  const excludedPeriods = periods.filter((p) => negatedAt.has(p.start)).map((p) => p.kind);
  for (const c of caps) c.excludedPeriods = excludedPeriods;
  if (caps.length === 1) {
    for (const p of wanted) if (!caps[0].periods.includes(p.kind)) caps[0].periods.push(p.kind);
  } else if (caps.length > 1) {
    for (const p of wanted) {
      const dist = (c: LumaCapabilityRequest) =>
        Math.min(
          ...mentions
            .filter((m) => !m.negated && (m.capability === c.id || m.candidates.includes(c.id)))
            .map((m) => (p.start >= m.end ? p.start - m.end : m.start - p.end)),
        );
      const nearest = [...caps].sort((a, b) => dist(a) - dist(b))[0];
      if (!nearest.periods.includes(p.kind)) nearest.periods.push(p.kind);
    }
  }
  // Um período por consulta: com mais de um, o plano pede esclarecimento em vez de escolher (P2 do Codex na #1405).
  for (const c of caps) c.period = c.periods.length === 1 ? c.periods[0] : c.periods.length > 1 ? c.periods[c.periods.length - 1] : null;

  // 6. Fora do escopo, por prioridade. Verbo de ação logo depois de "me" ("me envia") é pedido de leitura.
  let outOfScope: OutOfScopeReason | null = null;
  let missingIndicator = false;
  if (OTHER_COMPANY.test(question)) outOfScope = "other_organization";
  for (const group of OOS_COMPILED) {
    if (outOfScope) break;
    for (const phrase of group.phrases) {
      const at = containsPhrase(stems, phrase);
      if (at < 0) continue;
      if (group.reason === "action" && at > 0 && stems[at - 1] === "me") continue;
      if (group.reason === "missing_indicator") {
        missingIndicator = true;
        continue;
      }
      outOfScope = group.reason;
      break;
    }
  }
  if (!outOfScope && missingIndicator && !anchored.size) outOfScope = "missing_indicator";

  // 7. Conversa: saudação, ajuda, pergunta vaga.
  const meaningful = tokens.filter((t) => t !== "|");
  const greetingWords = new Set([...GREETING_WORDS, ...STOPWORDS]);
  const greeting = !anchored.size && GREETING_COMPILED.some((g) => containsPhrase(stems, g) >= 0) && meaningful.every((t) => greetingWords.has(t));
  const help = !anchored.size && HELP_COMPILED.some((h) => containsPhrase(stems, h) >= 0);
  const known = new Set([...STOPWORDS, ...VAGUE_DATA_WORDS, ...GREETING_WORDS]);
  const unknownContent = tokens.filter((t, i) => t !== "|" && !known.has(t) && !temporalAt.has(i) && !taken.has(i));
  const vague = !anchored.size && !outOfScope && !greeting && !help && (ambiguous.length > 0 || unknownContent.length === 0);

  return {
    lexiconVersion: LUMA_LEXICON_VERSION,
    tokens,
    corrections: normalized.corrections.length,
    truncated: normalized.truncated,
    capabilities: caps,
    negatedCapabilities: [...negatedAnchors].filter((c) => !anchored.has(c)),
    ambiguous,
    periods,
    outOfScope,
    missingIndicator,
    greeting,
    help,
    vague,
    unknownWords: unknownContent.length,
    periodsWanted: [...new Set(wanted.map((p) => p.kind))],
    periodsExcluded: [...new Set(excludedPeriods)],
    negatedQualifiers,
    guideTopic: isHowTo(question) ? (guideTopicFor(question)?.id ?? null) : null,
    guideOperation: isHowTo(question) ? guideOperationFor(question) : null,
    compare: COMPARE.test(foldText(question)),
  };
}

/** Comparação explícita (só com dois períodos da mesma consulta vira duas leituras). */
const COMPARE = /\b(compar\w*|versus|vs|x|em\s+relacao\s+(a|ao|à)|diferenca\s+entre|contra)\b/;
