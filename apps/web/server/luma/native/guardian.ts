/**
 * Luma Resource Guardian (L1-D1.1) — autoproteção proporcional da Luma no processo do BFF.
 *
 * A operação principal do NexoGestão tem prioridade: quando o processo está sob pressão (memória do
 * heap, atraso do event loop, leituras órfãs), a Luma recusa novas perguntas antes de consumir
 * qualquer recurso (nem livro de uso, nem leitura de dados). Falhas seguidas do livro de uso / API
 * abrem um disjuntor: a Luma para de tentar por um tempo e volta sozinha (meia-abertura com uma
 * sonda). Capacidades podem ser desligadas em emergência por variável, sem deploy de código.
 *
 * Reaproveita o que já existe: limite por processo (`LUMA_MAX_INFLIGHT_PER_PROCESS`), livro de uso na
 * API (por usuário, empresa e, agora, global entre réplicas), prazo da pergunta e logs `luma.ask`.
 * Nada aqui guarda dados de empresa ou usuário; só contadores agregados.
 */
import { getHeapStatistics } from "node:v8";
import { monitorEventLoopDelay } from "node:perf_hooks";

type IntervalHistogram = ReturnType<typeof monitorEventLoopDelay>;
import type { LumaCapabilityId } from "./types";

export type LumaGuardianConfig = {
  /** Fração do limite do heap acima da qual a Luma recusa perguntas novas. */
  maxHeapRatio: number;
  /** p99 do atraso do event loop (ms) acima do qual a Luma recusa perguntas novas. */
  maxEventLoopDelayMs: number;
  /** Leituras ainda pendentes (inclusive de perguntas já encerradas) acima das quais a Luma recusa. */
  maxPendingReads: number;
  /** Falhas seguidas do livro de uso/API que abrem o disjuntor. */
  breakerFailures: number;
  /** Tempo (ms) com o disjuntor aberto antes da sonda. */
  breakerCooldownMs: number;
  /** Capacidades desligadas em emergência (`LUMA_DISABLED_CAPABILITIES`). */
  disabledCapabilities: ReadonlySet<LumaCapabilityId>;
};

const KNOWN_CAPABILITIES: readonly LumaCapabilityId[] = ["resumo_painel", "recebimentos", "ordens_servico", "agenda", "estoque"];

function bounded(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

export function readLumaGuardianConfig(env: NodeJS.ProcessEnv = process.env): LumaGuardianConfig {
  const disabled = (env.LUMA_DISABLED_CAPABILITIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is LumaCapabilityId => (KNOWN_CAPABILITIES as readonly string[]).includes(s));
  return {
    maxHeapRatio: bounded(env.LUMA_MAX_HEAP_RATIO, 0.85, 0.3, 0.98),
    maxEventLoopDelayMs: bounded(env.LUMA_MAX_EVENT_LOOP_DELAY_MS, 250, 20, 5_000),
    maxPendingReads: Math.round(bounded(env.LUMA_MAX_PENDING_READS, 64, 4, 1_000)),
    breakerFailures: Math.round(bounded(env.LUMA_BREAKER_FAILURES, 5, 2, 100)),
    breakerCooldownMs: Math.round(bounded(env.LUMA_BREAKER_COOLDOWN_MS, 30_000, 1_000, 600_000)),
    disabledCapabilities: new Set(disabled),
  };
}

/** Motivos de recusa na admissão (antes de qualquer consumo). */
export type LumaAdmissionRefusal = "heap" | "event_loop" | "pending_reads" | "breaker_open" | "process_inflight";

export type LumaPressure = { heapRatio: number; eventLoopP99Ms: number; pendingReads: number };

export type LumaGuardianSnapshot = LumaPressure & {
  breaker: "closed" | "open" | "half_open";
  inFlight: number;
  disabledCapabilities: LumaCapabilityId[];
  counters: Record<string, number>;
};

type Clock = () => number;

/** Janela do atraso do event loop usada na admissão. */
export const EVENT_LOOP_WINDOW_MS = 10_000;

/**
 * Estado do guardião em um processo. `pressure` é injetável para testes; em produção lê o heap do V8
 * e um histograma do event loop (o mesmo mecanismo do Node, sem dependência nova).
 */
export class LumaGuardian {
  private pendingReads = 0;
  private consecutiveFailures = 0;
  private openUntil = 0;
  private probing = false;
  private counters = new Map<string, number>();
  private histogram: Pick<IntervalHistogram, "percentile" | "reset" | "enable"> | null = null;

  constructor(
    private readonly config: () => LumaGuardianConfig,
    private readonly now: Clock = Date.now,
    private readonly pressureProbe?: () => Omit<LumaPressure, "pendingReads">,
    /** Só para testes: histograma do event loop substituível. */
    private readonly histogramFactory: () => Pick<IntervalHistogram, "percentile" | "reset" | "enable"> = () => monitorEventLoopDelay({ resolution: 20 }),
  ) {}

  private count(name: string, by = 1) {
    this.counters.set(name, (this.counters.get(name) ?? 0) + by);
  }

  /**
   * Atraso do event loop numa janela recente e limitada (P2 do Codex na #1407): o histograma é lido e
   * zerado a cada `EVENT_LOOP_WINDOW_MS`; a admissão usa a maior p99 entre a última janela fechada e a
   * janela em curso. Uma pane antiga não bloqueia para sempre, e um histórico bom não mascara a atual.
   */
  private lastWindowP99 = 0;
  private windowStartedAt = 0;

  private eventLoopP99(): number {
    if (!this.histogram) {
      this.histogram = this.histogramFactory();
      this.histogram.enable();
      this.windowStartedAt = this.now();
    }
    const read = () => {
      const v = this.histogram!.percentile(99) / 1e6;
      return Number.isFinite(v) ? v : 0;
    };
    if (this.now() - this.windowStartedAt >= EVENT_LOOP_WINDOW_MS) {
      this.lastWindowP99 = read();
      this.histogram.reset();
      this.windowStartedAt = this.now();
      return this.lastWindowP99;
    }
    return Math.max(this.lastWindowP99, read());
  }

  private pressure(): LumaPressure {
    if (this.pressureProbe) return { ...this.pressureProbe(), pendingReads: this.pendingReads };
    const heap = getHeapStatistics();
    return {
      heapRatio: heap.heap_size_limit ? heap.used_heap_size / heap.heap_size_limit : 0,
      eventLoopP99Ms: this.eventLoopP99(),
      pendingReads: this.pendingReads,
    };
  }

  breakerState(): "closed" | "open" | "half_open" {
    if (this.openUntil === 0) return "closed";
    return this.now() < this.openUntil ? "open" : "half_open";
  }

  /**
   * Admissão: a pergunta só entra se o processo não está sob pressão e o disjuntor deixa.
   * Com o disjuntor meio aberto, entra uma pergunta por vez (a sonda).
   */
  admit(): { ok: true; probe: boolean } | { ok: false; reason: LumaAdmissionRefusal } {
    const c = this.config();
    const state = this.breakerState();
    if (state === "open" || (state === "half_open" && this.probing)) {
      this.count("refused.breaker_open");
      return { ok: false, reason: "breaker_open" };
    }
    const p = this.pressure();
    const reason: LumaAdmissionRefusal | null =
      p.heapRatio > c.maxHeapRatio ? "heap" : p.eventLoopP99Ms > c.maxEventLoopDelayMs ? "event_loop" : p.pendingReads > c.maxPendingReads ? "pending_reads" : null;
    if (reason) {
      this.count(`refused.${reason}`);
      return { ok: false, reason };
    }
    if (state === "half_open") {
      this.probing = true;
      this.count("breaker.probe");
      return { ok: true, probe: true };
    }
    return { ok: true, probe: false };
  }

  /** Resultado de uma pergunta admitida, para o disjuntor (só falhas de infraestrutura contam). */
  settle(outcome: "ok" | "infra_failure", probe: boolean) {
    if (probe) this.probing = false;
    if (outcome === "ok") {
      // Só a sonda da meia-abertura fecha um disjuntor aberto; sucessos de perguntas admitidas antes da
      // abertura não pulam o tempo de espera (P2 do Codex na #1407).
      if (this.openUntil !== 0) {
        if (!probe) return;
        this.count("breaker.recovered");
      }
      this.consecutiveFailures = 0;
      this.openUntil = 0;
      return;
    }
    this.count("infra_failure");
    this.consecutiveFailures += 1;
    if (probe || this.consecutiveFailures >= this.config().breakerFailures) {
      if (this.openUntil === 0 || probe) this.count("breaker.opened");
      this.openUntil = this.now() + this.config().breakerCooldownMs;
    }
  }

  /** Acompanha uma leitura até ela terminar de fato (mesmo depois do prazo da pergunta). */
  track<T>(read: Promise<T>): Promise<T> {
    this.pendingReads += 1;
    const done = () => {
      this.pendingReads -= 1;
    };
    read.then(done, done);
    return read;
  }

  isDisabled(capability: LumaCapabilityId): boolean {
    return this.config().disabledCapabilities.has(capability);
  }

  note(name: string, by = 1) {
    if (by > 0) this.count(name, by);
  }

  snapshot(inFlight: number): LumaGuardianSnapshot {
    return {
      ...this.pressure(),
      breaker: this.breakerState(),
      inFlight,
      disabledCapabilities: [...this.config().disabledCapabilities],
      counters: Object.fromEntries(this.counters),
    };
  }

  /** Lê e zera os contadores (resumo periódico). */
  drain(inFlight: number): LumaGuardianSnapshot {
    const snap = this.snapshot(inFlight);
    this.counters = new Map();
    return snap;
  }
}
