const KEY = "nexo:stale-build-reload";
const WINDOW_MS = 60_000;

/**
 * Depois de uma publicação, uma aba antiga pede arquivos que não existem mais e a página não abre.
 * Recarregar busca a versão nova. Só uma vez por minuto: se a falha for de rede, não vira laço.
 */
export function shouldReloadStaleBuild(storage: Pick<Storage, "getItem" | "setItem">, now: number): boolean {
  try {
    const last = Number(storage.getItem(KEY) ?? 0);
    if (Number.isFinite(last) && last > 0 && now - last < WINDOW_MS) return false;
    storage.setItem(KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

export function installStaleBuildRecovery(target: Window = window) {
  target.addEventListener("vite:preloadError", event => {
    if (!shouldReloadStaleBuild(target.sessionStorage, Date.now())) return;
    event.preventDefault();
    target.location.reload();
  });
}

/** O servidor não conhece a consulta: a Web voltou para uma versão anterior e esta aba ficou à frente dela. */
export function isMissingProcedure(error: unknown) {
  const { data, message } = (error ?? {}) as { data?: { code?: string } | null; message?: string };
  return data?.code === "NOT_FOUND" && /^No procedure found on path /.test(message ?? "");
}

/** Busca a versão que está no ar. Com uma janela aberta não recarrega: o que foi digitado não pode se perder. */
export function reloadOutdatedTab(target: Window = window) {
  if (target.document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
  if (shouldReloadStaleBuild(target.sessionStorage, Date.now())) target.location.reload();
}
