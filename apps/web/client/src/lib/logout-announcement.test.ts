import { describe, expect, it, vi } from "vitest";
import { createLogoutCheck } from "./logout-announcement";

const setup = () => {
  const state = { epoch: 1 }, answers: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
  const read = vi.fn(() => new Promise<any>((resolve, reject) => { answers.push({ resolve, reject }); }));
  const ended = vi.fn(), alive = vi.fn(), uncertain = vi.fn();
  const announced = createLogoutCheck({ read, isSignedOut: e => (e as any).status === 401, epoch: () => state.epoch, ended, alive, uncertain });
  return { state, answers, read, ended, alive, uncertain, announced };
};
const settle = () => new Promise(resolve => setTimeout(resolve));

describe("saída anunciada por outra aba", () => {
  it.each([[429], [500], [503], [undefined]])("falha %s ao perguntar não encerra a aba", async status => {
    const t = setup(), done = t.announced(); t.answers[0].reject({ status }); await done;
    expect(t.uncertain).toHaveBeenCalledExactlyOnceWith({ status }); expect(t.ended).not.toHaveBeenCalled();
  });
  it("sessão viva mantém a aba; ausência confirmada encerra", async () => {
    const a = setup(); let done = a.announced(); a.answers[0].resolve({ id: "ana" }); await done; expect(a.alive).toHaveBeenCalledWith({ id: "ana" }); expect(a.ended).not.toHaveBeenCalled();
    const b = setup(); done = b.announced(); b.answers[0].resolve(null); await done; expect(b.ended).toHaveBeenCalledTimes(1);
    const c = setup(); done = c.announced(); c.answers[0].reject({ status: 401 }); await done; expect(c.ended).toHaveBeenCalledTimes(1);
  });
  it("resposta ou falha antiga não encerra quem entrou depois", async () => {
    for (const late of [(t: ReturnType<typeof setup>) => t.answers[0].resolve(null), (t: ReturnType<typeof setup>) => t.answers[0].reject({ status: 401 }), (t: ReturnType<typeof setup>) => t.answers[0].reject({ status: 503 })]) {
      const t = setup(), done = t.announced(); t.state.epoch++; late(t); await done;
      expect(t.ended).not.toHaveBeenCalled(); expect(t.uncertain).not.toHaveBeenCalled(); expect(t.alive).not.toHaveBeenCalled();
    }
  });
  it("anúncios seguidos fazem no máximo duas perguntas, e a saída feita no meio não se perde", async () => {
    const t = setup(), done = t.announced(); for (let i = 0; i < 9; i++) void t.announced();
    t.answers[0].resolve({ id: "ana" }); await settle(); expect(t.alive).not.toHaveBeenCalled(); expect(t.read).toHaveBeenCalledTimes(2);
    t.answers[1].resolve(null); await done; expect(t.ended).toHaveBeenCalledTimes(1); expect(t.read).toHaveBeenCalledTimes(2);
  });
  it("saída anunciada durante a espera é conferida quando o servidor volta", async () => {
    const t = setup(); let back!: () => void; t.uncertain.mockImplementationOnce(() => new Promise<void>(resolve => { back = resolve; }));
    const done = t.announced(); t.answers[0].reject({ status: 503 }); await settle(); void t.announced(); expect(t.read).toHaveBeenCalledTimes(1);
    back(); await settle(); t.answers[1].resolve(null); await done; expect(t.ended).toHaveBeenCalledTimes(1);
  });
});
