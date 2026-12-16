import { afterEach, describe, expect, it, vi } from "vitest";
import { createNotificationStream, parseSseBuffer } from "./useNotificationStream";

describe("parseSseBuffer", () => {
  it("preserva evento fragmentado e suporta múltiplas linhas data", () => {
    const first = parseSseBuffer("id: one\nevent: notification.created\ndata: {\"a\":")
    expect(first.events).toEqual([])
    const second = parseSseBuffer(first.rest + "1}\ndata: tail\n\n")
    expect(second.events).toEqual([{ id: "one", event: "notification.created", data: '{"a":1}\ntail' }])
  })
  it("lê múltiplos eventos e ignora comentários heartbeat", () => {
    const parsed = parseSseBuffer(": heartbeat\n\nevent: ready\ndata: {}\n\nevent: resync\ndata: {}\n\n")
    expect(parsed.events.map(event => event.event)).toEqual(["ready", "resync"])
  })
  it("ignora ids e nomes de evento inseguros e limita memória", () => {
    expect(parseSseBuffer("id: bad id\nevent: bad event\ndata: x\n\n").events)
      .toEqual([{ event: "message", data: "x" }])
    expect(() => parseSseBuffer("x".repeat(256 * 1024 + 1))).toThrow("buffer limit")
  })
})

describe("conexão compartilhada de notificações", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const setup = () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("document", { visibilityState: "visible", addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal("fetch", vi.fn((_url: string, init: { signal: AbortSignal }) => { signals.push(init.signal); return new Promise(() => undefined); }));
    return { signals, stream: createNotificationStream(40), listener: () => ({ onStatus: vi.fn(), onSynchronize: vi.fn() }) };
  };
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const tick = () => wait(5);

  it("não reabre ao trocar de página", async () => {
    const { signals, stream, listener } = setup();
    const leave = stream.subscribe("u1:o1", listener()); await tick();
    leave(); await wait(5);
    stream.subscribe("u1:o1", listener()); await wait(80);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);
  });
  it("fecha quando ninguém volta e na saída da conta", async () => {
    const { signals, stream, listener } = setup();
    const leave = stream.subscribe("u1:o1", listener()); await tick();
    leave(); await wait(80);
    expect(signals[0].aborted).toBe(true);
    const logout = stream.subscribe("u1:o1", listener()); await tick();
    logout(true);
    expect(signals[1].aborted).toBe(true);
  });
  it("não entrega a conexão de uma sessão para outra", async () => {
    const { signals, stream, listener } = setup();
    const leave = stream.subscribe("u1:o1", listener()); await tick();
    leave(); stream.subscribe("u2:o1", listener()); await tick();
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
  });
});
