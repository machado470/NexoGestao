/**
 * Luma L1-D1.1 — Resource Guardian: admissão sob pressão, disjuntor com recuperação automática,
 * leituras órfãs, desligamento de emergência por capacidade e corte das leituras no fim da pergunta.
 */
import { describe, expect, it } from "vitest";
import { askLumaNative } from "./engine";
import { LumaGuardian, readLumaGuardianConfig, type LumaGuardianConfig } from "./guardian";
import { MemoryLumaNativeUsage, type LumaNativeUsage } from "./usage";
import { evalReaderFor, EVAL_NOW } from "./eval-harness";
import { scopedAbortSignal } from "../../_core/abortScope";
import type { LumaReader } from "../tools";

const NOW = EVAL_NOW.getTime();
const baseConfig = (over: Partial<LumaGuardianConfig> = {}): LumaGuardianConfig => ({
  ...readLumaGuardianConfig({}),
  breakerFailures: 3,
  breakerCooldownMs: 10_000,
  ...over,
});

function guardian(over: Partial<LumaGuardianConfig> = {}, pressure = { heapRatio: 0.2, eventLoopP99Ms: 5 }, clock = { t: NOW }) {
  return { g: new LumaGuardian(() => baseConfig(over), () => clock.t, () => pressure), pressure, clock };
}

async function ask(question: string, g: LumaGuardian, opts: { usage?: LumaNativeUsage; reader?: LumaReader; timeoutMs?: number } = {}) {
  const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
  return askLumaNative(question, {
    config: { enabled: true, timeoutMs: opts.timeoutMs ?? 5_000, maxInFlightPerProcess: 16 },
    reader: opts.reader ?? evalReaderFor("ADMIN"),
    usage: opts.usage ?? ledger.for("org-a", "user-a"),
    entitlements: async () => ({ enforcement: { active: false, mode: "inactive" }, modules: [] }),
    role: "ADMIN",
    now: () => new Date(NOW),
    log: () => undefined,
    guardian: g,
  });
}

const brokenUsage = (calls: { begin: number }): LumaNativeUsage => ({
  begin: async () => {
    calls.begin += 1;
    throw new Error("redis fora");
  },
  reads: async () => ({ ok: true }),
  finish: async () => undefined,
});

describe("Luma L1-D1.1: configuração do guardião", () => {
  it("padrões proporcionais e limites seguros; capacidades desconhecidas são ignoradas", () => {
    const c = readLumaGuardianConfig({});
    expect(c).toMatchObject({ maxHeapRatio: 0.85, maxEventLoopDelayMs: 250, maxPendingReads: 64, breakerFailures: 5, breakerCooldownMs: 30_000 });
    const d = readLumaGuardianConfig({ LUMA_MAX_HEAP_RATIO: "5", LUMA_DISABLED_CAPABILITIES: "estoque, recebimentos,admin" });
    expect(d.maxHeapRatio).toBe(0.85);
    expect([...d.disabledCapabilities].sort()).toEqual(["estoque", "recebimentos"]);
  });
});

describe("Luma L1-D1.1: admissão — a operação principal tem prioridade", () => {
  for (const [name, pressure, reason] of [
    ["heap", { heapRatio: 0.95, eventLoopP99Ms: 5 }, "heap"],
    ["event loop", { heapRatio: 0.2, eventLoopP99Ms: 900 }, "event_loop"],
  ] as const) {
    it(`pressão de ${name}: recusa antes de consumir livro de uso ou leituras`, async () => {
      const { g } = guardian({}, pressure);
      const calls = { begin: 0 };
      const usage: LumaNativeUsage = { begin: async () => ((calls.begin += 1), { ok: true, questionId: "q" }), reads: async () => ({ ok: true }), finish: async () => undefined };
      const { answer, trace } = await ask("agenda de hoje", g, { usage });
      expect(answer.status).toBe("unavailable");
      expect(answer.text).toContain("para não atrasar o sistema");
      expect(calls.begin).toBe(0);
      expect(trace.readsUsed).toBe(0);
      expect(g.snapshot(0).counters[`refused.${reason}`]).toBe(1);
    });
  }

  it("normalizou: volta a admitir sozinha", async () => {
    const pressure = { heapRatio: 0.95, eventLoopP99Ms: 5 };
    const { g } = guardian({}, pressure);
    expect((await ask("agenda de hoje", g)).answer.status).toBe("unavailable");
    pressure.heapRatio = 0.3;
    expect((await ask("agenda de hoje", g)).answer.status).toBe("answered");
  });

  it("leituras órfãs (ainda pendentes) acima do limite: recusa", async () => {
    const { g } = guardian({ maxPendingReads: 2 });
    const never = new Promise<number>(() => undefined);
    g.track(never);
    g.track(never);
    g.track(never);
    expect(g.admit()).toEqual({ ok: false, reason: "pending_reads" });
  });
});

describe("Luma L1-D1.1: disjuntor", () => {
  it("abre após falhas seguidas do livro de uso, não chama a API enquanto aberto e se recupera com uma sonda", async () => {
    const { g, clock } = guardian();
    const calls = { begin: 0 };
    for (let n = 0; n < 3; n += 1) expect((await ask("agenda de hoje", g, { usage: brokenUsage(calls) })).answer.status).toBe("unavailable");
    expect(g.breakerState()).toBe("open");
    const blocked = await ask("agenda de hoje", g, { usage: brokenUsage(calls) });
    expect(blocked.answer.status).toBe("unavailable");
    expect(calls.begin).toBe(3);
    clock.t += 10_001;
    expect(g.breakerState()).toBe("half_open");
    // Sonda com falha: reabre.
    await ask("agenda de hoje", g, { usage: brokenUsage(calls) });
    expect(calls.begin).toBe(4);
    expect(g.breakerState()).toBe("open");
    clock.t += 10_001;
    // Sonda com sucesso: fecha.
    expect((await ask("agenda de hoje", g)).answer.status).toBe("answered");
    expect(g.breakerState()).toBe("closed");
    expect(g.snapshot(0).counters["breaker.recovered"]).toBe(1);
  });

  it("meia-abertura deixa passar uma sonda por vez", () => {
    const { g, clock } = guardian();
    for (let n = 0; n < 3; n += 1) g.settle("infra_failure", false);
    clock.t += 10_001;
    expect(g.admit()).toEqual({ ok: true, probe: true });
    expect(g.admit()).toEqual({ ok: false, reason: "breaker_open" });
  });

  it("limite de uso não é falha de infraestrutura", async () => {
    const { g } = guardian();
    const usage: LumaNativeUsage = { begin: async () => ({ ok: false, reason: "user_daily_limit" }), reads: async () => ({ ok: true }), finish: async () => undefined };
    for (let n = 0; n < 5; n += 1) await ask("agenda de hoje", g, { usage });
    expect(g.breakerState()).toBe("closed");
  });
});

describe("Luma L1-D1.1: emergência por capacidade", () => {
  it("capacidade desligada não lê nem reserva; as outras seguem", async () => {
    const { g } = guardian({ disabledCapabilities: new Set(["estoque"]) });
    const { answer, trace } = await ask("agenda de hoje e estoque", g);
    expect(answer.sources.some((s) => s.tool === "estoque")).toBe(false);
    expect(answer.sources.some((s) => s.tool === "agenda")).toBe(true);
    expect(g.snapshot(0).counters["capability.disabled"]).toBe(1);
    expect(trace.readsReserved).toBeGreaterThan(0);
  });

  it("só a capacidade desligada: nenhuma leitura reservada", async () => {
    const { g } = guardian({ disabledCapabilities: new Set(["estoque"]) });
    const { answer, trace } = await ask("como está o estoque?", g);
    expect(answer.sources).toEqual([]);
    expect(trace.readsReserved).toBe(0);
    expect(trace.readsUsed).toBe(0);
  });
});

describe("Luma L1-D1.1: eficiência e liberação", () => {
  it("reaproveita leituras dentro da pergunta (resumo + ordens leem o painel uma vez)", async () => {
    const { g } = guardian();
    let kpis = 0;
    const base = evalReaderFor("ADMIN");
    const reader: LumaReader = { ...base, dashboardKpis: async () => ((kpis += 1), base.dashboardKpis()) };
    await ask("resumo e ordens de serviço", g, { reader });
    expect(kpis).toBe(1);
    expect(g.snapshot(0).counters["reads.deduplicated"]).toBeGreaterThan(0);
  });

  it("no prazo da pergunta, as leituras pendentes recebem o sinal de corte e saem da contagem", async () => {
    const { g } = guardian();
    let seen: AbortSignal | undefined;
    const base = evalReaderFor("ADMIN");
    const reader: LumaReader = {
      ...base,
      appointmentsTotal: () =>
        new Promise((_, reject) => {
          seen = scopedAbortSignal();
          seen?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }),
    };
    const { answer } = await ask("agenda de hoje", g, { reader, timeoutMs: 200 });
    expect(answer.status).not.toBe("answered");
    expect(seen?.aborted).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(g.snapshot(0).pendingReads).toBe(0);
  });
});

describe("Luma L1-D1.1: o disjuntor separa limite da pessoa de pane", () => {
  it("leituras recusadas por limite de requisições (429) não abrem o disjuntor", async () => {
    const { g } = guardian();
    const base = evalReaderFor("ADMIN");
    const throttled: LumaReader = { ...base, appointmentsTotal: async () => { throw Object.assign(new Error("limite"), { code: "TOO_MANY_REQUESTS" }); } };
    for (let n = 0; n < 5; n += 1) await ask("agenda de hoje", g, { reader: throttled });
    expect(g.breakerState()).toBe("closed");
  });

  it("leituras com pane (API fora) abrem o disjuntor", async () => {
    const { g } = guardian();
    const base = evalReaderFor("ADMIN");
    const down: LumaReader = { ...base, appointmentsTotal: async () => { throw Object.assign(new Error("fora"), { code: "INTERNAL_SERVER_ERROR" }); } };
    for (let n = 0; n < 3; n += 1) await ask("agenda de hoje", g, { reader: down });
    expect(g.breakerState()).toBe("open");
  });
});

describe("Luma L1-D1.1: revisão do Codex na #1407", () => {
  it("sucesso de pergunta admitida antes da abertura não fecha o disjuntor (só a sonda fecha)", () => {
    const { g, clock } = guardian();
    const old = g.admit();
    expect(old).toEqual({ ok: true, probe: false });
    for (let n = 0; n < 3; n += 1) g.settle("infra_failure", false);
    expect(g.breakerState()).toBe("open");
    g.settle("ok", false);
    expect(g.breakerState()).toBe("open");
    clock.t += 10_001;
    const probe = g.admit();
    expect(probe).toEqual({ ok: true, probe: true });
    g.settle("ok", true);
    expect(g.breakerState()).toBe("closed");
  });

  it("atraso do event loop medido em janela recente: pane antiga não bloqueia para sempre", () => {
    const clock = { t: 0 };
    const hist = { p99Ns: 0, percentile: () => hist.p99Ns, reset: () => (hist.p99Ns = 0), enable: () => true };
    const g = new LumaGuardian(() => baseConfig({ maxEventLoopDelayMs: 50 }), () => clock.t, undefined, () => hist as never);
    expect(g.admit()).toMatchObject({ ok: true });
    hist.p99Ns = 400e6; // pane de 400 ms na janela em curso
    expect(g.admit()).toEqual({ ok: false, reason: "event_loop" });
    clock.t += 10_000; // janela fecha com a pane e zera
    expect(g.admit()).toEqual({ ok: false, reason: "event_loop" });
    clock.t += 10_000; // janela seguinte limpa
    expect(g.admit()).toMatchObject({ ok: true });
    hist.p99Ns = 300e6; // pane nova não é mascarada pelo histórico bom
    expect(g.admit()).toEqual({ ok: false, reason: "event_loop" });
  });
});

describe("Luma L1-D1.1: revisão do Codex na #1407 (2ª rodada)", () => {
  it("429 da própria pessoa no livro de uso (begin ou reserva) não abre o disjuntor; pane abre", async () => {
    const { g } = guardian();
    const throttled = (where: "begin" | "reads"): LumaNativeUsage => ({
      begin: async () => {
        if (where === "begin") throw Object.assign(new Error("limite"), { code: "TOO_MANY_REQUESTS" });
        return { ok: true, questionId: "q" };
      },
      reads: async () => {
        throw Object.assign(new Error("limite"), { code: "TOO_MANY_REQUESTS" });
      },
      finish: async () => undefined,
    });
    for (let n = 0; n < 6; n += 1) await ask("agenda de hoje", g, { usage: throttled(n % 2 ? "begin" : "reads") });
    expect(g.breakerState()).toBe("closed");
    const calls = { begin: 0 };
    for (let n = 0; n < 3; n += 1) await ask("agenda de hoje", g, { usage: brokenUsage(calls) });
    expect(g.breakerState()).toBe("open");
  });
});

describe("Luma L1-D1.1: revisão do Codex na #1407 (3ª rodada)", () => {
  it("429 da pessoa na leitura dos direitos comerciais não abre o disjuntor", async () => {
    const { g } = guardian();
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    for (let n = 0; n < 6; n += 1) {
      await askLumaNative("como está o estoque?", {
        config: { enabled: true, timeoutMs: 5_000, maxInFlightPerProcess: 16 },
        reader: evalReaderFor("ADMIN"),
        usage: ledger.for("org-e", `u${n}`),
        entitlements: async () => {
          throw Object.assign(new Error("limite"), { code: "TOO_MANY_REQUESTS" });
        },
        role: "ADMIN",
        now: () => new Date(NOW),
        log: () => undefined,
        guardian: g,
      });
    }
    expect(g.breakerState()).toBe("closed");
  });
});
