import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PickingDraft } from "./picking-rules";
import { listPickings, readAttempt, readPicking, saveAttempt, savePicking } from "./picking-storage";

const A = "a0000000-0000-4000-8000-000000000001", B = "a0000000-0000-4000-8000-000000000002";
const NOW = 1_800_000_000_000, DAY = 86_400_000;
const draft = (at = NOW, counts: Record<string, number> = { l1: 2 }): PickingDraft => ({ v: 1, at, total: 5, lines: { l1: { q: 5, s: 0, c: "p" } }, counts });
const ana = { organizationId: "org-1", id: "ana" };

describe("Conferência guardada neste aparelho", () => {
  let values: Map<string, string>;
  beforeEach(() => {
    values = new Map();
    vi.stubGlobal("window", { localStorage: {
      get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key),
    } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("é isolada por empresa, usuário e pedido", () => {
    expect(savePicking(ana, A, draft())).toBe(true);
    expect(readPicking(ana, A, NOW)).toEqual(draft());
    for (const other of [{ organizationId: "org-2", id: "ana" }, { organizationId: "org-1", id: "rui" }]) {
      expect(readPicking(other, A, NOW)).toBeNull();
      expect(listPickings(other, NOW)).toEqual([]);
    }
    expect(readPicking(ana, B, NOW)).toBeNull();
  });

  it("não guarda nem lê sem empresa e usuário identificados", () => {
    for (const nobody of [null, undefined, {}, { organizationId: "org-1" }, { id: "ana" }]) {
      expect(savePicking(nobody, A, draft())).toBe(false);
      expect(readPicking(nobody, A, NOW)).toBeNull();
      expect(listPickings(nobody, NOW)).toEqual([]);
    }
    expect(values.size).toBe(0);
  });

  it("lista da mais recente à mais antiga e apaga a vencida", () => {
    savePicking(ana, A, draft(NOW - DAY));
    savePicking(ana, B, draft(NOW, { l1: 1, l2: 3 }));
    expect(listPickings(ana, NOW)).toEqual([{ orderId: B, at: NOW, done: 4, total: 5 }, { orderId: A, at: NOW - DAY, done: 2, total: 5 }]);
    expect(listPickings(ana, NOW + 6.5 * DAY).map(item => item.orderId)).toEqual([B]);
    expect(values.size).toBe(1);
  });

  it("descarta conteúdo inválido sem quebrar", () => {
    savePicking(ana, A, draft());
    const [key] = values.keys();
    for (const bad of ["{{", "null", "[]", '{"v":2}', JSON.stringify({ ...draft(), counts: { l1: -1 } }), JSON.stringify({ ...draft(), counts: { l1: 1.5 } }), JSON.stringify(draft(NOW + DAY))]) {
      values.set(key, bad);
      expect(readPicking(ana, A, NOW)).toBeNull();
    }
    savePicking(ana, A, draft());
    savePicking(ana, A, null);
    expect(values.size).toBe(0);
  });

  it("guarda a chave do envio sem resposta, isolada, com prazo e fora da lista de conferências", () => {
    expect(readAttempt(ana, A, NOW)).toBeNull();
    expect(saveAttempt(ana, A, B, NOW)).toBe(true);
    expect(readAttempt(ana, A, NOW)).toBe(B);
    expect(Object.keys(JSON.parse([...values.values()][0])).sort()).toEqual(["at", "key"]);
    for (const [who, order] of [[{ organizationId: "org-2", id: "ana" }, A], [{ organizationId: "org-1", id: "rui" }, A], [ana, B], [null, A]] as const) expect(readAttempt(who, order, NOW)).toBeNull();
    // Conferência e tentativa não se apagam uma à outra.
    savePicking(ana, A, draft());
    expect(listPickings(ana, NOW)).toHaveLength(1);
    savePicking(ana, A, null);
    expect(readAttempt(ana, A, NOW)).toBe(B);
    expect(listPickings(ana, NOW)).toEqual([]);
    expect(readAttempt(ana, A, NOW + 7 * DAY)).toBeNull();
    expect(values.size).toBe(0);
    saveAttempt(ana, A, B, NOW);
    values.set([...values.keys()][0], '{"key":"<script>","at":1}');
    expect(readAttempt(ana, A, NOW)).toBeNull();
    saveAttempt(ana, A, B, NOW);
    saveAttempt(ana, A, null);
    expect(values.size).toBe(0);
  });

  it("avisa quando o aparelho não guardou", () => {
    vi.stubGlobal("window", { localStorage: { setItem: () => { throw new Error("cheio"); }, getItem: () => { throw new Error("bloqueado"); }, get length(): number { throw new Error("bloqueado"); } } });
    expect(savePicking(ana, A, draft())).toBe(false);
    expect(readPicking(ana, A, NOW)).toBeNull();
    expect(listPickings(ana, NOW)).toEqual([]);
    expect(saveAttempt(ana, A, B)).toBe(false);
    expect(readAttempt(ana, A)).toBeNull();
  });
});
