/**
 * Lote L (I-3) — recusa comercial da API nas telas (`commercialDenialFromError`).
 *
 * Toda consulta ou ação do web passa pelo cache do React Query. Quando uma delas recebe a recusa comercial
 * (403 `COMMERCIAL_MODULE_NOT_INCLUDED`, só possível com o estágio `enforce` e política modular), o web:
 * 1. não repete a chamada (repetir não muda a resposta);
 * 2. relê os direitos da organização (o plano pode ter mudado, e menu, URL e seções voltam a coincidir);
 * 3. avisa a tela, que oferece a contratação (`CommercialUpgradeNotice`).
 *
 * Com o estágio `off` (o atual) a API nunca recusa por módulo: nada disso acontece e nada muda para os
 * clientes. A recusa de papel (RBAC, 403 sem o código comercial) nunca é tratada aqui.
 */
import type { QueryClient } from "@tanstack/react-query";
import { commercialDenialFromError, type CommercialDenial } from "./commercial-route-access";

type Listener = (denial: CommercialDenial) => void;
const listeners = new Set<Listener>();

/** Inscreve quem mostra o aviso (layout). Devolve a função de cancelamento. */
export function onCommercialDenial(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Chave do tRPC de `billing.entitlements` (`[["billing", "entitlements"], …]`). */
export function isEntitlementsQueryKey(queryKey: readonly unknown[]): boolean {
  const path = queryKey[0];
  return Array.isArray(path) && path[0] === "billing" && path[1] === "entitlements";
}

/** Trata um erro de consulta ou ação; devolve a recusa comercial, se for uma. */
export function reportCommercialDenial(error: unknown, queryClient: Pick<QueryClient, "invalidateQueries"> | null): CommercialDenial | null {
  const denial = commercialDenialFromError(error);
  if (!denial) return null;
  void queryClient?.invalidateQueries({ predicate: (query) => isEntitlementsQueryKey(query.queryKey) });
  for (const listener of listeners) listener(denial);
  return denial;
}

/** Política de repetição das consultas: a mesma de antes (uma vez), exceto para a recusa comercial. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (commercialDenialFromError(error)) return false;
  return failureCount < 1;
}
