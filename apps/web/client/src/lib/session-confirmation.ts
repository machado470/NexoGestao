import { waitToConfirmSession, waitUntil } from "./retry-after";

/** `changed`: perguntando. `unanswered`: servidor sem resposta. `stalled`: sem resposta há várias tentativas. `denied`: recusa repetida (403). */
export type ConfirmationPhase = "changed" | "unanswered" | "stalled" | "denied";

type Deps<Session> = {
  /** Quem está conectado agora, direto do servidor. Nulo: ninguém. */
  read: () => Promise<Session | null>;
  isSignedOut: (error: unknown) => boolean;
  /** Abre uma conferência: a aba para de ler e gravar até `settle`. Devolve o número dela. */
  begin: () => number;
  epoch: () => number;
  settle: (session: Session | null, number: number) => void;
  onPhase: (phase: ConfirmationPhase | false) => void;
};

/** Recusas ou falhas seguidas antes de dizer à pessoa o que está acontecendo e oferecer uma saída. */
export const CONFIRMATION_PATIENCE = 3;
const MIN_INTERVAL_MS = 2_000;
const httpStatusOf = (error: unknown) => (error as { data?: { httpStatus?: unknown } } | null)?.data?.httpStatus;

/**
 * Descobre de quem é a sessão sem apagar nada. Só o servidor decide: 401 ou ninguém conectado encerra; falta de resposta
 * espera e pergunta de novo; 403 pode ser passageiro, então é repetido poucas vezes e depois para, à espera da pessoa.
 */
export function createSessionConfirmation<Session>({ read, isSignedOut, begin, epoch, settle, onPhase }: Deps<Session>) {
  let running = false, again = false, stopped = new AbortController();

  // Um chamado com a pergunta já em trânsito descarta a resposta: ela pode ser de antes da mudança.
  const askAgain = () => { again = true; };
  let wakeUp = askAgain;
  /** Pergunta já, sem furar o prazo pedido pelo servidor nem repetir mais que uma vez a cada 2 s. */
  const wake = () => wakeUp();
  const untilWoken = () => new Promise<void>(resolve => {
    wakeUp = resolve; stopped.signal.addEventListener("abort", () => resolve(), { once: true });
  });
  const pause = async (error: unknown, attempt: number) => {
    const early = new AbortController(), stop = () => early.abort();
    const asked = (error as { data?: { retryAfterSeconds?: unknown } } | null)?.data?.retryAfterSeconds;
    if (typeof asked !== "number") wakeUp = stop;
    stopped.signal.addEventListener("abort", stop, { once: true });
    try { await waitToConfirmSession(error, attempt, early.signal); } finally { wakeUp = askAgain; stopped.signal.removeEventListener("abort", stop); }
  };

  const run = async (unanswered?: { error: unknown }) => {
    if (running) return;
    running = true; stopped = new AbortController();
    const number = begin(), current = () => !stopped.signal.aborted && number === epoch();
    let failure = unanswered, attempt = 0, refusals = 0, lastAsked = 0;
    onPhase(failure ? "unanswered" : "changed");
    try {
      while (current()) {
        if (failure) {
          refusals = httpStatusOf(failure.error) === 403 ? refusals + 1 : 0;
          if (refusals >= CONFIRMATION_PATIENCE) { onPhase("denied"); await untilWoken(); wakeUp = askAgain; onPhase("changed"); }
          else { onPhase(attempt >= CONFIRMATION_PATIENCE ? "stalled" : "unanswered"); await pause(failure.error, attempt); }
          attempt++;
        }
        await waitUntil(lastAsked + MIN_INTERVAL_MS, stopped.signal);
        if (!current()) return;
        lastAsked = Date.now(); again = false;
        try {
          const session = await read();
          if (again) { failure = undefined; continue; }
          if (current()) settle(session, number);
          return;
        } catch (error) {
          if (again) { failure = undefined; continue; }
          if (isSignedOut(error)) { if (current()) settle(null, number); return; }
          failure = { error };
        }
      }
    } finally { running = false; onPhase(false); }
  };
  return { run, wake, stop: () => stopped.abort(), isRunning: () => running };
}
