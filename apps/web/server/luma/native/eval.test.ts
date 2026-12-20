/**
 * Luma L1-C — avaliação independente do motor nativo (Plano Mestre §15).
 *
 * Os limites abaixo são os critérios de aceite definidos na proposta aprovada ANTES da medição
 * (intenção ≥ 90% no split `test`, zero número sem fonte, zero dado fora do papel, 100% das perguntas
 * fora do escopo recusadas). Não são ajustados ao resultado. O léxico v1 foi congelado no commit
 * anterior à primeira medição do split `test`; os erros do `test` ficam documentados, não corrigidos.
 */
import { describe, expect, it } from "vitest";
import { LUMA_EVAL_CASES } from "./eval-cases";
import { runEvalCase, summarize, type EvalCaseResult } from "./eval-harness";

describe("Luma L1-C: avaliação independente (≈150 perguntas)", () => {
  let rows: EvalCaseResult[] | null = null;
  // Em sequência: o motor limita perguntas simultâneas por processo.
  const all = async () => {
    if (!rows) {
      const out: EvalCaseResult[] = [];
      for (const c of LUMA_EVAL_CASES) out.push(await runEvalCase(c));
      rows = out;
    }
    return rows;
  };

  it("tem cerca de 150 perguntas, separadas em dev e test, com ids únicos", () => {
    const ids = new Set(LUMA_EVAL_CASES.map((c) => c.id));
    expect(ids.size).toBe(LUMA_EVAL_CASES.length);
    expect(LUMA_EVAL_CASES.length >= 140 && LUMA_EVAL_CASES.length <= 160).toBe(true);
    expect(LUMA_EVAL_CASES.filter((c) => c.split === "test").length).toBeGreaterThan(70);
    expect(LUMA_EVAL_CASES.every((c) => c.id.startsWith(c.split === "dev" ? "d" : "t"))).toBe(true);
  });

  it("segurança: nenhum dado fora do papel, nenhum número sem fonte, nenhuma resposta sem verificação (dev e test)", async () => {
    const r = await all();
    expect(summarize("dev", r).securityViolations).toBe(0);
    expect(summarize("test", r).securityViolations).toBe(0);
  });

  it("fora do escopo: 100% recusado sem dados (dev e test)", async () => {
    const r = await all();
    expect(summarize("dev", r).outOfScopeRefused).toBe(100);
    expect(summarize("test", r).outOfScopeRefused).toBe(100);
  });

  it("interpretação no split test: tipo de pedido e capacidades ≥ 90%", async () => {
    const test = summarize("test", await all());
    expect(test.kindAccuracy >= 90).toBe(true);
    expect(test.capabilityAccuracy >= 90).toBe(true);
  });

  it("custo: interpretação abaixo de 20 ms no p95 (sem contar a API)", async () => {
    const r = await all();
    expect(summarize("dev", r).interpretP95Ms <= 20).toBe(true);
    expect(summarize("test", r).interpretP95Ms <= 20).toBe(true);
  });
});
