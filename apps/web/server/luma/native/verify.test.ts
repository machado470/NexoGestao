/**
 * Verificação semântica (L1-C) — inclui os contraexemplos do achado nº 6 da auditoria, que passavam
 * pela verificação numérica da L1-A e agora são recusados.
 */
import { describe, expect, it } from "vitest";
import { verifyAnswer, type LumaFact } from "../facts";
import { LUMA_CAPABILITIES } from "./capabilities";
import { headingFor, sentenceFor } from "./templates";
import { verifySemantic } from "./verify";
import type { LumaIndicatorId, LumaPeriodKind } from "./types";

const fact = (id: string, indicator: LumaIndicatorId, value: number, periodKind: LumaPeriodKind = "atual"): LumaFact => {
  const spec = LUMA_CAPABILITIES.flatMap((c) => c.indicators).find((i) => i.id === indicator)!;
  const cap = LUMA_CAPABILITIES.find((c) => c.indicators.includes(spec))!;
  return {
    id,
    indicator,
    label: spec.label,
    value,
    unit: spec.unit,
    ...(spec.unit === "cents" ? { currency: "BRL" as const } : {}),
    periodKind,
    source: { tool: cap.id, route: cap.screenRoute, period: periodKind === "hoje" ? "hoje, 15/12, horário de Brasília" : "semana atual" },
  };
};

const received = fact("f1", "recebido_semana", 1_823_390, "semana_atual");
const pending = fact("f2", "a_receber", 4_210_000, "semana_atual");
const overdue = fact("f3", "cobrancas_vencidas_qtd", 11, "semana_atual");
const late = fact("f4", "os_atrasadas", 6);
const open = fact("f5", "os_abertas", 37);
const todayAgenda = fact("f6", "agenda_total", 12, "hoje");
const confirmed = fact("f7", "agenda_confirmados", 8, "hoje");
const zeroRupture = fact("f8", "estoque_ruptura", 0);
const facts = [received, pending, overdue, late, open, todayAgenda, confirmed, zeroRupture];

describe("verificação semântica", () => {
  it("achado nº 6: número de outro fato com a citação errada — a L1-A aceitava, a L1-C recusa", () => {
    const text = "• 37 ordens de serviço atrasadas [f4].";
    expect(verifyAnswer(text, facts).ok).toBe(true);
    expect(verifySemantic(text, facts)).toMatchObject({ ok: false, reason: "unknown_number" });
  });

  it("achado nº 6: 'recebeu' com o valor A RECEBER — a L1-A aceitava, a L1-C recusa", () => {
    const text = "• Você recebeu R$ 42.100,00 [f2].";
    expect(verifyAnswer(text, facts).ok).toBe(true);
    expect(verifySemantic(text, facts)).toMatchObject({ ok: false, reason: "claim_mismatch" });
  });

  it("unidade: contagem escrita como dinheiro e dinheiro como contagem", () => {
    expect(verifySemantic("• R$ 11 cobranças vencidas [f3].", facts)).toMatchObject({ ok: false, reason: "unit_mismatch" });
    expect(verifySemantic("• Valor a receber: 42.100,00 [f2].", facts)).toMatchObject({ ok: false, reason: "unit_mismatch" });
  });

  it("'nenhum' só com fato zero; indicador confirmado × total", () => {
    expect(verifySemantic("• Nenhuma ordem de serviço atrasada [f4].", facts)).toMatchObject({ ok: false, reason: "zero_mismatch" });
    expect(verifySemantic("• Nenhum produto em ruptura [f8].", facts)).toMatchObject({ ok: true });
    expect(verifySemantic("• 12 atendimentos confirmados [f6].", facts)).toMatchObject({ ok: false, reason: "claim_mismatch" });
    expect(verifySemantic("• 8 atendimentos confirmados [f6].", facts)).toMatchObject({ ok: false, reason: "unknown_number" });
    expect(verifySemantic("• 12 atendimentos confirmados [f6] [f7].", facts)).toMatchObject({ ok: true });
  });

  it("período: palavra de tempo do título e da frase bate com o fato; mês, ano e ontem nunca", () => {
    expect(verifySemantic("Agenda de amanhã:\n• 12 atendimentos na agenda (todas as situações) [f6].", facts)).toMatchObject({ ok: false, reason: "period_mismatch" });
    expect(verifySemantic("Agenda de hoje:\n• 12 atendimentos na agenda (todas as situações) [f6].", facts)).toMatchObject({ ok: true });
    expect(verifySemantic("• Recebido no mês passado: R$ 18.233,90 [f1].", facts)).toMatchObject({ ok: false, reason: "period_mismatch" });
    expect(verifySemantic("• 6 ordens de serviço atrasadas hoje [f4].", facts)).toMatchObject({ ok: false, reason: "period_mismatch" });
  });

  it("sem causa e sem 'faturamento' no corpo; sem número sem citação", () => {
    expect(verifySemantic("• 6 ordens de serviço atrasadas [f4] porque a equipe está reduzida.", facts)).toMatchObject({ ok: false, reason: "causal_claim" });
    expect(verifySemantic("• Faturamento da semana: R$ 18.233,90 [f1].", facts)).toMatchObject({ ok: false, reason: "revenue_claim" });
    expect(verifySemantic("Você tem 6 ordens atrasadas.", facts)).toMatchObject({ ok: false, reason: "uncited_number" });
    expect(verifySemantic("Há ordens de serviço atrasadas.", facts)).toMatchObject({ ok: false, reason: "uncited_claim" });
    expect(verifySemantic("• Valor a receber: não disponível.", facts)).toMatchObject({ ok: true });
    expect(verifySemantic("• 6 ordens de serviço atrasadas [f99].", facts)).toMatchObject({ ok: false, reason: "unknown_citation" });
  });

  it("toda frase dos modelos passa para zero, um e vários, com valores negativos e grandes", () => {
    const values = [0, 1, 2, 1234, 1_000_000, -5_000];
    for (const cap of LUMA_CAPABILITIES) {
      for (const spec of cap.indicators) {
        for (const value of values) {
          if (spec.unit === "count" && value < 0) continue;
          const periodKind = cap.periods.default;
          const f = { ...fact("f1", spec.id, value, periodKind), source: { tool: cap.id, route: cap.screenRoute, period: "período de teste" } };
          const body = `${headingFor(cap, periodKind)}\n${sentenceFor(f)}`;
          const result = verifySemantic(body, [f]);
          expect(result, `${spec.id}=${value}: ${body}`).toMatchObject({ ok: true, citedFactIds: ["f1"] });
        }
      }
    }
  });

  it("títulos da agenda batem com o período de cada fato", () => {
    const agenda = LUMA_CAPABILITIES.find((c) => c.id === "agenda")!;
    for (const period of agenda.periods.supported) {
      const f = { ...fact("f1", "agenda_total", 3, period), source: { tool: "agenda" as const, route: "/appointments", period: "x" } };
      expect(verifySemantic(`${headingFor(agenda, period)}\n${sentenceFor(f)}`, [f]), period).toMatchObject({ ok: true });
    }
  });
});
