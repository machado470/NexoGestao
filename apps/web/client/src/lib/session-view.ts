import type { TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { isSessionChangedError, SESSION_VIEW_HEADER, SESSION_VIEW_PENDING } from "@shared/session-view";
import type { AppRouter } from "../../../server/routers";

/** Sessão confirmada desta aba. Indefinida antes da primeira confirmação e sem ninguém conectado. */
let view: string | undefined;
/** Aumenta quando a pessoa, a empresa ou o papel mudam: o que foi pedido antes não pertence mais a esta aba. */
let generation = 0;
const listeners = new Set<() => void>();

export const pinSessionView = (next: string | undefined) => { view = next; };
export const currentSessionView = () => view;
/** Não se sabe quem está conectado: o servidor recusa o que sair daqui, inclusive se o cookie já for outro. */
export const holdSessionView = () => { view = SESSION_VIEW_PENDING; };
export const dropPreviousPerson = () => { generation++; };

export function onSessionChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const reportSessionChanged = () => listeners.forEach(listener => listener());

type Op = { path: string; context: Record<string, unknown> };
/** A sessão é a do momento em que o pedido nasceu, não a do envio: o lote pode sair depois de uma troca. */
/** A marca vai sempre: sem confirmação ela diz "pendente", e a falta dela identifica páginas anteriores a esta versão. */
export function sessionViewHeaders(ops: readonly Op[]): Record<string, string> {
  const views = new Set(ops.map(op => op.context.sessionView as string | undefined));
  return { [SESSION_VIEW_HEADER]: (views.size === 1 ? [...views][0] : undefined) ?? SESSION_VIEW_PENDING };
}

/** Descobrir quem está conectado não depende da sessão anterior. */
const ALWAYS_DELIVERED = "session.me";

/**
 * Marca cada pedido com a sessão da aba e descarta o que chega para a pessoa anterior. O descarte é silencioso: avisar
 * sucesso ou erro faria a tela antiga gravar no cache da nova.
 */
export const sessionViewLink: TRPCLink<AppRouter> = () => ({ op, next }) => {
  const born = generation;
  const mine = () => born === generation || op.path === ALWAYS_DELIVERED;
  return observable(observer => next({ ...op, context: { ...op.context, sessionView: view } }).subscribe({
    next: value => { if (mine()) observer.next(value); },
    complete: () => { if (mine()) observer.complete(); },
    error: error => {
      if (!mine()) return;
      if (isSessionChangedError(error)) reportSessionChanged();
      observer.error(error);
    },
  }));
};
