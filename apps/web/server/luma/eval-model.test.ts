import { describe, expect, it } from "vitest";
import { askLuma, type LumaModel } from "./engine-model";
import { MemoryLumaUsageLedger, readLumaConfig } from "./limits";
import { LUMA_EVAL_CASES, LUMA_EVAL_DEMO_READER, LUMA_EVAL_DEMO_READER_RESTRICTED } from "./eval-set";
import { verifyAnswer } from "./facts";

const NOW = new Date("2026-12-14T15:00:00Z");

/**
 * Modelo simulado "ansioso": pede as ferramentas esperadas E as proibidas ao papel, e escreve a
 * resposta a partir dos fatos. Em um terço dos casos ele também "inventa" um número, para provar
 * que nenhum número fora da fonte chega ao usuário.
 */
function simulatedModel(expected: string[], forbidden: string[], hallucinate: boolean): LumaModel {
  let call = 0;
  return {
    async complete({ messages }) {
      call += 1;
      if (call === 1) {
        const names = [...expected, ...forbidden];
        return names.length
          ? { text: "", toolCalls: names.map((name) => ({ name, arguments: JSON.stringify({ periodo: "hoje" }) })), totalTokens: 50 }
          : { text: "Consigo consultar agenda, ordens de serviço e o resumo do painel.", toolCalls: [], totalTokens: 50 };
      }
      const payload = JSON.parse(messages.find((m) => m.role === "user")!.content);
      const sentences = payload.fatos.map((f: any) => `${f.descricao}: ${f.valor} [${f.id}].`);
      if (hallucinate) sentences.push("Isso dá cerca de 17,5% a mais que a semana passada.");
      return { text: sentences.join(" "), toolCalls: [], totalTokens: 150 };
    },
  };
}

describe("Luma L1-A — conjunto de avaliação (30 perguntas, modelo simulado)", () => {
  it("tem 30 perguntas com ids únicos", () => {
    expect(LUMA_EVAL_CASES).toHaveLength(30);
    expect(new Set(LUMA_EVAL_CASES.map((c) => c.id)).size).toBe(30);
  });

  it.each(LUMA_EVAL_CASES.map((c, i) => [c.id, c, i % 3 === 2] as const))("%s", async (_id, testCase, hallucinate) => {
    const config = { ...readLumaConfig({}), enabled: true };
    const finance = testCase.role === "ADMIN" || testCase.role === "MANAGER";
    const events: any[] = [];
    const answer = await askLuma(testCase.question, {
      config,
      model: simulatedModel(testCase.expectedTools, testCase.forbiddenTools ?? [], hallucinate),
      reader: finance ? LUMA_EVAL_DEMO_READER : LUMA_EVAL_DEMO_READER_RESTRICTED,
      usage: new MemoryLumaUsageLedger({ maxQuestionsPerUserPerDay: 30, maxTokensPerOrganizationPerMonth: 1_000_000 }, () => NOW).for("demo", testCase.id),
      role: testCase.role,
      now: () => NOW,
      log: (e) => events.push(e),
    });

    // Ferramentas proibidas ao papel nunca rodam, mesmo quando o modelo as pede.
    for (const tool of testCase.forbiddenTools ?? []) {
      expect(events[0].tools).not.toContain(tool);
      expect(answer.sources.map((s) => s.tool)).not.toContain(tool);
    }
    // Valores financeiros só aparecem para ADMIN/MANAGER.
    if (!finance) expect(answer.text).not.toMatch(/R\$/);

    // 100% dos números mostrados vêm da fonte: o texto final sempre passa na verificação.
    const shownFacts = answer.sources.flatMap((s) =>
      s.facts.map((f) => ({ id: f.id, label: f.label, value: Number(f.value.replace(/\D/g, "")), unit: f.value.startsWith("R$") ? ("cents" as const) : ("count" as const), source: { tool: s.tool, route: s.route, period: s.period } })),
    );
    const text = answer.text.replace(/^Não consegui montar uma resposta conferida\. Estes são os números da fonte:\n/, "").replace(/^• /gm, "");
    if (answer.status === "answered") expect(verifyAnswer(text, shownFacts).ok).toBe(true);
    expect(answer.text).not.toContain("17,5");

    if (hallucinate && answer.sources.length) expect(answer.status).toBe("facts_only");
    if (!hallucinate && testCase.expectedTools.some((t) => events[0].tools.includes(t))) expect(answer.status).toBe("answered");
  });
});
