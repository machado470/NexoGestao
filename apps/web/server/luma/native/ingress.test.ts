import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { LumaIngress } from "./ingress";

function channel() {
  return Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false });
}

describe("admissão antes da validação da Luma", () => {
  it("mantém FIFO, uma espera por token e o teto da fila sem vazar ouvintes", async () => {
    const gate = new LumaIngress(1, 2);
    const first = channel(), second = channel(), third = channel();
    expect(gate.enter(first, "a", 1000)).toMatchObject({ decision: "accepted" });
    const pending = gate.enter(second, "b", 1000);
    expect(gate.enter(channel(), "b", 1000)).toMatchObject({ decision: "duplicate" });
    const last = gate.enter(third, "c", 1000);
    expect(gate.enter(channel(), "d", 1000)).toMatchObject({ decision: "full" });
    first.emit("finish");
    first.emit("close");
    expect(await pending).toMatchObject({ decision: "accepted" });
    expect(third.listenerCount("finish")).toBe(0);
    second.emit("close");
    expect(await last).toMatchObject({ decision: "accepted" });
    third.emit("finish");
    for (const res of [first, second, third]) expect(res.eventNames()).toEqual([]);
  });

  it("cancela por sessão, desconexão e expiração, sem admitir depois do prazo", async () => {
    vi.useFakeTimers();
    try {
      const gate = new LumaIngress(1, 3);
      const active = channel(), b = channel(), c = channel(), d = channel();
      gate.enter(active, "a", 10);
      const pending = [gate.enter(b, "b", 10), gate.enter(c, "c", 10), gate.enter(d, "d", 10)];
      gate.cancel("b");
      c.emit("close");
      vi.advanceTimersByTime(15);
      expect((await Promise.all(pending)).map(x => x.decision)).toEqual(["cancelled", "cancelled", "expired"]);
      active.emit("finish");
      for (const res of [active, b, c, d]) expect(res.eventNames()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("não enfileira quando a espera é zero nem reserva para conexões encerradas", () => {
    const gate = new LumaIngress(1, 1);
    const active = channel();
    expect(gate.enter(Object.assign(channel(), { destroyed: true }), "a", 100)).toMatchObject({ decision: "cancelled" });
    expect(gate.enter(active, "a", 0)).toMatchObject({ decision: "accepted" });
    expect(gate.enter(channel(), "b", 0)).toMatchObject({ decision: "full" });
    active.emit("finish");
  });

  it("P2.4: a etapa A devolve a vaga quando a sessão termina, antes do fim da resposta", async () => {
    const gate = new LumaIngress(1, 2);
    const first = channel();
    const admitted = gate.enter(first, "a", 1000);
    expect(admitted).toMatchObject({ decision: "accepted" });
    const pending = gate.enter(channel(), "b", 1000);
    (admitted as { release: () => void }).release();
    expect(await pending).toMatchObject({ decision: "accepted" });
    first.emit("finish");
    first.emit("close");
    expect(first.eventNames()).toEqual([]);
  });

  it("P2.4: credencial inválida não prende vaga depois do /me", () => {
    const gate = new LumaIngress(1, 2);
    const bad = gate.enter(channel(), "invalida", 1000) as { release: () => void };
    bad.release();
    expect(gate.enter(channel(), "valida", 1000)).toMatchObject({ decision: "accepted" });
  });

  it("P2.4: limita as esperas de um mesmo endereço", () => {
    const gate = new LumaIngress(1, 10, 2);
    gate.enter(channel(), "a", 1000, "1.1.1.1");
    const waits = [gate.enter(channel(), "b", 1000, "1.1.1.1"), gate.enter(channel(), "c", 1000, "1.1.1.1")];
    expect(waits.every(w => w instanceof Promise)).toBe(true);
    expect(gate.enter(channel(), "d", 1000, "1.1.1.1")).toMatchObject({ decision: "full" });
    expect(gate.enter(channel(), "e", 1000, "2.2.2.2")).toBeInstanceOf(Promise);
  });
});
