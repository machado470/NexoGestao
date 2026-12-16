/**
 * Laboratório Luma (Plano Mestre §15.9) — lógica pura da tela: rótulos, motivos e formatação.
 * Sem dados de empresa além do que a API devolve para a própria empresa, só no modo de teste.
 */
export type LumaLabVerdict = "correct" | "incorrect" | "incomplete" | "ambiguous";
export type LumaLabErrorClass =
  | "interpretacao"
  | "periodo"
  | "indicador"
  | "permissao"
  | "fonte"
  | "resposta"
  | "esclarecimento"
  | "fora_escopo"
  | "desempenho"
  | "outro";

export type LumaLabRecord = {
  id: string;
  at: string;
  question: string;
  role: string;
  status: string;
  text: string;
  plan: string | null;
  capabilities: string[];
  periods: string[];
  sources: string[];
  context: string | null;
  verification: string | null;
  readsReserved: number;
  readsUsed: number;
  latencyMs: number;
  brain: string;
  lexicon: string;
  feedback?: { verdict: LumaLabVerdict; errorClass?: LumaLabErrorClass; note?: string; at: string };
};

export const VERDICT_LABEL: Record<LumaLabVerdict, string> = {
  correct: "Correto",
  incorrect: "Incorreto",
  incomplete: "Incompleto",
  ambiguous: "Ambíguo",
};

export const ERROR_CLASS_LABEL: Record<LumaLabErrorClass, string> = {
  interpretacao: "Interpretação",
  periodo: "Período",
  indicador: "Indicador",
  permissao: "Permissão",
  fonte: "Fonte",
  resposta: "Texto da resposta",
  esclarecimento: "Esclarecimento",
  fora_escopo: "Fora do escopo",
  desempenho: "Desempenho",
  outro: "Outro",
};

/** Motivo do bloqueio, como a pessoa entende (limite, concorrência, indisponibilidade, proteção). */
export const BLOCK_REASON_LABEL: Record<string, string> = {
  disabled: "Luma desligada",
  user_daily_limit: "Limite diário do usuário",
  organization_daily_limit: "Limite diário da empresa",
  reads_limit: "Limite diário de consultas da empresa",
  busy_user: "Concorrência: pergunta anterior em andamento",
  busy_organization: "Concorrência: muitas perguntas na empresa",
  busy_global: "Concorrência: plataforma ocupada",
  process_inflight: "Proteção de recursos: servidor ocupado",
  resource_protection: "Proteção de recursos: memória ou processamento",
  breaker_open: "Indisponível: disjuntor aberto",
  usage_unavailable: "Indisponível: controle de uso fora do ar",
};

export const PLAN_LABEL: Record<string, string> = {
  answer: "Consulta",
  explain: "Explicação",
  clarify: "Esclarecimento",
  refuse_role: "Sem permissão",
  unsupported_period: "Período sem fonte",
  unsupported_filter: "Recorte sem fonte",
  out_of_scope: "Fora do escopo",
  help: "Ajuda",
  greeting: "Saudação",
};

export function verdictTone(verdict?: LumaLabVerdict): "success" | "danger" | "warning" | "neutral" {
  if (!verdict) return "neutral";
  if (verdict === "correct") return "success";
  if (verdict === "incorrect") return "danger";
  return "warning";
}

export function percent(value: number | null | undefined): string {
  return typeof value === "number" ? `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%` : "—";
}

export function millis(value: number | null | undefined): string {
  return typeof value === "number" ? `${Math.round(value)} ms` : "—";
}

/** Feedback válido: "correto" não precisa de classe; os demais precisam. */
export function canSubmitFeedback(verdict: LumaLabVerdict | null, errorClass: LumaLabErrorClass | null): boolean {
  if (!verdict) return false;
  return verdict === "correct" || errorClass !== null;
}
