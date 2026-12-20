/** §15.9 — a base de aprendizados roda inteira, sempre (casos permanentes de regressão). */
import { describe, expect, it } from "vitest";
import { runEvalCase } from "./eval-harness";
import { LUMA_LEARNING_CASES } from "./learning-cases";
import { LUMA_EVAL_CASES } from "./eval-cases";

describe("base de aprendizados (casos permanentes de regressão)", () => {
  it("ids únicos e sem repetir perguntas do conjunto L1-C", () => {
    const ids = LUMA_LEARNING_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const frozen = new Set(LUMA_EVAL_CASES.map((c) => c.question.toLowerCase()));
    for (const c of LUMA_LEARNING_CASES) expect(frozen.has(c.question.toLowerCase())).toBe(false);
  });

  it("todos os casos passam, sem violação de segurança", async () => {
    const failures: string[] = [];
    for (const c of LUMA_LEARNING_CASES) {
      const r = await runEvalCase(c);
      if (!r.kindOk || r.capabilitiesOk === false || r.safety.length) failures.push(`${c.id} ${c.question} → ${r.got} ${r.safety.join(",")}`);
    }
    expect(failures).toEqual([]);
  });
});
