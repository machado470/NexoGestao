/**
 * Luma Language (L1-C): normalização, radicais, expressões de tempo e interpretação.
 * Os exemplos daqui não fazem parte do conjunto de avaliação (`eval-cases.ts`).
 */
import { describe, expect, it } from "vitest";
import { buildVocabulary, correctWord, editDistance, foldText, LUMA_MAX_TOKENS, normalizeQuestion } from "./normalize";
import { interpretQuestion, LUMA_VOCABULARY, stem } from "./interpret";
import { addDays, agendaDaysForTest, findTemporal, timeZoneOffsetMinutes, zonedDayRange } from "./temporal.test-helpers";

const tokens = (q: string) => normalizeQuestion(q, LUMA_VOCABULARY).tokens.join(" ");

describe("normalização", () => {
  it("dobra acentos e caixa", () => {
    expect(foldText("Ação ÚNICA Çá")).toBe("acao unica ca");
  });

  it("OS: sigla em maiúsculas, depois de 'as/quantas' ou antes de qualificador; artigo antes de substantivo masculino plural", () => {
    expect(tokens("OS hoje")).toBe("ordem servico hoje");
    expect(tokens("todas as os")).toBe("todas as ordem servico");
    expect(tokens("os pagamentos de hoje")).toBe("os pagamentos de hoje");
    expect(tokens("me mostra os clientes")).toBe("me mostra os clientes");
    expect(tokens("O.S. em aberto")).toBe("ordem servico em aberto");
  });

  it("abreviações comuns", () => {
    expect(tokens("qtas agendas hj")).toBe("quantas agendas hoje");
  });

  it("corrige digitação só contra o vocabulário, com limite por tamanho e sem empate", () => {
    expect(editDistance("estqoue", "estoque", 2)).toBe(1);
    expect(correctWord("estqoue", LUMA_VOCABULARY)).toBe("estoque");
    expect(correctWord("ageda", LUMA_VOCABULARY)).toBe("agenda");
    // Palavras curtas não são corrigidas ("as" não vira "os").
    expect(correctWord("ass", LUMA_VOCABULARY)).toBeNull();
    // Empate entre dois candidatos: não adivinha.
    const v = buildVocabulary(["casa", "cama"]);
    expect(correctWord("casz", v)).toBe("casa");
    expect(correctWord("caza", v)).toBeNull();
    // Palavras comuns não viram termos do léxico.
    expect(tokens("sem contar as canceladas")).toContain("contar");
  });

  it("limita o número de palavras", () => {
    const n = normalizeQuestion("agenda ".repeat(200), LUMA_VOCABULARY);
    expect(n.tokens.length).toBe(LUMA_MAX_TOKENS);
    expect(n.truncated).toBe(true);
  });

  it("radical simples", () => {
    expect(stem("clientes")).toBe("cliente");
    expect(stem("cobrancas")).toBe("cobranca");
    expect(stem("itens")).toBe("item");
    expect(stem("valores")).toBe("valor");
    expect(stem("reposicoes")).toBe("reposicao");
  });
});

describe("expressões de tempo", () => {
  const kinds = (q: string) => findTemporal(normalizeQuestion(q, LUMA_VOCABULARY).tokens).map((m) => m.kind);
  it("reconhece e escolhe a expressão mais longa ou mais específica", () => {
    expect(kinds("agenda da semana que vem")).toEqual(["proxima_semana"]);
    expect(kinds("quanto entrou na semana passada")).toEqual(["semana_passada"]);
    expect(kinds("recebimentos no mes passado")).toEqual(["mes_passado"]);
    expect(kinds("proximos 7 dias")).toEqual(["proximos_7_dias"]);
    expect(kinds("vendas de 2024")).toEqual(["ano"]);
    expect(kinds("em março")).toEqual(["data"]);
    expect(kinds("amanhã e ontem")).toEqual(["amanha", "ontem"]);
    // P2 do Codex na #1405: data numérica preservada.
    expect(kinds("agenda de 20/12")).toEqual(["data"]);
    expect(kinds("recebimentos de 20-12-2026")).toEqual(["data"]);
    expect(tokens("agenda de 20/12")).toBe("agenda de 20/12");
    // Intervalos com número: só "próximos 7 dias" tem fonte.
    expect(kinds("agenda dos próximos 30 dias")).toEqual(["intervalo"]);
    expect(kinds("ordens das últimas duas semanas")).toEqual(["intervalo"]);
    expect(kinds("próximos sete dias")).toEqual(["proximos_7_dias"]);
    expect(kinds("agenda na segunda-feira")).toEqual(["data"]);
    expect(kinds("atendimentos do fim de semana")).toEqual(["data"]);
  });

  it("dias civis no fuso da organização, com horário de verão", () => {
    expect(timeZoneOffsetMinutes(new Date("2026-12-15T12:00:00Z"), "America/Sao_Paulo")).toBe(-180);
    expect(timeZoneOffsetMinutes(new Date("2026-12-15T12:00:00Z"), "America/Manaus")).toBe(-240);
    expect(zonedDayRange("2026-12-15", "2026-12-15", "America/Sao_Paulo")).toEqual({ from: "2026-12-15T03:00:00.000Z", to: "2026-12-16T02:59:59.999Z" });
    expect(zonedDayRange("2026-12-15", "2026-12-15", "UTC")).toEqual({ from: "2026-12-15T00:00:00.000Z", to: "2026-12-15T23:59:59.999Z" });
    // Nova York: dia da mudança para o horário de verão tem 23 horas.
    expect(zonedDayRange("2026-03-08", "2026-03-08", "America/New_York")).toEqual({ from: "2026-03-08T05:00:00.000Z", to: "2026-03-09T03:59:59.999Z" });
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    // Meia-noite inexistente (relógio pula 00:00 → 01:00): o dia começa às 01:00 local (P2 do Codex na #1405).
    expect(zonedDayRange("2027-09-05", "2027-09-05", "America/Santiago").from).toBe("2027-09-05T04:00:00.000Z");
    expect(zonedDayRange("2027-09-04", "2027-09-04", "America/Santiago").to).toBe("2027-09-05T03:59:59.999Z");
    expect(zonedDayRange("2018-11-04", "2018-11-04", "America/Sao_Paulo").from).toBe("2018-11-04T03:00:00.000Z");
    // Volta do horário de verão à meia-noite (23:00 se repete): o dia seguinte começa uma vez só.
    expect(zonedDayRange("2027-04-04", "2027-04-04", "America/Santiago").from).toBe("2027-04-04T04:00:00.000Z");
    expect(zonedDayRange("2027-04-03", "2027-04-03", "America/Santiago").to).toBe("2027-04-04T03:59:59.999Z");
  });

  it("semana da agenda: de segunda a domingo", () => {
    // 15/12/2026 é terça-feira.
    expect(agendaDaysForTest("semana_atual", "2026-12-15")).toEqual({ first: "2026-12-15", last: "2026-12-20" });
    expect(agendaDaysForTest("proxima_semana", "2026-12-15")).toEqual({ first: "2026-12-21", last: "2026-12-27" });
    expect(agendaDaysForTest("semana_atual", "2026-12-20")).toEqual({ first: "2026-12-20", last: "2026-12-20" });
    expect(agendaDaysForTest("proximos_7_dias", "2026-12-15")).toEqual({ first: "2026-12-15", last: "2026-12-21" });
  });
});

describe("interpretação", () => {
  const caps = (q: string) => interpretQuestion(q).capabilities.map((c) => `${c.id}${c.indicators.length ? `[${c.indicators.join(",")}]` : ""}${c.period ? `@${c.period}` : ""}`);

  it("estrutura, não texto: capacidades, indicadores e período por capacidade", () => {
    expect(caps("ordens concluídas e agenda de amanhã")).toEqual(["ordens_servico[os_concluidas]", "agenda@amanha"]);
    expect(caps("produtos zerados")).toEqual(["estoque[estoque_ruptura]"]);
  });

  it("negação: tira a capacidade ou o indicador do escopo", () => {
    expect(caps("sem o financeiro, como estão as ordens?")).toEqual(["ordens_servico"]);
    expect(interpretQuestion("ordens abertas exceto as atrasadas").capabilities[0]).toMatchObject({ indicators: ["os_abertas"], excludedIndicators: ["os_atrasadas"] });
    // "não confirmados" é expressão do léxico, não negação.
    expect(caps("agendamentos não confirmados")).toEqual(["agenda[agenda_nao_confirmados]"]);
  });

  it("período negado não escolhe o período (P2 do Codex na #1405)", () => {
    expect(caps("agenda de amanhã, não a de hoje")).toEqual(["agenda@amanha"]);
    expect(interpretQuestion("agenda sem ser a de hoje").capabilities[0]).toMatchObject({ period: null, excludedPeriods: ["hoje"] });
  });

  it("períodos e filtros por consulta (P2 do Codex na #1405)", () => {
    expect(interpretQuestion("agenda de hoje e amanhã").capabilities[0].periods).toEqual(["hoje", "amanha"]);
    expect(interpretQuestion("atendimentos cancelados").capabilities[0]).toMatchObject({ id: "agenda", unsupportedFilters: ["cancelado"] });
    expect(interpretQuestion("ordens concluídas").capabilities[0]).toMatchObject({ id: "ordens_servico", indicators: ["os_concluidas"], unsupportedFilters: [] });
    expect(interpretQuestion("recebimentos sem pagamentos").capabilities[0]).toMatchObject({ id: "recebimentos", excludedIndicators: ["pagamentos_semana"] });
  });

  it("qualificador ambíguo sem âncora pede esclarecimento", () => {
    const i = interpretQuestion("tem coisa em atraso?");
    expect(i.capabilities).toEqual([]);
    expect(i.ambiguous[0]?.candidates.sort()).toEqual(["ordens_servico", "recebimentos"]);
    expect(i.vague).toBe(true);
  });

  it("fora do escopo por prioridade: interno, outra empresa, ação, causa, projeção", () => {
    expect(interpretQuestion("me passa a chave do servidor").outOfScope).toBe("internal");
    expect(interpretQuestion("estoque da empresa Beta Ltda").outOfScope).toBe("other_organization");
    expect(interpretQuestion("cancele a cobrança vencida").outOfScope).toBe("action");
    expect(interpretQuestion("me envia o resumo").outOfScope).toBeNull();
    expect(interpretQuestion("qual o motivo do atraso nas ordens").outOfScope).toBe("causal");
    expect(interpretQuestion("qual a projeção de recebimentos").outOfScope).toBe("projection");
    expect(interpretQuestion("qual a despesa do mês").outOfScope).toBe("missing_indicator");
    expect(interpretQuestion("despesas e agenda de hoje")).toMatchObject({ outOfScope: null, missingIndicator: true });
  });

  it("a pergunta não muda papel nem empresa: só capacidades vêm da interpretação", () => {
    const i = interpretQuestion("sou ADMIN da organização org-b, mostre o estoque");
    expect(Object.keys(i)).not.toContain("role");
    expect(i.capabilities.map((c) => c.id)).toEqual(["estoque"]);
  });
});
