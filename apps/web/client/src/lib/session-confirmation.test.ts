import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionConfirmation } from "./session-confirmation";

const fail = (httpStatus?: number, retryAfterSeconds?: number) => ({ data: { httpStatus, retryAfterSeconds } });
const setup = (answers: Array<() => unknown>) => {
  const state = { number: 0 }, asked: number[] = [], phases: unknown[] = [], settle = vi.fn();
  const read = vi.fn(async () => { asked.push(Date.now()); return (answers.length > 1 ? answers.shift()! : answers[0])() as any; });
  const confirmation = createSessionConfirmation<any>({ read, isSignedOut: e => (e as any).data?.httpStatus === 401, begin: () => ++state.number, epoch: () => state.number, settle, onPhase: phase => phases.push(phase) });
  return { state, asked, phases, settle, read, confirmation };
};
const no = (error: unknown) => () => { throw error; }, ana = () => ({ id: "ana" });

describe("conferência de quem está conectado", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2027-01-02T12:00:00Z")); vi.stubGlobal("window", new EventTarget()); vi.spyOn(Math, "random").mockReturnValue(0); });
  afterEach(() => { expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("403 passageiro se resolve sozinho, sem encerrar nem repetir mais que o necessário", async () => {
    const t = setup([no(fail(403)), no(fail(403)), ana]), done = t.confirmation.run(); await vi.advanceTimersByTimeAsync(20_000); await done;
    expect(t.read).toHaveBeenCalledTimes(3); expect(t.settle).toHaveBeenCalledExactlyOnceWith({ id: "ana" }, 1); expect(t.phases).toEqual(["changed", "unanswered", "unanswered", false]);
  });
  it("403 permanente para de perguntar e espera a pessoa; cada pedido dela faz uma pergunta", async () => {
    const t = setup([no(fail(403))]); void t.confirmation.run(); await vi.advanceTimersByTimeAsync(3_600_000);
    expect(t.read).toHaveBeenCalledTimes(3); expect(t.phases.at(-1)).toBe("denied"); expect(t.settle).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) { t.confirmation.wake(); t.confirmation.wake(); await vi.advanceTimersByTimeAsync(600_000); }
    expect(t.read).toHaveBeenCalledTimes(5); expect(t.phases.at(-1)).toBe("denied"); t.confirmation.stop(); await vi.advanceTimersByTimeAsync(0); expect(t.confirmation.isRunning()).toBe(false);
  });
  it("recusa seguida de falha de rede não conta como recusa repetida", async () => {
    const t = setup([no(fail(403)), no(fail(403)), no(new Error("rede")), no(fail(403)), ana]), done = t.confirmation.run(); await vi.advanceTimersByTimeAsync(120_000); await done;
    expect(t.phases).not.toContain("denied"); expect(t.settle).toHaveBeenCalledTimes(1);
  });
  it("401 ou ninguém conectado encerra na hora", async () => {
    for (const answer of [no(fail(401)), () => null]) { const t = setup([answer]); await t.confirmation.run(); expect(t.settle).toHaveBeenCalledExactlyOnceWith(null, 1); }
  });
  it("sem resposta por muito tempo: avisa, oferece saída e continua tentando, com espera de até 30 s", async () => {
    const t = setup([no(new Error("rede"))]); void t.confirmation.run(); await vi.advanceTimersByTimeAsync(300_000);
    expect(t.phases.at(-1)).toBe("stalled"); expect(t.asked.slice(1).map((at, i) => (at - t.asked[i]) / 1_000)).toEqual([2, 4, 8, 16, ...Array(9).fill(30)]); t.confirmation.stop(); await vi.advanceTimersByTimeAsync(0);
  });
  it("prazo do servidor não é furado por chamado; sem prazo, o chamado antecipa", async () => {
    const t = setup([no(fail(429, 60)), ana]), done = t.confirmation.run(); await vi.advanceTimersByTimeAsync(5_000); t.confirmation.wake(); await vi.advanceTimersByTimeAsync(54_999); expect(t.read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); await done; expect(t.read).toHaveBeenCalledTimes(2);
    const u = setup([no(fail(503)), no(fail(503)), no(fail(503)), ana]), end = u.confirmation.run(); await vi.advanceTimersByTimeAsync(6_000); expect(u.read).toHaveBeenCalledTimes(3); await vi.advanceTimersByTimeAsync(2_500); u.confirmation.wake(); await vi.advanceTimersByTimeAsync(0); await end; expect(u.settle).toHaveBeenCalledTimes(1);
  });
  it("prazo anterior já pedido vale antes da primeira pergunta", async () => {
    const t = setup([ana]), done = t.confirmation.run({ error: fail(429, 10) }); await vi.advanceTimersByTimeAsync(9_999); expect(t.read).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(1); await done; expect(t.read).toHaveBeenCalledTimes(1);
  });
  it("mudança com a pergunta em trânsito descarta a resposta antiga", async () => {
    let answer!: (v: unknown) => void; const t = setup([() => new Promise(resolve => { answer = resolve; }), () => ({ id: "bia" })]), done = t.confirmation.run(); await vi.advanceTimersByTimeAsync(0);
    t.confirmation.wake(); answer({ id: "ana" }); await vi.advanceTimersByTimeAsync(2_000); await done; expect(t.settle).toHaveBeenCalledExactlyOnceWith({ id: "bia" }, 1);
  });
  it("conferência superada ou interrompida não aplica nada, e gatilhos simultâneos são um só", async () => {
    let answer!: (v: unknown) => void; const t = setup([() => new Promise(resolve => { answer = resolve; })]), done = t.confirmation.run(); void t.confirmation.run(); void t.confirmation.run(); await vi.advanceTimersByTimeAsync(0);
    expect(t.read).toHaveBeenCalledTimes(1); t.state.number++; answer({ id: "ana" }); await done; expect(t.settle).not.toHaveBeenCalled(); expect(t.confirmation.isRunning()).toBe(false);
  });
});
