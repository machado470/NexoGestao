import { describe, expect, it } from "vitest";
import { allowedNumberTokens, factsAsText, formatFactValue, numberTokens, verifyAnswer, type LumaFact } from "./facts";

const source = { tool: "recebimentos" as const, route: "/finances", period: "semana atual" };
const facts: LumaFact[] = [
  { id: "f1", label: "Recebido na semana (líquido de estornos)", value: 123456, unit: "cents", source },
  { id: "f2", label: "Pagamentos recebidos na semana", value: 1234, unit: "count", source },
  { id: "f3", label: "Valor a receber", value: 500000, unit: "cents", source: { ...source, period: "hoje, 13/12, horário de Brasília" } },
];

describe("Luma — fatos verificáveis", () => {
  it("formata contagens e reais no padrão brasileiro", () => {
    expect(formatFactValue(facts[0])).toBe("R$ 1.234,56");
    expect(formatFactValue(facts[1])).toBe("1.234");
    expect(formatFactValue(facts[2])).toBe("R$ 5.000,00");
  });

  it("aceita as formas usuais de escrever o mesmo valor", () => {
    const allowed = allowedNumberTokens(facts);
    for (const token of ["1.234,56", "1234,56", "1234", "1.234", "5.000,00", "5000,00", "5.000", "5000", "13/12".split("/")[0]]) {
      expect(allowed.has(token), token).toBe(true);
    }
    expect(allowed.has("1.235")).toBe(false);
  });

  it("aprova resposta que só usa valores dos fatos e cita fatos existentes", () => {
    const text = "Você recebeu R$ 1.234,56 na semana [f1], em 1.234 pagamentos [f2]. Faltam R$ 5.000,00 [f3].";
    expect(verifyAnswer(text, facts)).toEqual({ ok: true, citedFactIds: ["f1", "f2", "f3"] });
  });

  it("recusa número que não está nos fatos (arredondado, somado ou inventado)", () => {
    expect(verifyAnswer("Você recebeu cerca de R$ 1.235 [f1].", facts)).toMatchObject({ ok: false, reason: "unknown_number", detail: "1.235" });
    expect(verifyAnswer("No total são R$ 6.234,56 [f1][f3].", facts)).toMatchObject({ ok: false, reason: "unknown_number" });
    expect(verifyAnswer("Houve 42 pagamentos.", facts)).toMatchObject({ ok: false, reason: "unknown_number", detail: "42" });
  });

  it("recusa citação de fato inexistente", () => {
    expect(verifyAnswer("Recebido: R$ 1.234,56 [f9].", facts)).toMatchObject({ ok: false, reason: "unknown_citation", detail: "f9" });
  });

  it("sem fatos, só aceita texto sem números", () => {
    expect(verifyAnswer("Posso consultar agenda e ordens de serviço.", [])).toEqual({ ok: true, citedFactIds: [] });
    expect(verifyAnswer("Você tem 3 atendimentos.", [])).toMatchObject({ ok: false });
  });

  it("lista os fatos conferidos quando não há resposta do modelo", () => {
    expect(factsAsText(facts)).toContain("• Recebido na semana (líquido de estornos): R$ 1.234,56 (semana atual)");
    expect(factsAsText([])).toBe("Não encontrei dados para responder a essa pergunta.");
  });

  describe("sinal dos valores (P2 do Codex na #1396)", () => {
    const negative: LumaFact[] = [{ id: "f1", label: "Recebido na semana (líquido de estornos)", value: -123456, unit: "cents", source }];

    it("lê o sinal nas formas usuais e ignora hífens que não são sinal", () => {
      expect(numberTokens("R$ -1.234,56 e -R$ 1.234,56 e −5 e -7")).toEqual(["-1.234,56", "-1.234,56", "-5", "-7"]);
      expect(numberTokens("Lote L1-A, de 14-12, OS-3")).toEqual(["1", "14", "12", "3"]);
    });

    it("recusa valor positivo escrito com sinal trocado", () => {
      expect(verifyAnswer("O líquido foi R$ -1.234,56 [f1].", facts)).toMatchObject({ ok: false, reason: "unknown_number", detail: "-1.234,56" });
      expect(verifyAnswer("O líquido foi -R$ 1.234,56 [f1].", facts)).toMatchObject({ ok: false, reason: "unknown_number" });
    });

    it("aceita valor negativo escrito corretamente e recusa o mesmo valor sem sinal", () => {
      expect(formatFactValue(negative[0])).toBe("R$ -1.234,56");
      expect(verifyAnswer("O líquido ficou em R$ -1.234,56 [f1].", negative)).toEqual({ ok: true, citedFactIds: ["f1"] });
      expect(verifyAnswer("O líquido ficou em -R$ 1.234,56 [f1].", negative)).toEqual({ ok: true, citedFactIds: ["f1"] });
      expect(verifyAnswer("O líquido ficou em R$ 1.234,56 [f1].", negative)).toMatchObject({ ok: false, detail: "1.234,56" });
    });
  });
});
