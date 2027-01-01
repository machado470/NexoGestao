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

describe("espera do canal de notificações", () => {
  const visible = { state: "visible" }; let onVisible: () => void = () => undefined;
  const setup = (answers: Array<() => Response | Promise<Response>>) => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2027-01-01T12:00:00Z")); vi.spyOn(Math, "random").mockReturnValue(0); visible.state = "visible";
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("document", { get visibilityState() { return visible.state; }, addEventListener: (_: string, run: () => void) => { onVisible = run; }, removeEventListener: vi.fn() });
    const fetch = vi.fn(async () => (answers.length > 1 ? answers.shift()! : answers[0])()); vi.stubGlobal("fetch", fetch);
    return { fetch, stream: createNotificationStream(40), listener: { onStatus: vi.fn(), onSynchronize: vi.fn() } };
  };
  const refused = (status: number, retryAfter?: string) => () => new Response("{}", { status, headers: retryAfter ? { "Retry-After": retryAfter } : {} });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it("429: avisa a limitação e só tenta de novo depois do prazo", async () => {
    const { fetch, stream, listener } = setup([refused(429, "60")]); const leave = stream.subscribe("u:o", listener); await pass(0);
    expect(listener.onStatus).toHaveBeenLastCalledWith("limited");
    onVisible(); await pass(59_900); expect(fetch).toHaveBeenCalledTimes(1);
    await pass(200); expect(fetch).toHaveBeenCalledTimes(2); leave(true); expect(vi.getTimerCount()).toBe(0);
  });
  it("prazo em data HTTP vale; prazo inválido cai na espera crescente", async () => {
    const dated = setup([refused(429, "Fri, 01 Jan 2027 12:00:20 GMT")]); const leave = dated.stream.subscribe("u:o", dated.listener);
    await pass(19_900); expect(dated.fetch).toHaveBeenCalledTimes(1); await pass(200); expect(dated.fetch).toHaveBeenCalledTimes(2); leave(true);
    const odd = setup([refused(429, "logo")]); const out = odd.stream.subscribe("u:o", odd.listener); await pass(0);
    await pass(700); expect(odd.fetch).toHaveBeenCalledTimes(1); await pass(400); expect(odd.fetch).toHaveBeenCalledTimes(2); out(true);
  });
  it("remontar a tela ou voltar à mesma conta não fura a espera; outra conta não a herda", async () => {
    const { fetch, stream, listener } = setup([refused(429, "60")]); stream.subscribe("u:o", listener)(); await pass(100);
    const back = stream.subscribe("u:o", listener); await pass(30_000); expect(fetch).toHaveBeenCalledTimes(1); back(true);
    const other = stream.subscribe("u2:o", listener); await pass(0); expect(fetch).toHaveBeenCalledTimes(2); other(true);
  });
  it.each([[401, "unauthorized"], [403, "forbidden"]] as const)("%s continua encerrando o laço", async (status, label) => {
    const { fetch, stream, listener } = setup([refused(status)]); const leave = stream.subscribe("u:o", listener); await pass(300_000);
    expect(listener.onStatus).toHaveBeenLastCalledWith(label); expect(fetch).toHaveBeenCalledTimes(1); leave(true);
  });
  it("503 segue como indisponível e respeita o prazo quando existe", async () => {
    const { fetch, stream, listener } = setup([refused(503, "10")]); const leave = stream.subscribe("u:o", listener); await pass(9_900);
    expect(listener.onStatus).toHaveBeenLastCalledWith("degraded"); expect(fetch).toHaveBeenCalledTimes(1); await pass(200); expect(fetch).toHaveBeenCalledTimes(2); leave(true);
  });

  const live = () => { let push!: (text: string) => void;
    const body = new ReadableStream<Uint8Array>({ start(c) { push = text => c.enqueue(new TextEncoder().encode(text)); } });
    return { answer: () => new Response(body, { status: 200 }), notice: (n: number) => push(`id: r${n}\nevent: notification.created\ndata: {}\n\n`) }; };
  it("vários avisos seguidos viram poucas releituras, e a última não se perde", async () => {
    const channel = live(); const { stream, listener } = setup([channel.answer]); const leave = stream.subscribe("u:o", listener); await pass(0);
    for (let n = 1; n <= 8; n++) { channel.notice(n); await pass(1_000); }
    expect(listener.onSynchronize.mock.calls.length).toBeLessThanOrEqual(2);
    await pass(5_000); expect(listener.onSynchronize.mock.calls.length).toBeLessThanOrEqual(3); expect(listener.onSynchronize.mock.calls.length).toBeGreaterThanOrEqual(2);
    leave(true); expect(vi.getTimerCount()).toBe(0);
  });
  it("aba escondida não relê a cada aviso; ao voltar, atualiza", async () => {
    const channel = live(); const { stream, listener } = setup([channel.answer]); const leave = stream.subscribe("u:o", listener); await pass(0);
    visible.state = "hidden"; channel.notice(1); await pass(1_000); channel.notice(2); await pass(20_000); expect(listener.onSynchronize).not.toHaveBeenCalled();
    visible.state = "visible"; onVisible(); await pass(200); expect(listener.onSynchronize).toHaveBeenCalledTimes(1); leave(true);
  });
});
