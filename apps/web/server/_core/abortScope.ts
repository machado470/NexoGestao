/**
 * Escopo de cancelamento por chamada (L1-D1.1). Quem precisa cortar as leituras que dispara depois
 * de um prazo (a Luma, ao estourar o tempo da pergunta) roda o trecho em `runWithAbortSignal`; o
 * `nexoFetch` usa esse sinal quando a chamada não traz um próprio. Fora do escopo, nada muda.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const scope = new AsyncLocalStorage<AbortSignal>();

export function runWithAbortSignal<T>(signal: AbortSignal, run: () => T): T {
  return scope.run(signal, run);
}

/** P2.5-B: o escopo só é aberto pelo motor da Luma; dentro dele, as leituras são tráfego da Luma. */
export function isLumaTrafficScope(): boolean {
  return scope.getStore() !== undefined;
}

export function scopedAbortSignal(): AbortSignal | undefined {
  return scope.getStore();
}
