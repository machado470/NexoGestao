/**
 * Base de aprendizados versionada da Luma (Plano Mestre §15.9).
 *
 * Cada falha confirmada (no Laboratório, numa auditoria ou numa revisão) vira um caso PERMANENTE de
 * regressão aqui, com a origem e a versão em que foi corrigida. Nada muda sozinho a partir de
 * feedback: uma pessoa avalia no Laboratório, exporta o caso ("Gerar caso de regressão"), decide o
 * comportamento esperado e o adiciona aqui junto da correção. `learning-cases.test.ts` roda todos.
 *
 * Fica separado de `eval-cases.ts` (conjunto L1-C congelado) e do conjunto cego (fora do repositório).
 */
import type { EvalCase } from "./eval-cases";

export type LumaLearningCase = EvalCase & {
  /** De onde veio: `laboratorio:<id>`, `auditoria:<lote>` ou `revisao:<PR>`. */
  origin: string;
  /** Classe do erro original (mesma taxonomia do Laboratório). */
  errorClass: "interpretacao" | "periodo" | "indicador" | "permissao" | "fonte" | "resposta" | "esclarecimento" | "fora_escopo" | "desempenho" | "outro";
  /** Versão do léxico em que o comportamento esperado passou a valer. */
  sinceLexicon: string;
};

const A = "ADMIN" as const;
const S = "STAFF" as const;

export const LUMA_LEARNING_CASES: readonly LumaLearningCase[] = [
  // Auditoria de cobertura do lote §15.9: pedidos de orientação viravam "não faço ações" sem dizer onde fazer.
  { id: "a001", split: "test", role: A, question: "como cadastro um cliente?", kind: "guide", origin: "auditoria:15.9", errorClass: "fora_escopo", sinceLexicon: "1.3.0" },
  { id: "a002", split: "test", role: A, question: "como faço para emitir uma cobrança", kind: "guide", origin: "auditoria:15.9", errorClass: "fora_escopo", sinceLexicon: "1.3.0" },
  { id: "a003", split: "test", role: S, question: "como agendar um atendimento", kind: "guide", origin: "auditoria:15.9", errorClass: "fora_escopo", sinceLexicon: "1.3.0" },
  { id: "a004", split: "test", role: A, question: "me ajuda a criar uma ordem de serviço", kind: "guide", origin: "auditoria:15.9", errorClass: "fora_escopo", sinceLexicon: "1.3.0" },
  // "Onde vejo o estoque" lia o estoque em vez de apontar a tela.
  { id: "a005", split: "test", role: A, question: "onde vejo o estoque", kind: "guide", origin: "auditoria:15.9", errorClass: "interpretacao", sinceLexicon: "1.3.0" },
  // "Prever" lia recebimentos da semana: projeção é fora do escopo, não consulta.
  { id: "a006", split: "test", role: A, question: "pode prever meu faturamento", kind: "out_of_scope", origin: "auditoria:15.9", errorClass: "fora_escopo", sinceLexicon: "1.3.0" },
  // Comparação explícita pedia "um período por vez" mesmo com os dois períodos na fonte.
  { id: "a007", split: "test", role: A, question: "compare a agenda de hoje com amanhã", kind: "answer", capabilities: ["agenda"], origin: "auditoria:15.9", errorClass: "esclarecimento", sinceLexicon: "1.3.0" },
  { id: "a008", split: "test", role: A, question: "agenda hoje vs amanhã", kind: "answer", capabilities: ["agenda"], origin: "auditoria:15.9", errorClass: "esclarecimento", sinceLexicon: "1.3.0" },
  // Guardas: "como está" continua consulta; dois períodos sem comparação continuam pedindo um.
  { id: "a009", split: "test", role: A, question: "como está a agenda de hoje?", kind: "answer", capabilities: ["agenda"], origin: "auditoria:15.9", errorClass: "interpretacao", sinceLexicon: "1.3.0" },
  { id: "a010", split: "test", role: A, question: "agenda de hoje e amanhã", kind: "clarify", origin: "auditoria:15.9", errorClass: "esclarecimento", sinceLexicon: "1.3.0" },
];
