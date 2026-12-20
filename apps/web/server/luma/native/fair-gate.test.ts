import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { LumaFairGate, lumaGateOptions, type GateResult } from "./fair-gate";

function channel() {
  return Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false });
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const gateOf = (start: number, max = start, perOrg = 4) => new LumaFairGate({ start, max, perOrg, capacity: 192 });

describe("P2.4 — etapa B da Luma (depois do /me, antes do begin)", () => {
  it("reveza entre empresas e mantém a ordem dentro de cada empresa", async () => {
    const gate = gateOf(1);
    const first = gate.enter(channel(), "x1", "X", 1000) as GateResult;
    expect(first.decision).toBe("accepted");
    const order: string[] = [];
    const track = (name: string, p: GateResult | Promise<GateResult>) =>
      Promise.resolve(p).then(r => { order.push(name); return r; });
    const x2 = track("x2", gate.enter(channel(), "x2", "X", 1000));
    const x3 = track("x3", gate.enter(channel(), "x3", "X", 1000));
    const y1 = track("y1", gate.enter(channel(), "y1", "Y", 1000));
    first.release!();
    (await x2).release!();
    (await y1).release!();
    (await x3).release!();
    expect(order).toEqual(["x2", "y1", "x3"]);
    expect(gate.snapshot()).toMatchObject({ active: 0, waiting: 0 });
  });

  it("nunca deixa uma empresa passar de 4 simultâneas, mesmo com teto maior", async () => {
    const gate = gateOf(10, 10, 9);
    const admitted = [0, 1, 2, 3].map(i => gate.enter(channel(), `a${i}`, "A", 1000) as GateResult);
    expect(admitted.every(r => r.decision === "accepted")).toBe(true);
    const fifth = gate.enter(channel(), "a4", "A", 1000);
    expect(fifth).toBeInstanceOf(Promise);
    expect((gate.enter(channel(), "b0", "B", 1000) as GateResult).decision).toBe("accepted");
    expect(gate.orgActiveFor("A")).toBe(4);
    admitted[0].release!();
    expect((await fifth).decision).toBe("accepted");
    expect(gate.orgActiveFor("A")).toBe(4);
    expect(gate.snapshot().peakOrgActive).toBe(4);
  });

  it("cancela por sessão e por desconexão, expira no prazo e não vaza ouvintes", async () => {
    const gate = gateOf(1);
    const busy = channel();
    const held = gate.enter(busy, "a", "A", 1000) as GateResult;
    const b = channel(), c = channel(), d = channel();
    const pending = [gate.enter(b, "b", "B", 1000), gate.enter(c, "c", "C", 1000), gate.enter(d, "d", "D", 20)];
    expect((gate.enter(channel(), "b", "B", 1000) as GateResult).decision).toBe("duplicate");
    gate.cancel("b");
    c.destroyed = true;
    c.emit("close");
    expect((await Promise.all(pending)).map(r => r.decision)).toEqual(["cancelled", "cancelled", "expired"]);
    held.release!();
    held.release!();
    for (const res of [busy, b, c, d]) expect(res.eventNames()).toEqual([]);
    expect(gate.snapshot()).toMatchObject({ active: 0, waiting: 0 });
  });

  it("desconexão de quem já entrou devolve a vaga", () => {
    const gate = gateOf(1);
    const res = channel();
    expect((gate.enter(res, "a", "A", 1000) as GateResult).decision).toBe("accepted");
    res.emit("close");
    expect((gate.enter(channel(), "b", "B", 1000) as GateResult).decision).toBe("accepted");
  });

  it("recusa logo quando a espera estimada passa do prazo restante", async () => {
    const gate = gateOf(1);
    const sample = gate.enter(channel(), "s", "S", 1000) as GateResult;
    await sleep(30);
    sample.release!();
    const busy = gate.enter(channel(), "a", "A", 1000) as GateResult;
    expect(busy.decision).toBe("accepted");
    expect(gate.enter(channel(), "b", "B", 5)).toEqual({ decision: "estimated", waitMs: 0 });
    expect(gate.enter(channel(), "c", "C", 0)).toEqual({ decision: "full", waitMs: 0 });
    busy.release!();
  });

  it("concorrência adaptativa: sobe de um em um com demanda e corta pela metade", async () => {
    const gate = gateOf(2, 4);
    gate.enter(channel(), "a", "A", 1000);
    gate.enter(channel(), "b", "B", 1000);
    const waiting = gate.enter(channel(), "c", "C", 1000);
    expect(gate.adjust({ loopP99Ms: 10, apiP95Ms: 20 })).toBe(3);
    expect((await waiting).decision).toBe("accepted");
    expect(gate.adjust({ loopP99Ms: 10, apiP95Ms: 20 })).toBe(4);
    expect(gate.adjust({ loopP99Ms: 10, apiP95Ms: 20 })).toBe(4);
    expect(gate.adjust({ loopP99Ms: 150, apiP95Ms: 20 })).toBe(2);
    expect(gate.adjust({ loopP99Ms: 10, apiP95Ms: 400 })).toBe(1);
    expect(gate.adjust({ loopP99Ms: 70, apiP95Ms: 20 })).toBe(1);
  });

  it("sem demanda represada não cresce", () => {
    const gate = gateOf(2, 8);
    expect(gate.adjust({ loopP99Ms: 1, apiP95Ms: null })).toBe(2);
  });

  it("deriva o teto dos limites existentes, sem aumentar nenhum", () => {
    expect(lumaGateOptions({ LUMA_REPLICAS: "2" }, 16)).toEqual({ start: 6, max: 16, perOrg: 4, capacity: 192 });
    expect(lumaGateOptions({ LUMA_REPLICAS: "3" }, 16).max).toBe(11);
    expect(lumaGateOptions({ LUMA_MAX_CONCURRENT_PER_ORG: "9" }, 16).perOrg).toBe(4);
    expect(lumaGateOptions({}, 16).max).toBe(16);
  });
});
