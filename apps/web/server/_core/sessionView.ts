import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { SESSION_VIEW_HEADER } from "@shared/session-view";

/** Identifica a sessão sem revelar o cookie: resumo de um token assinado, que não se reverte nem serve para entrar. */
export const sessionViewOf = (token: string) => createHash("sha256").update(`nexo-session-view:${token}`).digest("hex").slice(0, 32);

/**
 * A tela foi aberta em outra sessão? Cookie e cabeçalho chegam no mesmo pedido, então não há intervalo entre conferir e
 * gravar. Sem cabeçalho (página aberta antes desta versão) vale só o cookie, como antes.
 */
export function isOtherSessionView(headers: IncomingHttpHeaders | undefined, token: string | null): boolean {
  const view = headers?.[SESSION_VIEW_HEADER];
  return typeof view === "string" && token !== null && view !== sessionViewOf(token);
}
