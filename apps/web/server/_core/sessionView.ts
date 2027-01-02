import { createHash } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { PAGE_OUTDATED_MESSAGE, SESSION_CHANGED_MESSAGE, SESSION_VIEW_HEADER } from "@shared/session-view";

/** Identifica a sessão sem revelar o cookie: resumo de um token assinado, que não se reverte nem serve para entrar. */
export const sessionViewOf = (token: string) => createHash("sha256").update(`nexo-session-view:${token}`).digest("hex").slice(0, 32);

/**
 * Motivo para recusar o pedido, ou nulo. Cookie e cabeçalho chegam juntos, então não há intervalo entre conferir e gravar.
 * Sem cabeçalho a página é anterior à marca: não há como saber de quem é o que está na tela, e ela precisa recarregar.
 */
export function sessionViewRefusal(headers: IncomingHttpHeaders | undefined, token: string | null): string | null {
  if (token === null) return null; // sem login quem responde é a autenticação
  const view = headers?.[SESSION_VIEW_HEADER];
  if (view === undefined) return PAGE_OUTDATED_MESSAGE;
  return view === sessionViewOf(token) ? null : SESSION_CHANGED_MESSAGE;
}
