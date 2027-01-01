import { useEffect } from "react";

const TIMER_CHUNK_MS = 60 * 60_000;
const READ_RETRY_BASE_MS = 30_000;
const READ_RETRY_CAP_MS = 5 * 60_000;

/** `Retry-After` em segundos ou data HTTP. Ausente, inválido ou já vencido: nulo, e quem chama usa a própria espera. */
export function retryAfterMs(raw: string | null | undefined, now = Date.now()): number | null {
  const value = raw?.trim() ?? "";
  if (/^\d{1,9}$/.test(value)) return Number(value) > 0 ? Number(value) * 1_000 : null;
  if (!/ GMT$/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && at > now ? at - now : null;
}

/** Espera o prazo inteiro, em parcelas que cabem no temporizador do navegador. Cancelar encerra na hora. */
export async function waitUntil(deadline: number, signal: AbortSignal): Promise<void> {
  while (!signal.aborted && Date.now() < deadline) {
    await new Promise<void>(resolve => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
      const timer = setTimeout(finish, Math.min(deadline - Date.now(), TIMER_CHUNK_MS));
      signal.addEventListener("abort", finish, { once: true });
    });
  }
}

type FailedRead = { isError: boolean; error: unknown; errorUpdatedAt: number; errorUpdateCount: number };

/** Quando uma leitura recusada pode ser refeita. Acesso negado (401/403) não volta sozinho. */
export function nextReadAttemptAt(query: FailedRead): number | null {
  if (!query.isError) return null;
  const data = (query.error as { data?: { httpStatus?: number; retryAfterSeconds?: number } } | null)?.data;
  if (data?.httpStatus === 401 || data?.httpStatus === 403) return null;
  const asked = data?.retryAfterSeconds;
  const wait = typeof asked === "number" && asked > 0
    ? asked * 1_000
    : Math.min(READ_RETRY_CAP_MS, READ_RETRY_BASE_MS * 2 ** Math.max(0, Math.min(query.errorUpdateCount, 8) - 1));
  return query.errorUpdatedAt + wait;
}

export const isWaitingToRead = (query: FailedRead, now = Date.now()) => (nextReadAttemptAt(query) ?? 0) > now;

/** Refaz a leitura quando o prazo termina; desmontar ou receber resposta cancela. */
export function useReadAfterWait(query: FailedRead & { refetch: () => unknown }) {
  const at = nextReadAttemptAt(query);
  const { refetch } = query;
  useEffect(() => {
    if (at === null) return;
    const abort = new AbortController();
    void waitUntil(at, abort.signal).then(() => { if (!abort.signal.aborted) void refetch(); });
    return () => abort.abort();
  }, [at, refetch]);
}
