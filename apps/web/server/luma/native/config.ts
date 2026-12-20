/**
 * Luma Native — configuração do BFF (L1-C). `LUMA_CHAT_ENABLED` continua desligado por padrão.
 * Nenhuma variável de provedor de IA é lida aqui.
 */
import type { LumaNativeConfig } from "./engine";

function positiveInt(raw: string | undefined, fallback: number, max: number): number {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

export function readLumaNativeConfig(env: NodeJS.ProcessEnv = process.env): LumaNativeConfig {
  return {
    enabled: (env.LUMA_CHAT_ENABLED ?? "").trim().toLowerCase() === "true",
    timeoutMs: positiveInt(env.LUMA_TIMEOUT_MS, 8_000, 20_000),
    maxInFlightPerProcess: positiveInt(env.LUMA_MAX_INFLIGHT_PER_PROCESS, 16, 64),
  };
}
