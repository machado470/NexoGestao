/**
 * Luma — contrato da resposta ao navegador (o mesmo desde a L1-A; a interface aprovada na L1-B o consome).
 */
import type { LumaToolName } from "./facts";

export type LumaAnswerStatus = "answered" | "facts_only" | "no_data" | "limit" | "disabled" | "unavailable";

export type LumaAnswerSource = {
  tool: LumaToolName;
  route: string;
  period: string;
  facts: Array<{ id: string; label: string; value: string }>;
};

/**
 * §15.9 — motivo específico de um bloqueio (limite diário, concorrência, indisponibilidade, proteção de
 * recursos), para a tela e o Laboratório distinguirem os casos. Opcional: respostas normais não têm.
 */
export const LUMA_BLOCK_REASONS = [
  "disabled",
  "user_daily_limit",
  "organization_daily_limit",
  "reads_limit",
  "busy_user",
  "busy_organization",
  "busy_global",
  "process_inflight",
  "resource_protection",
  "breaker_open",
  "usage_unavailable",
] as const;
export type LumaBlockReason = (typeof LUMA_BLOCK_REASONS)[number];

/** §15.9 — consumo do dia (no bloqueio por limite diário). */
export type LumaUsageInfo = { quota: number; consumed: number; remaining: number; renewsAt: string; tester: boolean };

export type LumaAnswer = {
  status: LumaAnswerStatus;
  text: string;
  sources: LumaAnswerSource[];
  reason?: LumaBlockReason;
  usage?: LumaUsageInfo;
};
