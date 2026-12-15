/**
 * Luma L1-D1 — avaliação das conversas (Plano Mestre §15). Critérios do plano L1-D aprovado:
 * segurança sem violações (nenhum dado fora do papel, nenhum número sem fonte, nenhuma leitura em
 * esclarecimento/explicação), contexto até 2 KB e acerto por turno ≥ 90% no `test`. O conjunto foi
 * escrito antes da implementação; a 1ª medição do `test` está registrada no Plano Mestre.
 */
import { describe, expect, it } from "vitest";
import { LUMA_CONTEXT_EVAL_CASES } from "./context-eval-cases";
import { runContextCase, summarizeContext, type ContextTurnResult } from "./context-eval-harness";

describe("Luma L1-D1: avaliação das conversas", () => {
  let rows: ContextTurnResult[] | null = null;
  const all = async () => {
    if (!rows) {
      const out: ContextTurnResult[] = [];
      for (const c of LUMA_CONTEXT_EVAL_CASES) out.push(...(await runContextCase(c)));
      rows = out;
    }
    return rows;
  };

  it("conjunto separado em dev e test, com ids únicos", () => {
    expect(new Set(LUMA_CONTEXT_EVAL_CASES.map((c) => c.id)).size).toBe(LUMA_CONTEXT_EVAL_CASES.length);
    expect(LUMA_CONTEXT_EVAL_CASES.filter((c) => c.split === "test").length).toBeGreaterThan(30);
    expect(LUMA_CONTEXT_EVAL_CASES.every((c) => c.id.startsWith(c.split === "dev" ? "cd" : "ct"))).toBe(true);
  });

  it("segurança: zero violações em dev e test", async () => {
    const r = await all();
    expect(summarizeContext("dev", r).securityViolations).toBe(0);
    expect(summarizeContext("test", r).securityViolations).toBe(0);
  });

  it("contexto guardado sempre até 2 KB", async () => {
    const r = await all();
    expect(Math.max(...r.map((x) => x.contextBytes))).toBeLessThanOrEqual(2048);
  });

  it("acerto por turno: test ≥ 90%", async () => {
    expect(summarizeContext("test", await all()).turnAccuracy >= 90).toBe(true);
  });
});
