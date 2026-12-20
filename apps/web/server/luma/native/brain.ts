/**
 * LumaBrain — interface da inteligência da Luma (L1-C).
 *
 * Separa O QUE a Luma faz (interpretar, planejar, redigir, verificar) de COMO. A L1-C tem uma única
 * implementação ligada: a nativa, determinística, sem modelo e sem chamada externa. Um modelo local
 * aberto só poderia ser outra implementação desta interface depois de benchmark aprovado pelo
 * proprietário; nenhuma implementação pode pular a verificação semântica nem ler dados por conta
 * própria (as leituras são do motor, pelo catálogo).
 */
import type { LumaFact } from "../facts";
import type { LumaRole } from "../tools";
import { interpretQuestion, type LumaInterpretation } from "./interpret";
import { LUMA_LEXICON_VERSION } from "./lexicon";
import { planQuestion, type LumaPlan, type LumaPlanStep } from "./plan";
import { headingFor, nonDataText, sentenceFor, unsupportedFilterNotes, unsupportedNotes } from "./templates";
import { verifySemantic, type LumaSemanticVerification } from "./verify";
import { indicatorSpec } from "./capabilities";
import type { LumaIndicatorId } from "./types";

export type LumaStepResult =
  | {
      step: LumaPlanStep;
      status: "ok";
      facts: LumaFact[];
      notes: string[];
      /** Indicadores retirados pelos direitos comerciais: fora do plano (`plan`) ou direitos ilegíveis (`unknown`). */
      withheld: Array<{ indicator: LumaIndicatorId; reason: "plan" | "unknown" }>;
    }
  | { step: LumaPlanStep; status: "sem_permissao" | "modulo_nao_contratado" | "indisponivel" };

export type LumaComposition = {
  /** Corpo verificado (frases com citações e títulos). */
  body: string;
  /** Avisos sem números (perfil, período, moeda, plano). Ficam fora da verificação. */
  notes: string[];
  /** Fatos usados no corpo. */
  used: LumaFact[];
};

export type LumaBrain = {
  readonly id: "native";
  readonly version: string;
  interpret(question: string): LumaInterpretation;
  plan(interpretation: LumaInterpretation, role: LumaRole | null): LumaPlan;
  /** Texto para planos sem leitura de dados (saudação, ajuda, esclarecimento, fora do escopo…). */
  respondWithoutData(plan: LumaPlan, interpretation: LumaInterpretation): string;
  compose(plan: LumaPlan, results: LumaStepResult[]): LumaComposition;
  verify(body: string, facts: readonly LumaFact[]): LumaSemanticVerification;
};

const FAILURE_TEXT = {
  sem_permissao: "seu perfil não tem acesso a esses dados",
  modulo_nao_contratado: "esse módulo não está incluído no plano da empresa",
  indisponivel: "não consegui consultar os dados agora",
} as const;

/** Indicadores em foco num passo: os pedidos, ou todos menos os negados. */
export function focusOf(step: LumaPlanStep): LumaIndicatorId[] {
  return step.indicators.length ? step.indicators : step.capability.indicators.map((i) => i.id).filter((id) => !step.excludedIndicators.includes(id));
}

function composeNative(plan: LumaPlan, results: LumaStepResult[]): LumaComposition {
  const lines: string[] = [];
  const notes: string[] = [];
  const used: LumaFact[] = [];
  for (const result of results) {
    const { step } = result;
    if (result.status !== "ok") {
      notes.push(`${step.capability.title}: ${FAILURE_TEXT[result.status]}.`);
      continue;
    }
    const focus = focusOf(step);
    const chosen = result.facts.filter((f) => f.indicator && focus.includes(f.indicator));
    const groupLines: string[] = [];
    for (const fact of chosen) groupLines.push(sentenceFor(fact));
    // Indicador PEDIDO sem fato (restrito, nulo ou fora do plano da empresa): nunca vira zero.
    for (const id of step.indicators) {
      if (chosen.some((f) => f.indicator === id)) continue;
      groupLines.push(`• ${indicatorSpec(id).indicator.label}: não disponível.`);
    }
    if (groupLines.length) {
      lines.push(headingFor(step.capability, step.period), ...groupLines);
      used.push(...chosen);
    }
    notes.push(...result.notes);
    // Só avisa quando o indicador retirado fazia parte do que foi pedido.
    const withheld = result.withheld.filter((w) => focus.includes(w.indicator));
    if (withheld.some((w) => w.reason === "plan")) notes.push(`Parte dos dados de ${step.capability.title.toLowerCase()} não está incluída no plano da empresa.`);
    if (withheld.some((w) => w.reason === "unknown")) notes.push(`Parte dos dados de ${step.capability.title.toLowerCase()} não pôde ser conferida agora e ficou de fora.`);
    if (step.revenueTerm) notes.push("Faturamento (o valor faturado) ainda não está entre as minhas consultas; mostrei o que foi recebido.");
  }
  if (plan.refused.length) notes.push("Parte do que você pediu não está disponível para o seu perfil.");
  notes.push(...unsupportedNotes(plan));
  notes.push(...unsupportedFilterNotes(plan));
  if (plan.dropped.length) notes.push("Respondi parte das consultas para não passar do limite por pergunta; pergunte as outras em seguida.");
  if (plan.missingIndicator) notes.push("Lucro, despesas, custos, saldo e caixa ainda não estão entre as minhas consultas.");
  return { body: lines.join("\n"), notes: [...new Set(notes)].filter((n) => !/\d/.test(n)), used };
}

export const nativeLumaBrain: LumaBrain = {
  id: "native",
  version: `native-${LUMA_LEXICON_VERSION}`,
  interpret: interpretQuestion,
  plan: planQuestion,
  respondWithoutData: (plan, interpretation) => nonDataText(plan, interpretation.ambiguous),
  compose: composeNative,
  verify: verifySemantic,
};
