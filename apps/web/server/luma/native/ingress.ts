import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";

/** Controle de entrada experimental, anterior ao /me. Nunca concede identidade.
 * Somente a pergunta isolada participa. A fila não consome vagas do Redis. */
type Decision = "accepted" | "full" | "expired" | "cancelled" | "duplicate";
type Result = { decision: Decision; waitMs: number };
type Pending = { finish: (decision: Decision) => void };
type ResponseEvents = Pick<ServerResponse, "once" | "removeListener" | "destroyed" | "writableEnded">;

const keyOf = (token: string) => createHash("sha256").update(token).digest("hex");

export class LumaIngress {
  private active = 0;
  private readonly waiting = new Map<string, Pending>();

  constructor(private readonly concurrency: number, private readonly capacity: number) {}

  cancel(token: string) {
    this.waiting.get(keyOf(token))?.finish("cancelled");
  }

  private admit(res: ResponseEvents) {
    this.active++;
    const release = () => {
      res.removeListener("finish", release);
      res.removeListener("close", release);
      this.active--;
      // Um timer de expiração pode ter ficado atrás da liberação no event loop.
      while (this.waiting.size && this.active < this.concurrency) {
        this.waiting.values().next().value?.finish("accepted");
      }
    };
    res.once("finish", release);
    res.once("close", release);
  }

  enter(res: ResponseEvents, token: string, maxWaitMs: number): Result | Promise<Result> {
    if (res.destroyed || res.writableEnded) return { decision: "cancelled", waitMs: 0 };
    if (this.active < this.concurrency) {
      this.admit(res);
      return { decision: "accepted", waitMs: 0 };
    }
    if (maxWaitMs <= 0 || this.waiting.size >= this.capacity) return { decision: "full", waitMs: 0 };
    const key = keyOf(token);
    if (this.waiting.has(key)) return { decision: "duplicate", waitMs: 0 };
    const start = performance.now();
    return new Promise(resolve => {
      const cancel = () => finish("cancelled");
      const timer = setTimeout(() => finish("expired"), maxWaitMs);
      const finish = (decision: Decision) => {
        if (this.waiting.get(key)?.finish !== finish) return;
        this.waiting.delete(key);
        clearTimeout(timer);
        res.removeListener("close", cancel);
        const waitMs = Math.max(1, Math.ceil(performance.now() - start));
        if (res.destroyed || res.writableEnded) decision = "cancelled";
        if (decision === "accepted" && waitMs >= maxWaitMs) decision = "expired";
        if (decision === "accepted") this.admit(res);
        resolve({ decision, waitMs });
      };
      this.waiting.set(key, { finish });
      res.once("close", cancel);
    });
  }
}

export const lumaIngress = new LumaIngress(6, 192);
