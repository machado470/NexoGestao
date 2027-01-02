import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isWaitingToRead, nextReadAttemptAt, retryAfterMs, waitToConfirmSession, waitUntil } from "./retry-after";

describe("espera pedida pelo servidor", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2027-01-01T12:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["60", 60_000], [" 5 ", 5_000], ["Fri, 01 Jan 2027 12:00:30 GMT", 30_000],
    ["Fri, 01 Jan 2027 11:59:00 GMT", null], ["0", null], ["-3", null], ["1.5", null], ["amanhã", null], ["", null], [null, null],
  ])("lê %s", (raw, expected) => expect(retryAfterMs(raw)).toBe(expected));

  it("espera o prazo inteiro mesmo quando passa do teto de um temporizador", async () => {
    const done = vi.fn(); const days = 40 * 86_400_000;
    void waitUntil(Date.now() + days, new AbortController().signal).then(done);
    await vi.advanceTimersByTimeAsync(days - 1_000); expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000); expect(done).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });
  it("cancelar não deixa temporizador", async () => {
    const abort = new AbortController(); const wait = waitUntil(Date.now() + 90_000, abort.signal);
    abort.abort(); await wait; expect(vi.getTimerCount()).toBe(0);
  });

  it("conferir a sessão: prazo do servidor vale inteiro; sem prazo, a espera cresce e a volta da conexão a encerra", async () => {
    const target = new EventTarget(); vi.stubGlobal("window", target); const signal = new AbortController().signal;
    const asked = vi.fn(); void waitToConfirmSession({ data: { retryAfterSeconds: 20 } }, 0, signal).then(asked);
    target.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(19_999); expect(asked).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(2_001); expect(asked).toHaveBeenCalled();
    const later = vi.fn(); void waitToConfirmSession(new Error("sem rede"), 2, signal).then(later); await vi.advanceTimersByTimeAsync(7_999); expect(later).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(1); expect(later).toHaveBeenCalled();
    const back = vi.fn(); void waitToConfirmSession(new Error("sem rede"), 9, signal).then(back); target.dispatchEvent(new Event("online")); await vi.advanceTimersByTimeAsync(0); expect(back).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0); vi.unstubAllGlobals();
  });
  const failed = (httpStatus: number | undefined, retryAfterSeconds?: number, errorUpdateCount = 1) =>
    ({ isError: true, error: { data: { httpStatus, retryAfterSeconds } }, errorUpdatedAt: Date.now(), errorUpdateCount });
  it("leitura recusada volta só depois do prazo; acesso negado não volta sozinho", () => {
    const between = (at: number | null, from: number, to: number) => { expect(at! - Date.now()).toBeGreaterThanOrEqual(from); expect(at! - Date.now()).toBeLessThanOrEqual(to); };
    between(nextReadAttemptAt(failed(429, 60)), 60_000, 65_000);
    between(nextReadAttemptAt(failed(503)), 30_000, 36_000);
    between(nextReadAttemptAt(failed(undefined, undefined, 9)), 300_000, 360_000);
    expect(nextReadAttemptAt(failed(401))).toBeNull(); expect(nextReadAttemptAt(failed(403))).toBeNull();
    expect(nextReadAttemptAt({ ...failed(429, 60), isError: false })).toBeNull();
  });
  it("só o prazo pedido pelo servidor segura a tentativa manual", () => {
    expect(isWaitingToRead(failed(429, 60))).toBe(true); expect(isWaitingToRead(failed(500))).toBe(false); expect(isWaitingToRead(failed(undefined))).toBe(false);
    const asked = failed(429, 60); vi.advanceTimersByTime(60_000); expect(isWaitingToRead(asked)).toBe(false);
  });
});
