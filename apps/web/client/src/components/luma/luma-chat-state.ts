/**
 * Luma L1-B — estado da conversa na tela (somente em memória do componente).
 *
 * Nada é salvo no armazenamento do navegador: fechar ou recarregar a página apaga a conversa.
 * O BFF não recebe o histórico. Desde a L1-D1, o servidor guarda só a estrutura dos três últimos
 * turnos (consultas e períodos, sem texto nem valores) por 15 minutos, ligada a um id aleatório da
 * conversa que a tela troca ao recarregar ou ao limpar.
 */
import type { Role } from "@/lib/rbac";

export const LUMA_QUESTION_MAX_LENGTH = 500;
export const LUMA_MAX_MESSAGES = 20;

export type LumaAnswerStatus = "answered" | "facts_only" | "no_data" | "limit" | "disabled" | "unavailable";

export type LumaSource = {
  tool: "resumo_painel" | "recebimentos" | "ordens_servico" | "agenda" | "estoque";
  route: string;
  period: string;
  facts: Array<{ id: string; label: string; value: string }>;
};

export type LumaAnswer = { status: LumaAnswerStatus; text: string; sources: LumaSource[] };

export type LumaChatMessage =
  | { id: string; from: "user"; text: string }
  | { id: string; from: "luma"; status: LumaAnswerStatus | "error"; text: string; sources: LumaSource[]; question?: string };

export type LumaChatState = { messages: LumaChatMessage[]; pending: boolean; sequence: number };

export type LumaChatAction =
  | { type: "ask"; question: string }
  | { type: "answer"; answer: LumaAnswer }
  | { type: "fail"; question: string }
  | { type: "clear" };

export const LUMA_ERROR_TEXT = "Não consegui falar com a Luma agora. Verifique a conexão e tente novamente.";

export const initialLumaChatState: LumaChatState = { messages: [], pending: false, sequence: 0 };

/** Pergunta válida para envio: sem espaços nas pontas, de 1 a 500 caracteres. */
export function normalizeQuestion(raw: string): string | null {
  const question = raw.trim();
  return question && question.length <= LUMA_QUESTION_MAX_LENGTH ? question : null;
}

function keep(messages: LumaChatMessage[]): LumaChatMessage[] {
  return messages.length > LUMA_MAX_MESSAGES ? messages.slice(messages.length - LUMA_MAX_MESSAGES) : messages;
}

export function lumaChatReducer(state: LumaChatState, action: LumaChatAction): LumaChatState {
  switch (action.type) {
    case "ask": {
      const question = normalizeQuestion(action.question);
      if (!question || state.pending) return state;
      const sequence = state.sequence + 1;
      return { pending: true, sequence, messages: keep([...state.messages, { id: `u${sequence}`, from: "user", text: question }]) };
    }
    case "answer": {
      const sequence = state.sequence + 1;
      const { status, text, sources } = action.answer;
      return { pending: false, sequence, messages: keep([...state.messages, { id: `l${sequence}`, from: "luma", status, text, sources }]) };
    }
    case "fail": {
      const sequence = state.sequence + 1;
      return {
        pending: false,
        sequence,
        messages: keep([...state.messages, { id: `l${sequence}`, from: "luma", status: "error", text: LUMA_ERROR_TEXT, sources: [], question: action.question }]),
      };
    }
    case "clear":
      return state.pending ? state : initialLumaChatState;
    default:
      return state;
  }
}

/** Selo de cada situação da resposta. `answered` não tem selo. */
export const LUMA_STATUS_LABEL: Record<LumaAnswerStatus | "error", string | null> = {
  answered: null,
  facts_only: "Números da fonte",
  no_data: "Sem dados",
  limit: "Limite de uso",
  disabled: "Indisponível",
  unavailable: "Indisponível",
  error: "Falha de conexão",
};

/** Sugestões só com consultas que o papel pode fazer (as mesmas ferramentas liberadas no servidor). */
export function lumaSuggestions(role: Role | null | undefined): string[] {
  const finance = role === "ADMIN" || role === "MANAGER";
  const list = ["Como está minha agenda hoje?", "Quantas ordens de serviço estão atrasadas?"];
  if (finance) list.push("Quanto recebi esta semana?");
  if (role === "ADMIN") list.push("Preciso repor o estoque?");
  return role === "ADMIN" || role === "MANAGER" || role === "STAFF" || role === "VIEWER" ? list : [];
}
