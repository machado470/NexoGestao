/**
 * Luma Language — normalização de texto em PT-BR (L1-C).
 *
 * Determinística e limitada: minúsculas, sem acentos, pontuação vira espaço (exceto dentro de
 * números e de abreviações como "o.s."), abreviações comuns expandidas e correção de erros de
 * digitação contra um vocabulário fechado (o do léxico), por distância de edição com transposição.
 *
 * Custo limitado: no máximo `LUMA_MAX_TOKENS` palavras por pergunta e correção só para palavras de
 * 4 a 20 letras. A pergunta já chega com no máximo 500 caracteres (rota `luma.ask`).
 */

export const LUMA_MAX_TOKENS = 80;

/** Remove acentos e cedilha, em minúsculas. */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Abreviações e grafias informais → forma do léxico. Aplicadas palavra a palavra, depois da dobra. */
const ABBREVIATIONS: Record<string, string[]> = {
  oss: ["ordem", "servico"],
  hj: ["hoje"],
  amnh: ["amanha"],
  qto: ["quanto"],
  qtos: ["quantos"],
  qta: ["quanta"],
  qtas: ["quantas"],
  qnto: ["quanto"],
  qntos: ["quantos"],
  qnt: ["quanto"],
  vc: ["voce"],
  pq: ["por", "que"],
  porque: ["por", "que"],
  q: ["que"],
  tb: ["tambem"],
  tbm: ["tambem"],
  pra: ["para"],
  pro: ["para", "o"],
  pros: ["para", "os"],
  msg: ["mensagem"],
  fds: ["fim", "de", "semana"],
  td: ["tudo"],
  blz: ["beleza"],
  obg: ["obrigado"],
};

export type NormalizedQuestion = {
  /** Texto dobrado (sem acento, minúsculo), útil para expressões de tempo com números. */
  folded: string;
  /** Palavras depois de abreviações e correções. */
  tokens: string[];
  /** Correções feitas (original → corrigida), para registro e testes. */
  corrections: Array<{ from: string; to: string }>;
  /** A pergunta passou do limite de palavras e foi cortada. */
  truncated: boolean;
};

/**
 * Distância de Damerau-Levenshtein (transposição de vizinhos conta 1), com corte: devolve
 * `max + 1` assim que passa do máximo, para não gastar CPU com palavras distantes.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows = a.length + 1;
  const cols = b.length + 1;
  let prev2: number[] = new Array(cols).fill(0);
  let prev: number[] = Array.from({ length: cols }, (_, j) => j);
  for (let i = 1; i < rows; i += 1) {
    const cur: number[] = new Array(cols).fill(0);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[cols - 1];
}

/** Erros aceitos por tamanho da palavra: palavras curtas não são corrigidas (evita "os" → "as"). */
function allowedErrors(length: number): number {
  if (length < 4) return 0;
  if (length < 8) return 1;
  return 2;
}

export type Vocabulary = {
  words: ReadonlySet<string>;
  /** Palavras por primeira letra e tamanho, para limitar a busca de correção. */
  byLength: ReadonlyMap<number, readonly string[]>;
};

export function buildVocabulary(words: Iterable<string>): Vocabulary {
  const set = new Set<string>();
  const byLength = new Map<number, string[]>();
  for (const raw of words) {
    const w = foldText(raw).trim();
    if (!w || set.has(w) || /\s/.test(w)) continue;
    set.add(w);
    const list = byLength.get(w.length) ?? [];
    list.push(w);
    byLength.set(w.length, list);
  }
  return { words: set, byLength };
}

/** Corrige uma palavra fora do vocabulário quando há UM candidato mais próximo dentro do limite. */
export function correctWord(word: string, vocabulary: Vocabulary): string | null {
  if (word === "|" || vocabulary.words.has(word) || word.length > 20 || /\d/.test(word)) return null;
  const max = allowedErrors(word.length);
  if (!max) return null;
  let best: string | null = null;
  let bestDistance = max + 1;
  let tie = false;
  for (let len = word.length - max; len <= word.length + max; len += 1) {
    for (const candidate of vocabulary.byLength.get(len) ?? []) {
      // Primeira letra igual, ou transposição das duas primeiras: corta a maior parte da busca.
      if (candidate[0] !== word[0] && !(candidate[0] === word[1] && candidate[1] === word[0])) continue;
      const d = editDistance(word, candidate, max);
      if (d < bestDistance) {
        best = candidate;
        bestDistance = d;
        tie = false;
      } else if (d === bestDistance && candidate !== best) {
        tie = true;
      }
    }
  }
  // Empate entre candidatos: não adivinha.
  return best && !tie ? best : null;
}

/** Palavras antes de "os" que indicam a sigla ("as OS", "quantas os"), não o artigo. */
const OS_BEFORE = new Set(["as", "das", "nas", "quantas", "minhas", "suas", "essas", "estas", "de", "tem", "ha", "uma", "alguma", "sobre", "cada"]);
/** Palavras depois de "os" que indicam a sigla ("os abertas", "os em andamento"). */
const OS_AFTER = new Set(["em", "abertas", "aberta", "atrasadas", "atrasada", "concluidas", "concluida", "finalizadas", "pendentes", "pendente", "do", "da", "de", "que", "hoje"]);

/**
 * "os" é artigo ("os recebimentos") ou a sigla de ordem de serviço ("OS atrasadas", "as os").
 * Maiúsculas no original ("OS") decidem pela sigla; em minúsculas, as palavras vizinhas decidem.
 */
function isServiceOrderAcronym(prev: string | undefined, next: string | undefined, upper: boolean): boolean {
  if (upper) return true;
  if (prev && OS_BEFORE.has(prev)) return true;
  if (!next) return true;
  if (OS_AFTER.has(next)) return true;
  // Adjetivo feminino plural logo depois ("os vencidas" não, mas "os paradas" sim): ordens são femininas.
  return /as$/.test(next) && !/(os|es|is|ns)$/.test(next);
}

export function normalizeQuestion(question: string, vocabulary: Vocabulary): NormalizedQuestion {
  // "OS" em maiúsculas é marcado antes da dobra; "o.s." e "o.s" viram a sigla.
  const marked = question.replace(/\bO\.?\s?S\b\.?/g, " \u0001os ").replace(/\bo\.\s?s\b\.?/g, " \u0001os ");
  const folded = foldText(question).replace(/\s+/g, " ").trim();
  const prepared = foldText(marked).replace(/\u0001os/g, "osigla");
  const raw = prepared
    // Datas numéricas ("20/12", "20-12-2026") ficam inteiras para a gramática de tempo (P2 do Codex na #1405):
    // separadas, "agenda de 20/12" virava a agenda de hoje.
    .replace(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/g, (_m, d: string, mo: string, y?: string) => `${d}\u0002${mo}${y ? `\u0002${y}` : ""}`)
    .replace(/(\d)[.,](\d)/g, "$1\u0000$2")
    .replace(/[^a-z0-9\u0000\u0002\s|]/g, " ")
    .replace(/\|/g, " | ")
    .replace(/\u0000/g, ".")
    .replace(/\u0002/g, "/")
    .split(/\s+/)
    .filter(Boolean);
  const truncated = raw.length > LUMA_MAX_TOKENS;
  const tokens: string[] = [];
  const corrections: Array<{ from: string; to: string }> = [];
  const words = raw.slice(0, LUMA_MAX_TOKENS);
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word === "osigla" || word === "os") {
      const prev = i > 0 ? words[i - 1] : undefined;
      const next = words[i + 1] === "osigla" ? "os" : words[i + 1];
      if (isServiceOrderAcronym(prev, next, word === "osigla")) tokens.push("ordem", "servico");
      else tokens.push("os");
      continue;
    }
    const expanded = ABBREVIATIONS[word];
    if (expanded) {
      tokens.push(...expanded);
      continue;
    }
    const fixed = correctWord(word, vocabulary);
    if (fixed) {
      corrections.push({ from: word, to: fixed });
      tokens.push(fixed);
    } else {
      tokens.push(word);
    }
  }
  return { folded, tokens, corrections, truncated };
}
