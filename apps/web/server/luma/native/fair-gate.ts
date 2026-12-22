import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { monitorEventLoopDelay } from "node:perf_hooks";

/**
 * P2.4 — etapa B do controle de entrada experimental (`LUMA_INGRESS_ENABLED`, desligado por padrão).
 * Roda depois do /me (empresa conhecida) e antes do begin. Não concede identidade, não reserva cota
 * e não toca no Redis: o begin continua decidindo cotas, vaga global e limite por empresa.
 *
 * - Revezamento entre empresas; dentro de cada empresa, ordem de chegada.
 * - Nunca mais de `perOrg` (≤ 4) perguntas simultâneas da mesma empresa neste processo.
 * - Teto fixo = min(LUMA_MAX_INFLIGHT_PER_PROCESS, ceil(LUMA_MAX_CONCURRENT_GLOBAL / LUMA_REPLICAS)).
 *   Nenhum limite existente aumenta; a etapa só deixa de esconder vagas que o motor já permite.
 * - Concorrência adaptativa: começa em `start`, sobe de um em um quando saudável e corta pela
 *   metade quando o event loop ou o P95 de begin/reads pioram.
 * - Recusa antecipada quando a espera estimada passa do prazo restante.
 */
export type GateDecision = "accepted" | "full" | "expired" | "cancelled" | "duplicate" | "estimated";
export type GateResult = { decision: GateDecision; waitMs: number; release?: () => void };
type ResponseEvents = Pick<ServerResponse, "once" | "removeListener" | "destroyed" | "writableEnded">;
type Waiter = { key: string; org: string; finish: (decision: GateDecision) => void };
export type GateOptions = { start: number; max: number; perOrg: number; capacity: number; mode?: "v1" | "v2" };
export type ApiPressure = { inflight: number; waiting: number; limit: number; lagMs: number; pressured?: boolean };
export type GateSignals = { loopP99Ms: number; apiP95Ms: number | null; apiPressure?: ApiPressure | null };

const keyOf = (token: string) => createHash("sha256").update(`luma-gate:${token}`).digest("hex");

export const GATE_THRESHOLDS = { loopCutMs: 100, apiCutMs: 250, loopGrowMs: 50, apiGrowMs: 150 } as const;
/**
 * P2.5-C (v2): a pressão da API é o sinal principal; o event loop do BFF vira proteção secundária
 * (limiar mais alto). Recusa antecipada pela vazão observada, com folga sobre o prazo restante.
 */
/** P2.6: a pressão vem da API já com histerese (`pressured`); sem ela, vale o critério oficial (100 ms). */
export const GATE_V2 = { apiLagCutMs: 100, bffLoopCutMs: 200, apiCutMs: 250, estimateSlack: 1.5 } as const;

export class LumaFairGate {
  private limit: number;
  private active = 0;
  private readonly activeByOrg = new Map<string, number>();
  private readonly queues = new Map<string, Waiter[]>();
  private order: string[] = [];
  private readonly byKey = new Map<string, Waiter>();
  private waitingCount = 0;
  private holdEwmaMs = 0;
  private peakLimit: number;
  private peakOrgActive = 0;
  /** v2: admissões na janela atual e vazão suavizada (admissões por segundo). */
  private admittedInTick = 0;
  private throughputPerSec = 0;
  private slowStart = true;
  private readonly mode: "v1" | "v2";
  private readonly max: number;
  private readonly perOrg: number;

  constructor(private readonly options: GateOptions) {
    this.max = Math.max(1, options.max);
    this.perOrg = Math.max(1, Math.min(4, options.perOrg));
    this.limit = Math.max(1, Math.min(options.start, this.max));
    this.mode = options.mode ?? "v1";
    this.peakLimit = this.limit;
  }

  private orgActive(org: string) {
    return this.activeByOrg.get(org) ?? 0;
  }

  private canAdmit(org: string) {
    return this.active < this.limit && this.orgActive(org) < this.perOrg;
  }

  /** Espera estimada para entrar no fim da fila desta empresa (0 enquanto não houver amostra). */
  private estimateMs(org: string) {
    if (this.mode === "v2") {
      // Vazão real de admissões; sem amostra, ninguém é recusado por estimativa.
      if (!this.throughputPerSec) return 0;
      return ((this.waitingCount + 1) / this.throughputPerSec) * 1000 / GATE_V2.estimateSlack;
    }
    if (!this.holdEwmaMs) return 0;
    const global = Math.ceil((this.waitingCount + 1) / this.limit);
    const own = Math.ceil(((this.queues.get(org)?.length ?? 0) + 1) / this.perOrg);
    return Math.max(global, own) * this.holdEwmaMs;
  }

  private admit(org: string, res: ResponseEvents) {
    this.active++;
    this.admittedInTick++;
    const count = this.orgActive(org) + 1;
    this.activeByOrg.set(org, count);
    this.peakOrgActive = Math.max(this.peakOrgActive, count);
    const started = performance.now();
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      res.removeListener("close", release);
      this.active--;
      const left = this.orgActive(org) - 1;
      if (left > 0) this.activeByOrg.set(org, left); else this.activeByOrg.delete(org);
      const held = performance.now() - started;
      this.holdEwmaMs = this.holdEwmaMs ? this.holdEwmaMs * 0.8 + held * 0.2 : held;
      this.drain();
    };
    // Rede de segurança: desconexão devolve a vaga mesmo se quem chamou esquecer.
    res.once("close", release);
    return release;
  }

  /** Revezamento: cada passada admite no máximo um por empresa, na ordem de chegada da empresa. */
  private drain() {
    let progressed = true;
    while (progressed && this.waitingCount && this.active < this.limit) {
      progressed = false;
      for (const org of [...this.order]) {
        if (this.active >= this.limit) break;
        const head = this.queues.get(org)?.[0];
        if (!head || !this.canAdmit(org)) continue;
        head.finish("accepted");
        progressed = true;
        // Empresa atendida vai para o fim da vez.
        if (this.queues.has(org)) this.order = [...this.order.filter(o => o !== org), org];
      }
    }
  }

  private remove(waiter: Waiter) {
    const queue = this.queues.get(waiter.org);
    if (!queue) return;
    const index = queue.indexOf(waiter);
    if (index >= 0) queue.splice(index, 1);
    if (!queue.length) {
      this.queues.delete(waiter.org);
      this.order = this.order.filter(o => o !== waiter.org);
    }
    this.byKey.delete(waiter.key);
    this.waitingCount--;
  }

  cancel(token: string) {
    this.byKey.get(keyOf(token))?.finish("cancelled");
  }

  enter(res: ResponseEvents, token: string, org: string, maxWaitMs: number): GateResult | Promise<GateResult> {
    if (res.destroyed || res.writableEnded) return { decision: "cancelled", waitMs: 0 };
    if (this.canAdmit(org) && !this.queues.has(org)) return { decision: "accepted", waitMs: 0, release: this.admit(org, res) };
    if (maxWaitMs <= 0 || this.waitingCount >= this.options.capacity) return { decision: "full", waitMs: 0 };
    const key = keyOf(token);
    if (this.byKey.has(key)) return { decision: "duplicate", waitMs: 0 };
    if (this.estimateMs(org) > maxWaitMs) return { decision: "estimated", waitMs: 0 };
    const start = performance.now();
    return new Promise(resolve => {
      const cancel = () => waiter.finish("cancelled");
      const timer = setTimeout(() => waiter.finish("expired"), maxWaitMs);
      const waiter: Waiter = {
        key,
        org,
        finish: (decision) => {
          if (this.byKey.get(key) !== waiter) return;
          this.remove(waiter);
          clearTimeout(timer);
          res.removeListener("close", cancel);
          const waitMs = Math.max(1, Math.ceil(performance.now() - start));
          if (res.destroyed || res.writableEnded) decision = "cancelled";
          if (decision === "accepted" && waitMs >= maxWaitMs) decision = "expired";
          resolve(decision === "accepted" ? { decision, waitMs, release: this.admit(org, res) } : { decision, waitMs });
          // Saída sem admissão pode liberar a vez de outra empresa.
          if (decision !== "accepted") this.drain();
        },
      };
      this.byKey.set(key, waiter);
      const queue = this.queues.get(org);
      if (queue) queue.push(waiter);
      else {
        this.queues.set(org, [waiter]);
        this.order.push(org);
      }
      this.waitingCount++;
      res.once("close", cancel);
    });
  }

  /** Aumento aditivo, corte multiplicativo. Só cresce quando há demanda represada. */
  adjust(signals: GateSignals) {
    if (this.mode === "v2") return this.adjustV2(signals);
    const t = GATE_THRESHOLDS;
    const api = signals.apiP95Ms;
    if (signals.loopP99Ms > t.loopCutMs || (api !== null && api > t.apiCutMs)) {
      this.limit = Math.max(1, Math.floor(this.limit / 2));
    } else if (signals.loopP99Ms < t.loopGrowMs && (api === null || api < t.apiGrowMs)
      && (this.waitingCount > 0 || this.active >= this.limit) && this.limit < this.max) {
      this.limit++;
      this.peakLimit = Math.max(this.peakLimit, this.limit);
      this.drain();
    }
    return this.limit;
  }

  /**
   * v2 — corte pela metade com pressão na API (atraso do loop, fila do orçamento ou P95 de begin/reads)
   * ou, como proteção secundária, com o event loop do BFF muito atrasado. Sem pressão e com demanda,
   * dobra até o primeiro corte (partida rápida) e depois sobe de um em um. Teto inalterado.
   */
  private adjustV2(signals: GateSignals) {
    const sample = this.admittedInTick;
    this.admittedInTick = 0;
    // Janela sem demanda não mede capacidade: volta ao "sem amostra" em vez de decair até quase zero.
    if (sample === 0 && this.waitingCount === 0) this.throughputPerSec = 0;
    else this.throughputPerSec = this.throughputPerSec ? this.throughputPerSec * 0.6 + sample * 0.4 : sample;
    const p = signals.apiPressure ?? null;
    const apiPressed = (p !== null && (p.pressured === undefined ? p.lagMs > GATE_V2.apiLagCutMs || p.waiting > 0 : p.pressured))
      || (signals.apiP95Ms !== null && signals.apiP95Ms > GATE_V2.apiCutMs);
    if (apiPressed || signals.loopP99Ms > GATE_V2.bffLoopCutMs) {
      this.limit = Math.max(1, Math.floor(this.limit / 2));
      this.slowStart = false;
    } else if ((this.waitingCount > 0 || this.active >= this.limit) && this.limit < this.max) {
      this.limit = Math.min(this.max, this.slowStart ? this.limit * 2 : this.limit + 1);
      this.peakLimit = Math.max(this.peakLimit, this.limit);
      this.drain();
    }
    return this.limit;
  }

  snapshot() {
    return { limit: this.limit, max: this.max, active: this.active, waiting: this.waitingCount,
      holdEwmaMs: Math.round(this.holdEwmaMs), peakLimit: this.peakLimit, peakOrgActive: this.peakOrgActive,
      ...(this.mode === "v2" ? { mode: "v2" as const, throughputPerSec: Math.round(this.throughputPerSec * 10) / 10 } : {}) };
  }

  /** Só para testes. */
  orgActiveFor(org: string) {
    return this.orgActive(org);
  }
}

function positiveInt(raw: string | undefined, fallback: number, max: number) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

/** Teto da etapa B a partir dos limites que já existem (nenhum deles aumenta). */
export function lumaGateOptions(env: NodeJS.ProcessEnv, maxInFlightPerProcess: number): GateOptions {
  const global = positiveInt(env.LUMA_MAX_CONCURRENT_GLOBAL, 32, 500);
  const replicas = positiveInt(env.LUMA_REPLICAS, 1, 64);
  const perOrg = positiveInt(env.LUMA_MAX_CONCURRENT_PER_ORG, 4, 4);
  return { start: 6, max: Math.min(maxInFlightPerProcess, Math.ceil(global / replicas)), perOrg, capacity: 192,
    // P2.5-C: v2 só com LUMA_GATE_MODE=v2 (padrão continua v1).
    ...(env.LUMA_GATE_MODE === "v2" ? { mode: "v2" as const } : {}) };
}

/** Amostras de latência de begin/reads da última janela (BFF → API). */
const apiSamples: number[] = [];
export function recordLumaApiLatency(ms: number) {
  if (apiSamples.length < 4096) apiSamples.push(ms);
}
/** P2.5-B: última pressão informada pela API no begin; vale por 2 s. */
let lastPressure: { at: number; value: ApiPressure } | null = null;
export function recordLumaApiPressure(value: ApiPressure) {
  lastPressure = { at: Date.now(), value };
}
function takeApiPressure(): ApiPressure | null {
  return lastPressure && Date.now() - lastPressure.at <= 2000 ? lastPressure.value : null;
}

function takeApiP95() {
  if (!apiSamples.length) return null;
  const sorted = apiSamples.splice(0).sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
}

let shared: LumaFairGate | null = null;
/** Instância do processo, criada só quando a opção experimental está ligada. */
export function lumaFairGate(maxInFlightPerProcess: number): LumaFairGate {
  if (shared) return shared;
  const gate = new LumaFairGate(lumaGateOptions(process.env, maxInFlightPerProcess));
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  setInterval(() => {
    const loopP99Ms = loop.percentile(99) / 1e6;
    loop.reset();
    gate.adjust({ loopP99Ms, apiP95Ms: takeApiP95(), apiPressure: takeApiPressure() });
  }, 1000).unref();
  shared = gate;
  return gate;
}

/** Só para testes e diagnóstico: estado da instância do processo (null se nunca criada). */
export function lumaGateSnapshot() {
  return shared?.snapshot() ?? null;
}

/** Cancela espera da etapa B se a instância existir (limpeza de conversa e saída). */
export function cancelLumaGate(token: string) {
  shared?.cancel(token);
}
