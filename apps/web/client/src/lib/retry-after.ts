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

/**
 * Espera antes de perguntar de novo quem está conectado. O prazo pedido pelo servidor vale inteiro; sem prazo, a espera
 * cresce até 30 s e a volta da conexão a encerra.
 */
export async function waitToConfirmSession(error: unknown, attempt: number, signal: AbortSignal): Promise<void> {
  const asked = (error as { data?: { retryAfterSeconds?: unknown } } | null)?.data?.retryAfterSeconds;
  if (typeof asked === "number" && asked > 0) return waitUntil(Date.now() + asked * 1_000 + Math.round(Math.random() * Math.min(5_000, asked * 100)), signal);
  const wait = new AbortController(), stop = () => wait.abort();
  signal.addEventListener("abort", stop, { once: true }); window.addEventListener("online", stop);
  try { await waitUntil(Date.now() + Math.min(30_000, 2_000 * 2 ** Math.min(attempt, 4)), wait.signal); }
  finally { signal.removeEventListener("abort", stop); window.removeEventListener("online", stop); }
}

type FailedRead = { isError: boolean; error: unknown; errorUpdatedAt: number; errorUpdateCount: number };

const askedSeconds = ({ error }: FailedRead): number | undefined => {
  const asked = (error as { data?: { retryAfterSeconds?: number } } | null)?.data?.retryAfterSeconds;
  return typeof asked === "number" && asked > 0 ? asked : undefined;
};

/** Quando uma leitura recusada pode ser refeita. Acesso negado (401/403) não volta sozinho. */
export function nextReadAttemptAt(query: FailedRead): number | null {
  if (!query.isError) return null;
  const status = (query.error as { data?: { httpStatus?: number } } | null)?.data?.httpStatus;
  if (status === 401 || status === 403) return null;
  const asked = askedSeconds(query);
  // O acréscimo só soma, para várias abas não voltarem juntas. Sai do instante da falha: não muda a cada desenho da tela.
  const spread = (query.errorUpdatedAt % 997) / 997;
  const wait = asked !== undefined
    ? asked * 1_000
    : Math.min(READ_RETRY_CAP_MS, READ_RETRY_BASE_MS * 2 ** Math.max(0, Math.min(query.errorUpdateCount, 8) - 1));
  return query.errorUpdatedAt + wait + Math.round(spread * (asked !== undefined ? Math.min(5_000, wait * 0.1) : wait * 0.2));
}

/** Só o prazo pedido pelo servidor segura a tentativa manual; outras falhas podem ser refeitas na hora. */
export const isWaitingToRead = (query: FailedRead, now = Date.now()) =>
  query.isError && askedSeconds(query) !== undefined && query.errorUpdatedAt + askedSeconds(query)! * 1_000 > now;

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
