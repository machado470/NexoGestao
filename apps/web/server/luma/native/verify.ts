/**
 * Luma Native — verificação semântica da resposta (L1-C; fecha o achado nº 6 da auditoria).
 *
 * A verificação da L1-A só conferia que cada número existia em ALGUM fato. Aqui cada linha é
 * conferida contra os fatos que ELA cita:
 * 1. citação existente;
 * 2. número só com citação, e só o valor (ou rótulo/período) de um fato citado NA LINHA;
 * 3. unidade: "R$ x" só para fato em centavos de real; contagem nunca com "R$";
 * 4. indicador: o que a frase afirma ("recebido", "a receber", "vencidas", "confirmados"…) tem de
 *    ser o indicador do fato citado — "recebeu R$ X [f_a_receber]" é recusado;
 * 5. "nenhum"/"nenhuma" só com fato de valor zero;
 * 6. período: palavras de tempo da linha e do título do grupo batem com o período dos fatos;
 *    mês, ano, ontem e semana passada nunca aparecem (não há fonte para eles);
 * 7. nada de causa ("porque", "devido a") nem de "faturamento" no corpo.
 * Linhas sem citação: títulos ("…:") e "não disponível" — sem números.
 */
import { foldText } from "./normalize";
import { numberTokens, formatFactValue, type LumaFact } from "../facts";
import type { LumaIndicatorId, LumaPeriodKind } from "./types";

export type LumaSemanticFailure =
  | "unknown_citation"
  | "uncited_number"
  | "unknown_number"
  | "unit_mismatch"
  | "claim_mismatch"
  | "uncited_claim"
  | "zero_mismatch"
  | "period_mismatch"
  | "causal_claim"
  | "revenue_claim";

export type LumaSemanticVerification =
  | { ok: true; citedFactIds: string[] }
  | { ok: false; reason: LumaSemanticFailure; line: number; detail: string };

const OS: LumaIndicatorId[] = ["os_abertas", "os_andamento", "os_atrasadas", "os_concluidas"];
const AGENDA: LumaIndicatorId[] = ["agenda_total", "agenda_confirmados", "agenda_nao_confirmados"];
const STOCK: LumaIndicatorId[] = ["estoque_ruptura", "estoque_abaixo_minimo", "estoque_abaixo_prazo"];

/** Afirmações em ordem: as mais específicas primeiro; o trecho reconhecido sai do texto. */
const CLAIMS: ReadonlyArray<{ re: RegExp; indicators: readonly LumaIndicatorId[] }> = [
  { re: /\bainda nao confirmad\w*|\bnao confirmad\w*|\bsem confirmacao\b/g, indicators: ["agenda_nao_confirmados"] },
  { re: /\bconfirmad\w*/g, indicators: ["agenda_confirmados"] },
  { re: /\batendimentos?\b|\bagenda\b/g, indicators: AGENDA },
  { re: /\bpagamentos? recebidos? na semana\b|\bpagamentos?\b/g, indicators: ["pagamentos_semana"] },
  { re: /\bvalor das cobrancas vencidas\b/g, indicators: ["cobrancas_vencidas_valor"] },
  { re: /\bcobrancas? vencidas?\b|\bvencid\w*|\binadimplen\w*/g, indicators: ["cobrancas_vencidas_qtd", "cobrancas_vencidas_valor"] },
  { re: /\ba receber\b|\bfalta receber\b/g, indicators: ["a_receber"] },
  { re: /\brecebido na semana\b|\bliquido de estornos\b|\breceb(?:eu|i|emos|eram|ido)\b|\bentrou\b|\bentraram\b/g, indicators: ["recebido_semana"] },
  { re: /\bem andamento\b|\bem execucao\b/g, indicators: ["os_andamento"] },
  { re: /\batrasad\w*/g, indicators: ["os_atrasadas"] },
  { re: /\bconcluid\w*|\bfinalizad\w*/g, indicators: ["os_concluidas"] },
  { re: /\babert[ao]s?\b/g, indicators: ["os_abertas"] },
  { re: /\bordens? de servico\b/g, indicators: OS },
  { re: /\bclientes?\b/g, indicators: ["clientes_total"] },
  { re: /\bruptura\b/g, indicators: ["estoque_ruptura"] },
  { re: /\babaixo do minimo\b/g, indicators: ["estoque_abaixo_minimo"] },
  { re: /\babaixo do prazo de reposicao\b/g, indicators: ["estoque_abaixo_prazo"] },
  { re: /\bprodutos?\b/g, indicators: STOCK },
];

/** Palavras de tempo e os períodos de fato com que são compatíveis. */
const PERIOD_WORDS: ReadonlyArray<{ re: RegExp; kinds: readonly LumaPeriodKind[] | null }> = [
  { re: /\bproximos sete dias\b/g, kinds: ["proximos_7_dias"] },
  { re: /\bproxima semana\b/g, kinds: ["proxima_semana"] },
  { re: /\bdesta semana\b|\bate domingo\b/g, kinds: ["semana_atual"] },
  { re: /\bsemana atual\b|\bna semana\b/g, kinds: ["semana_atual"] },
  { re: /\bhoje\b/g, kinds: ["hoje"] },
  { re: /\bamanha\b/g, kinds: ["amanha"] },
  { re: /\bagora\b/g, kinds: ["atual"] },
  // Sem fonte para estes períodos: nunca podem aparecer no corpo.
  { re: /\bontem\b|\bsemana passada\b|\bmes\b|\bmeses\b|\bano\b|\banos\b|\bpassad[oa]\b/g, kinds: null },
];

const CAUSAL = /\bporque\b|\bpor causa\b|\bdevido a\b|\bem razao d|\bpor isso\b|\bcausou\b|\bculpa\b/;
const REVENUE = /\bfaturamento\b|\bfaturad[oa]s?\b|\bfaturou\b/;
const ZERO = /\bnenhum[a]?\b|\bnada\b|\bzero\b/;
const UNAVAILABLE = /\bnao disponivel\b|\bindisponivel\b|\bsem acesso\b/;
const CITATION = /\[(f\d{1,3})\]/g;
const MONEY = /R\$\s?([-−]?\d+(?:[.,]\d+)*)/g;

function representations(fact: LumaFact): Set<string> {
  const out = new Set<string>();
  const shown = formatFactValue(fact).replace(/^R\$\s?/, "");
  out.add(shown);
  out.add(shown.replace(/\./g, ""));
  out.add(String(fact.value));
  if (fact.unit === "cents" && fact.value % 100 === 0) out.add(String(fact.value / 100));
  return out;
}

const clean = (token: string) => token.replace(/[.,]$/, "");

/** Todas as ocorrências de uma expressão (sem `matchAll`, fora do ES2019). */
function allMatches(re: RegExp, text: string): RegExpExecArray[] {
  const global = new RegExp(re.source, "g");
  const out: RegExpExecArray[] = [];
  for (let m = global.exec(text); m; m = global.exec(text)) out.push(m);
  return out;
}

export function verifySemantic(body: string, facts: readonly LumaFact[]): LumaSemanticVerification {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const lines = body.split("\n").map((l) => l.trim());
  const cited: string[] = [];
  // Grupos: um título ("…:") e as linhas até o próximo título. O período do título vale para o grupo.
  let groupStart = -1;
  const groupFacts = (from: number): LumaFact[] => {
    const out: LumaFact[] = [];
    for (let k = from + 1; k < lines.length && !(lines[k].endsWith(":") && !lines[k].includes("[")); k += 1) {
      for (const m of allMatches(CITATION, lines[k])) {
        const f = byId.get(m[1]);
        if (f) out.push(f);
      }
    }
    return out;
  };

  const periodCheck = (text: string, factsInScope: LumaFact[], index: number): LumaSemanticVerification | null => {
    for (const { re, kinds } of PERIOD_WORDS) {
      const matches = text.match(re);
      if (!matches) continue;
      if (!kinds) return { ok: false, reason: "period_mismatch", line: index, detail: matches[0] };
      if (!factsInScope.length || factsInScope.some((f) => !f.periodKind || !kinds.includes(f.periodKind))) {
        return { ok: false, reason: "period_mismatch", line: index, detail: matches[0] };
      }
      text = text.replace(re, " ");
    }
    return null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) continue;
    const folded = foldText(line);
    if (CAUSAL.test(folded)) return { ok: false, reason: "causal_claim", line: index, detail: line };
    if (REVENUE.test(folded)) return { ok: false, reason: "revenue_claim", line: index, detail: line };

    const citations = allMatches(CITATION, line).map((m) => m[1]);
    const unknown = citations.find((id) => !byId.has(id));
    if (unknown) return { ok: false, reason: "unknown_citation", line: index, detail: unknown };
    const lineFacts = citations.map((id) => byId.get(id) as LumaFact);
    const withoutCitations = line.replace(CITATION, " ");
    const numbers = numberTokens(withoutCitations).map(clean);

    // Título de grupo: sem números; período compatível com os fatos do grupo.
    if (!citations.length && line.endsWith(":")) {
      if (numbers.length) return { ok: false, reason: "uncited_number", line: index, detail: numbers[0] };
      groupStart = index;
      const fail = periodCheck(folded, groupFacts(index), index);
      if (fail) return fail;
      continue;
    }

    if (!citations.length) {
      if (numbers.length) return { ok: false, reason: "uncited_number", line: index, detail: numbers[0] };
      if (UNAVAILABLE.test(folded)) continue;
      const claim = CLAIMS.find((c) => new RegExp(c.re.source).test(folded));
      if (claim) return { ok: false, reason: "uncited_claim", line: index, detail: line };
      const fail = periodCheck(folded, [], index);
      if (fail) return fail;
      continue;
    }

    // Unidade e número: "R$ x" só de fato em centavos; os demais números, de contagens citadas.
    const moneyFacts = lineFacts.filter((f) => f.unit === "cents" && f.currency === "BRL");
    const countFacts = lineFacts.filter((f) => f.unit === "count");
    const extra = new Set<string>();
    for (const f of lineFacts) for (const t of numberTokens(`${f.label} ${f.source.period}`)) extra.add(clean(t));
    const moneyTokens: string[] = [];
    for (const m of allMatches(MONEY, withoutCitations)) moneyTokens.push(clean(m[1].replace("−", "-")));
    for (const token of moneyTokens) {
      if (!moneyFacts.some((f) => representations(f).has(token))) {
        return { ok: false, reason: lineFacts.some((f) => representations(f).has(token)) ? "unit_mismatch" : "unknown_number", line: index, detail: token };
      }
    }
    const plain = numberTokens(withoutCitations.replace(MONEY, " ")).map(clean);
    for (const token of plain) {
      if (countFacts.some((f) => representations(f).has(token)) || extra.has(token)) continue;
      return { ok: false, reason: moneyFacts.some((f) => representations(f).has(token)) ? "unit_mismatch" : "unknown_number", line: index, detail: token };
    }

    // Indicador afirmado × indicador citado.
    let rest = folded.replace(/\[f\d{1,3}\]/g, " ");
    const claimed: Array<readonly LumaIndicatorId[]> = [];
    for (const claim of CLAIMS) {
      const re = new RegExp(claim.re.source, "g");
      if (re.test(rest)) {
        claimed.push(claim.indicators);
        rest = rest.replace(new RegExp(claim.re.source, "g"), " ");
      }
    }
    for (const indicators of claimed) {
      if (!lineFacts.some((f) => f.indicator && indicators.includes(f.indicator))) {
        return { ok: false, reason: "claim_mismatch", line: index, detail: indicators.join("|") };
      }
    }

    // "Nenhum" só com fato zero (do indicador afirmado).
    if (ZERO.test(folded)) {
      const relevant = claimed.length ? lineFacts.filter((f) => claimed.some((ids) => f.indicator && ids.includes(f.indicator))) : lineFacts;
      if (!relevant.length || relevant.some((f) => f.value !== 0)) return { ok: false, reason: "zero_mismatch", line: index, detail: line };
    }

    const fail = periodCheck(folded, lineFacts, index);
    if (fail) return fail;
    for (const id of citations) if (!cited.includes(id)) cited.push(id);
  }
  void groupStart;
  return { ok: true, citedFactIds: cited };
}
