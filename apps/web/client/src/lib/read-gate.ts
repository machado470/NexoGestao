import { TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import type { AppRouter } from "../../../server/routers";

/** Leituras que toda página faz. Cada uma tem o próprio limite na API, por pessoa. */
const PAGE_READS = new Set(["dashboard.notificationCenter.list", "billing.entitlements", "settings.displayPreferences"]);

type Refusal = { until: number; error: TRPCClientError<AppRouter> };
let refusals = new Map<string, Refusal>();

/** Outra sessão tem outro limite: nem as esperas nem as recusas atrasadas da anterior valem para ela. */
export const clearReadGates = () => { refusals = new Map(); };

function remaining({ until, error }: Refusal): TRPCClientError<AppRouter> {
  const shape = error.shape ?? { message: error.message, code: -32029, data: error.data };
  return TRPCClientError.from({
    error: { ...shape, data: { ...error.data, retryAfterSeconds: Math.ceil((until - Date.now()) / 1_000) } },
  } as Parameters<typeof TRPCClientError.from>[0]) as TRPCClientError<AppRouter>;
}

/**
 * Cumpre o `Retry-After` num lugar só. Botão, foco da janela, reconexão, troca de página e invalidação passam por aqui:
 * durante o prazo a resposta é a mesma recusa, com o tempo que falta, sem nova chamada ao servidor.
 */
export const readGateLink: TRPCLink<AppRouter> = () => ({ op, next }) => {
  if (op.type !== "query" || !PAGE_READS.has(op.path)) return next(op);
  const session = refusals;
  const refusal = session.get(op.path);
  if (refusal && refusal.until > Date.now()) return observable(observer => { observer.error(remaining(refusal)); });
  return observable(observer => next(op).subscribe({
    next: value => observer.next(value),
    complete: () => observer.complete(),
    error: error => {
      const asked = (error.data as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
      if (typeof asked === "number" && asked > 0) session.set(op.path, { until: Date.now() + asked * 1_000, error });
      observer.error(error);
    },
  }));
};
