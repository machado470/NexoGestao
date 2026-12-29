/**
 * API e Web são publicadas em separado, e a Web pode ficar pronta antes. Ela só abre a porta quando a API já tem as rotas
 * de que depende: até lá o healthcheck não responde e a hospedagem mantém a Web anterior no ar.
 *
 * A sondagem não usa credencial: a API nova recusa a leitura sem sessão (401); a anterior não conhece a rota (404).
 */
export const REQUIRED_API_ROUTE = "/commerce/stock/movements";

/** Maior que o healthcheck da hospedagem (300 s): a publicação fora de ordem falha sozinha, sem trocar a versão no ar. */
const OLD_API_WAIT_MS = 10 * 60_000;
/** API fora do ar não segura a Web: depois disso ela sobe como sempre subiu. */
const UNREACHABLE_WAIT_MS = 30_000;
const INTERVAL_MS = 2_000;

type Probe = "ready" | "old" | "unreachable";
export type GateResult = { status: Probe; waitedMs: number };

async function probe(apiUrl: string): Promise<Probe> {
  try {
    const { status } = await fetch(`${apiUrl}${REQUIRED_API_ROUTE}`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5_000) });
    return status === 404 ? "old" : status >= 500 ? "unreachable" : "ready";
  } catch {
    return "unreachable";
  }
}

export async function waitForApiVersion(
  apiUrl: string,
  { check = probe, now = Date.now, sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)), log = console.log as (message: string) => void } = {}
): Promise<GateResult> {
  const started = now();
  let unreachableSince: number | null = null;
  let announced = false;
  for (;;) {
    const status = await check(apiUrl);
    const at = now();
    const waitedMs = at - started;
    if (status === "ready") return { status, waitedMs };
    unreachableSince = status === "unreachable" ? unreachableSince ?? at : null;
    if (waitedMs >= OLD_API_WAIT_MS || (unreachableSince !== null && at - unreachableSince >= UNREACHABLE_WAIT_MS)) return { status, waitedMs };
    if (status === "old" && !announced) {
      announced = true;
      log(`[web] a API publicada ainda não tem ${REQUIRED_API_ROUTE}; aguardando a versão nova antes de atender`);
    }
    await sleep(INTERVAL_MS);
  }
}
