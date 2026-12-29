/**
 * API e Web são publicadas em separado, e a Web pode ficar pronta antes. Ela só abre a porta quando a API já tem as rotas
 * de que depende: até lá o healthcheck não responde e a hospedagem mantém a Web anterior no ar.
 *
 * A sondagem não usa credencial. Só uma resposta prova que a rota existe: a recusa por falta de sessão (401), no formato
 * da própria API e para este caminho. Página de proxy, limite de requisições, redirecionamento, erro interno e até um 200
 * não provam nada.
 */
/**
 * Precisa ser desconhecida pela API anterior. `/commerce/suppliers/directory` não serviria: lá ela cai em `suppliers/:id`,
 * que também recusa sem sessão, e a versão antiga passaria por nova.
 */
export const REQUIRED_API_ROUTE = "/commerce/stock/restock/draft";

/** Maior que o healthcheck da hospedagem (300 s): a publicação fora de ordem falha sozinha, sem trocar a versão no ar. */
const MAX_WAIT_MS = 10 * 60_000;
/** Sem nenhuma resposta desde o início, a API está fora do ar: não há versão a esperar, e a Web sobe como sempre subiu. */
const NO_ANSWER_WAIT_MS = 30_000;
const INTERVAL_MS = 2_000;

/** `old`: a API respondeu que não conhece a rota. `unproven`: alguém respondeu, sem provar nada. `silent`: ninguém respondeu. */
export type Probe = "ready" | "old" | "unproven" | "silent";
export type GateResult = { status: "ready" | "silent"; waitedMs: number };

/** A resposta é da API, e não de um proxy no caminho: envelope de erro com o caminho pedido. */
function fromApi(body: unknown) {
  if (typeof body !== "object" || body === null) return false;
  const { success, path } = body as { success?: unknown; path?: unknown };
  return success === false && typeof path === "string" && path.split("?")[0].endsWith(REQUIRED_API_ROUTE);
}

export async function probeApi(apiUrl: string): Promise<Probe> {
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${REQUIRED_API_ROUTE}`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5_000) });
  } catch {
    return "silent";
  }
  const body: unknown = await response.json().catch(() => null);
  if (!fromApi(body)) return "unproven";
  return response.status === 401 ? "ready" : response.status === 404 ? "old" : "unproven";
}

export async function waitForApiVersion(
  apiUrl: string,
  {
    check = probeApi,
    now = Date.now,
    sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
    log = console.log as (message: string) => void,
    exit = process.exit as (code: number) => never,
  } = {}
): Promise<GateResult> {
  const started = now();
  // Uma resposta sem prova basta para segurar a porta até o fim: a API existe, e uma queda depois disso não a torna compatível.
  let held = false;
  for (;;) {
    const status = await check(apiUrl);
    const waitedMs = now() - started;
    if (status === "ready") return { status, waitedMs };
    if (status !== "silent" && !held) {
      held = true;
      log(`[web] a API publicada não comprovou ${REQUIRED_API_ROUTE} (${status}); aguardando a versão nova antes de atender`);
    }
    if (!held && waitedMs >= NO_ANSWER_WAIT_MS) return { status: "silent", waitedMs };
    if (waitedMs >= MAX_WAIT_MS) {
      log(`[web] ERRO: a API não comprovou ${REQUIRED_API_ROUTE} em ${Math.round(waitedMs / 1000)} s (última sondagem: ${status}). Publique a API antes da Web. Encerrando sem abrir a porta.`);
      return exit(1);
    }
    await sleep(INTERVAL_MS);
  }
}
