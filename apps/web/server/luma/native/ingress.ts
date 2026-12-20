import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";

/** Etapa A do controle de entrada experimental, anterior ao /me. Nunca concede identidade.
 * Somente a pergunta isolada participa. A fila não consome vagas do Redis.
 * P2.4: a vaga cobre apenas a validação da sessão. Quem chama devolve com `release()` assim que
 * o /me termina; "finish"/"close" da resposta continuam como rede de segurança. */
type Decision = "accepted" | "full" | "expired" | "cancelled" | "duplicate";
export type IngressResult = { decision: Decision; waitMs: number; release?: () => void };
type Pending = { finish: (decision: Decision) => void };
type ResponseEvents = Pick<ServerResponse, "once" | "removeListener" | "destroyed" | "writableEnded">;

const keyOf = (token: string) => createHash("sha256").update(token).digest("hex");

export class LumaIngress {
  private active = 0;
  private readonly waiting = new Map<string, Pending>();
  private readonly waitingByIp = new Map<string, number>();

  /** `maxWaitingPerIp`: teto de esperas de um mesmo endereço de socket. O BFF não confia em
   * cabeçalhos encaminhados; atrás de um proxy todos compartilham o endereço do proxy, por isso o
   * padrão é a própria capacidade (sem efeito). */
  constructor(private readonly concurrency: number, private readonly capacity: number, private readonly maxWaitingPerIp = capacity) {}

  cancel(token: string) {
    this.waiting.get(keyOf(token))?.finish("cancelled");
  }

  private admit(res: ResponseEvents) {
    this.active++;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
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
    return release;
  }

  enter(res: ResponseEvents, token: string, maxWaitMs: number, ip = ""): IngressResult | Promise<IngressResult> {
    if (res.destroyed || res.writableEnded) return { decision: "cancelled", waitMs: 0 };
    if (this.active < this.concurrency) return { decision: "accepted", waitMs: 0, release: this.admit(res) };
    if (maxWaitMs <= 0 || this.waiting.size >= this.capacity) return { decision: "full", waitMs: 0 };
    if ((this.waitingByIp.get(ip) ?? 0) >= this.maxWaitingPerIp) return { decision: "full", waitMs: 0 };
    const key = keyOf(token);
    if (this.waiting.has(key)) return { decision: "duplicate", waitMs: 0 };
    const start = performance.now();
    this.waitingByIp.set(ip, (this.waitingByIp.get(ip) ?? 0) + 1);
    return new Promise(resolve => {
      const cancel = () => finish("cancelled");
      const timer = setTimeout(() => finish("expired"), maxWaitMs);
      const finish = (decision: Decision) => {
        if (this.waiting.get(key)?.finish !== finish) return;
        this.waiting.delete(key);
        const left = (this.waitingByIp.get(ip) ?? 1) - 1;
        if (left > 0) this.waitingByIp.set(ip, left); else this.waitingByIp.delete(ip);
        clearTimeout(timer);
        res.removeListener("close", cancel);
        const waitMs = Math.max(1, Math.ceil(performance.now() - start));
        if (res.destroyed || res.writableEnded) decision = "cancelled";
        if (decision === "accepted" && waitMs >= maxWaitMs) decision = "expired";
        resolve(decision === "accepted" ? { decision, waitMs, release: this.admit(res) } : { decision, waitMs });
      };
      this.waiting.set(key, { finish });
      res.once("close", cancel);
    });
  }
}

function positiveInt(raw: string | undefined, fallback: number, max: number) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

export const lumaIngress = new LumaIngress(6, 192, positiveInt(process.env.LUMA_INGRESS_MAX_WAIT_PER_IP, 192, 192));
