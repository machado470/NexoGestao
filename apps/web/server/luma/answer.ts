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

export type LumaAnswer = {
  status: LumaAnswerStatus;
  text: string;
  sources: LumaAnswerSource[];
};
