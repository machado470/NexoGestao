/**
 * Luma L1-A — fatos verificáveis.
 *
 * Toda ferramenta devolve fatos: um número com rótulo, unidade e fonte (ferramenta, tela e período).
 * A resposta do modelo só pode conter números que estejam nesses fatos; a verificação abaixo recusa
 * qualquer outro número, para que a Luma nunca mostre um valor inventado com cara de certo.
 */

import type { LumaIndicatorId, LumaPeriodKind } from "./native/types";

export type LumaToolName = "resumo_painel" | "recebimentos" | "ordens_servico" | "agenda" | "estoque";

/**
 * `cents` = centavos de REAL (BRL). Valores em outra moeda não viram fatos no L1 (P2 do Codex na
 * #1396): a ferramenta financeira só publica valores quando a moeda da organização é BRL.
 */
export type LumaFactUnit = "count" | "cents";

export type LumaSource = {
  tool: LumaToolName;
  /** Tela do app onde o usuário confere o número. */
  route: string;
  /** Recorte do dado, em palavras ("semana atual", "hoje", "próximos 7 dias"). */
  period: string;
};

export type LumaFact = {
  /** Identificador estável dentro da resposta (`f1`, `f2`…), usado nas citações. */
  id: string;
  /** L1-C: indicador do catálogo (fato estruturado). Ausente só em fatos de testes antigos. */
  indicator?: LumaIndicatorId;
  /** L1-C: moeda dos fatos em centavos (sempre BRL no L1). */
  currency?: typeof LUMA_FACT_CURRENCY;
  /** L1-C: tipo do período do fato ("hoje", "semana_atual", "atual"…), conferido pela verificação semântica. */
  periodKind?: LumaPeriodKind;
  label: string;
  value: number;
  unit: LumaFactUnit;
  source: LumaSource;
};

const BRL = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const INT = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/** Moeda dos fatos `cents`. */
export const LUMA_FACT_CURRENCY = "BRL" as const;

/** Valor como a Luma o escreve: contagens inteiras e dinheiro em reais ("R$ 1.234,56", "R$ -1.234,56"). */
export function formatFactValue(fact: Pick<LumaFact, "value" | "unit">): string {
  if (fact.unit === "cents") return `R$ ${BRL.format(fact.value / 100)}`;
  return INT.format(fact.value);
}

/**
 * Números escritos, com sinal (P2 do Codex na #1396): "-1.234,56", "−5", "R$ -1.234,56" e
 * "-R$ 1.234,56" viram tokens com "-". Um hífen colado a letra ou dígito ("L1-A", "14-12") não é sinal.
 */
const NUMBER_TOKEN = /(?:([-\u2212])(?:R\$\s?)?|R\$\s?([-\u2212])?)?(\d+(?:[.,]\d+)*)/g;

export function numberTokens(text: string): string[] {
  const out: string[] = [];
  const re = new RegExp(NUMBER_TOKEN.source, "g");
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = m.index > 0 ? text[m.index - 1] : "";
    const leadingSign = Boolean(m[1]) && !/[0-9A-Za-zÀ-ÿ]/.test(before);
    const negative = leadingSign || Boolean(m[2]);
    out.push(`${negative ? "-" : ""}${m[3]}`);
  }
  return out;
}

/** Representações aceitas para um valor: com e sem separador de milhar; reais inteiros sem centavos. */
function representations(fact: Pick<LumaFact, "value" | "unit">): string[] {
  if (fact.unit === "count") {
    return [String(fact.value), INT.format(fact.value)];
  }
  const reais = BRL.format(fact.value / 100);
  const plain = reais.replace(/\./g, "");
  const out = [reais, plain];
  if (fact.value % 100 === 0) {
    const whole = INT.format(fact.value / 100);
    out.push(whole, whole.replace(/\./g, ""));
  }
  return out;
}

/** Números que podem aparecer na resposta: os valores dos fatos e os números dos próprios rótulos e períodos. */
export function allowedNumberTokens(facts: readonly LumaFact[]): Set<string> {
  const allowed = new Set<string>();
  for (const fact of facts) {
    for (const r of representations(fact)) allowed.add(r);
    for (const text of [fact.label, fact.source.period]) {
      for (const token of numberTokens(text)) allowed.add(token);
    }
  }
  return allowed;
}

const CITATION = /\[(f\d{1,3})\]/g;

export type LumaVerification =
  | { ok: true; citedFactIds: string[] }
  | { ok: false; reason: "unknown_number" | "unknown_citation"; detail: string };

/**
 * Confere a resposta contra os fatos: cada citação `[fN]` precisa existir e cada número escrito
 * precisa ser o valor de um fato (ou um número que já está no rótulo/período de um fato).
 */
export function verifyAnswer(text: string, facts: readonly LumaFact[]): LumaVerification {
  const ids = new Set(facts.map((f) => f.id));
  const cited: string[] = [];
  const citation = new RegExp(CITATION.source, "g");
  for (let m = citation.exec(text); m; m = citation.exec(text)) {
    if (!ids.has(m[1])) return { ok: false, reason: "unknown_citation", detail: m[1] };
    if (!cited.includes(m[1])) cited.push(m[1]);
  }
  const allowed = allowedNumberTokens(facts);
  const withoutCitations = text.replace(CITATION, " ");
  for (const raw of numberTokens(withoutCitations)) {
    // "1.234,56." no fim de frase: o ponto final não faz parte do número.
    const token = raw.replace(/[.,]$/, "");
    if (!allowed.has(token)) return { ok: false, reason: "unknown_number", detail: token };
  }
  return { ok: true, citedFactIds: cited };
}

/** Resposta sem modelo: lista os fatos conferidos, usada quando a resposta do modelo não passa na verificação. */
export function factsAsText(facts: readonly LumaFact[]): string {
  if (!facts.length) return "Não encontrei dados para responder a essa pergunta.";
  return facts.map((f) => `• ${f.label}: ${formatFactValue(f)} (${f.source.period})`).join("\n");
}
