import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmDraft, CONFIRMATION_TIMEOUT_MS, InterruptedConfirmation, reportUnconfirmed } from "./dated-confirmation";

describe("conferência antes de gravar faz parte da operação", () => {
  let release!: (error?: Error) => void, draft: string, alive: boolean; const writes = vi.fn();
  const save = async () => { await confirmDraft({ check: () => new Promise<void>((ok, no) => { release = error => error ? no(error) : ok(); }), snapshot: () => draft, alive: () => alive }); writes(); };
  beforeEach(() => { vi.useFakeTimers(); draft = "10:30"; alive = true; writes.mockClear(); });
  afterEach(() => vi.useRealTimers());
  it("nada mudou: grava uma vez", async () => { const done = save(); release(); await done; expect(writes).toHaveBeenCalledTimes(1); });
  it("fechar, sair da tela ou trocar de pessoa durante a conferência cancela em silêncio", async () => { const done = save(); alive = false; release(); await expect(done).rejects.toBeInstanceOf(InterruptedConfirmation); expect(writes).not.toHaveBeenCalled(); });
  it("editar durante a conferência não grava a versão antiga nem a nova", async () => { const done = save(); draft = "11:30"; release(); await expect(done).rejects.toThrow("mudou durante a conferência"); expect(writes).not.toHaveBeenCalled(); });
  it("recusa do fuso chega com a própria mensagem", async () => { const done = save(); release(new Error("fuso mudou")); await expect(done).rejects.toThrow("fuso mudou"); });
  it("rede que não responde termina sozinha, sem gravar, e a resposta tardia não grava", async () => {
    const done = save(), failed = expect(done).rejects.toThrow("Nada foi salvo"); await vi.advanceTimersByTimeAsync(CONFIRMATION_TIMEOUT_MS); await failed; release(); await vi.runAllTimersAsync(); expect(writes).not.toHaveBeenCalled();
  });
  it("cancelamento não mostra erro; falha mostra", () => { const show = vi.fn(); reportUnconfirmed(new InterruptedConfirmation(), show); expect(show).not.toHaveBeenCalled(); reportUnconfirmed(new Error("x"), show); expect(show).toHaveBeenCalledWith("x"); });
});
