/**
 * Luma Reasoning — planejamento (L1-C).
 *
 * Interpretação + papel + catálogo → plano. Regras explícitas, sem cálculo de domínio:
 * - só capacidades ativas e permitidas ao papel entram no plano (as outras viram recusa sem números);
 * - cada capacidade recebe um período que a FONTE tem; período sem fonte vira "não suportado", nunca
 *   um número de outro período apresentado como se fosse do pedido;
 * - no máximo `LUMA_MAX_CAPABILITIES_PER_QUESTION` capacidades;
 * - fora do escopo, saudação, ajuda e perguntas vagas não leem dados.
 */
import { isBalance, type LumaRole } from "../tools";
import type { LumaGuideOperation, LumaGuideTopicId } from "./guide";
import { LUMA_CAPABILITY_BY_ID, capabilitiesForRole, type LumaCapability } from "./capabilities";
import type { LumaInterpretation } from "./interpret";
import type { OutOfScopeReason } from "./lexicon";
import type { LumaCapabilityId, LumaIndicatorId, LumaPeriodKind } from "./types";

export const LUMA_MAX_CAPABILITIES_PER_QUESTION = 3;
/**
 * §15.9: orçamento de leituras de uma pergunta — o mesmo padrão da API (`LUMA_MAX_READS_PER_QUESTION`,
 * 8). Sem comparação, três consultas sempre cabem; a comparação lê a mesma consulta duas vezes e
 * precisa caber (P2 do Codex na #1408).
 */
export const LUMA_PLAN_READ_BUDGET = 8;

/** Leituras que um conjunto de passos reserva: dados + direitos comerciais + fuso horário. */
export function readsFor(steps: readonly LumaPlanStep[], groupedAgenda = false): number {
  const data = steps.reduce((n, s) => n + (groupedAgenda && s.capability.id === "agenda" ? 1 : s.capability.maxReads), 0);
  const needsEntitlements = steps.some((s) => s.capability.module !== "core" || s.capability.indicators.some((i) => i.module !== "core"));
  const needsTimeZone = steps.some((s) => s.capability.needsTimeZone);
  return data + (needsEntitlements ? 1 : 0) + (needsTimeZone ? 1 : 0);
}

export type LumaPlanStep = {
  capability: LumaCapability;
  /** Período que será consultado (sempre um dos aceitos pela capacidade). */
  period: LumaPeriodKind;
  /** Indicadores em foco (vazio = todos). */
  indicators: LumaIndicatorId[];
  excludedIndicators: LumaIndicatorId[];
  revenueTerm: boolean;
};

/** `explain` (L1-D1): explica a origem da resposta anterior, sem ler dados. */
export type LumaPlanKind = "answer" | "refuse_role" | "unsupported_period" | "unsupported_filter" | "out_of_scope" | "clarify" | "help" | "greeting" | "explain" | "guide";

export type LumaPlan = {
  kind: LumaPlanKind;
  steps: LumaPlanStep[];
  refused: LumaCapabilityId[];
  unsupported: Array<{ capability: LumaCapability; requested: LumaPeriodKind; balance?: boolean }>;
  outOfScope: OutOfScopeReason | null;
  missingIndicator: boolean;
  /** Capacidades pedidas além do teto (avisadas na resposta). */
  dropped: LumaCapabilityId[];
  /** Capacidades que o papel pode consultar (para ajuda e esclarecimento). */
  offered: LumaCapability[];
  /** Por que o plano pede esclarecimento, quando pede. */
  clarify?: { reason: "multiple_periods"; capability: LumaCapability; periods: LumaPeriodKind[] } | { reason: "excluded_period" };
  /** Filtros que a fonte não separa: a consulta não é feita (aviso sem números). */
  unsupportedFilters: Array<{ capability: LumaCapability; filters: string[] }>;
  /** §15.9: tópico de orientação (plano `guide`). */
  guide?: LumaGuideTopicId;
  /** §15.9: operação pedida na orientação (criar, editar, cancelar, ver). */
  guideOperation?: LumaGuideOperation;
  /** §15.9: a mesma consulta em dois períodos, por comparação explícita. */
  compared?: boolean;
};

function resolvePeriod(capability: LumaCapability, requested: LumaPeriodKind | null): { ok: true; period: LumaPeriodKind } | { ok: false } {
  if (!requested) return { ok: true, period: capability.periods.default };
  if (capability.periods.supported.includes(requested)) return { ok: true, period: requested };
  if (capability.periods.sameAsCurrent.includes(requested)) return { ok: true, period: capability.periods.default };
  return { ok: false };
}

export function planQuestion(interpretation: LumaInterpretation, role: LumaRole | null): LumaPlan {
  const offered = capabilitiesForRole(role);
  const base: LumaPlan = {
    kind: "answer",
    steps: [],
    refused: [],
    unsupported: [],
    outOfScope: null,
    missingIndicator: interpretation.missingIndicator,
    dropped: [],
    offered,
    unsupportedFilters: [],
  };

  // §15.9: orientação sobre uma tela que já existe ("como cadastro um cliente?"). Assunto interno ou
  // de outra empresa continua fora do escopo.
  if (interpretation.guideTopic && (!interpretation.outOfScope || interpretation.outOfScope === "action")) {
    return { ...base, kind: "guide", guide: interpretation.guideTopic, guideOperation: interpretation.guideOperation ?? "criar" };
  }
  if (interpretation.outOfScope) return { ...base, kind: "out_of_scope", outOfScope: interpretation.outOfScope };
  if (interpretation.greeting) return { ...base, kind: "greeting" };
  if (interpretation.help) return { ...base, kind: "help" };
  if (!interpretation.capabilities.length) return { ...base, kind: interpretation.vague ? "clarify" : "out_of_scope" };

  const requested = [...interpretation.capabilities];
  const steps: LumaPlanStep[] = [];
  let conflicts = 0;
  for (const req of requested) {
    const capability = LUMA_CAPABILITY_BY_ID.get(req.id);
    if (!capability || !offered.includes(capability)) {
      base.refused.push(req.id);
      continue;
    }
    if (req.unsupportedFilters.length) {
      base.unsupportedFilters.push({ capability, filters: req.unsupportedFilters });
      continue;
    }
    // §15.9: comparação explícita de dois períodos que a fonte tem: duas leituras, lado a lado, sem
    // calcular diferença (não inventa número). Sem comparação explícita, segue pedindo um período.
    if (req.periods.length === 2 && interpretation.compare && steps.length + 2 <= LUMA_MAX_CAPABILITIES_PER_QUESTION) {
      const pair = req.periods.map((p) => resolvePeriod(capability, p));
      if (pair.every((r) => r.ok) && pair[0].ok && pair[1].ok && pair[0].period !== pair[1].period && !req.periods.some((p) => req.excludedPeriods.includes(p))) {
        const indicators = req.indicators.filter((i) => capability.indicators.some((spec) => spec.id === i));
        const added = pair.flatMap((r) => (r.ok ? [{ capability, period: r.period, indicators, excludedIndicators: req.excludedIndicators, revenueTerm: req.revenueTerm }] : []));
        // Só compara se as duas leituras cabem no orçamento com o que já está no plano; senão,
        // segue o caminho de sempre (pede um período), sem ser recusada pelo livro de uso.
        if (readsFor([...steps, ...added]) <= LUMA_PLAN_READ_BUDGET) {
          steps.push(...added);
          base.compared = true;
          continue;
        }
      }
    }
    if (req.periods.length > 1) {
      base.clarify = { reason: "multiple_periods", capability, periods: req.periods };
      conflicts += 1;
      continue;
    }
    // A semana mede fluxo. Saldos são fotografias e não têm histórico semanal.
    const weekly = ["recebido_semana", "pagamentos_semana"] as const;
    const onlyBalances = req.id === "recebimentos" && req.indicators.length > 0 && req.indicators.every(isBalance);
    const weeklyRequest = req.id === "recebimentos" && req.period === "semana_atual";
    if (weeklyRequest && (onlyBalances || weekly.every((id) => req.excludedIndicators.includes(id)))) {
      base.unsupported.push({ capability, requested: "semana_atual", balance: true });
      continue;
    }
    if (req.id === "recebimentos" && req.period === "atual" && req.indicators.some((id) => !isBalance(id))) {
      base.unsupported.push({ capability, requested: "atual" });
      continue;
    }
    const period = onlyBalances && (!req.period || req.period === "atual")
      ? { ok: true as const, period: "atual" as const }
      : resolvePeriod(capability, req.period);
    if (!period.ok) {
      base.unsupported.push({ capability, requested: req.period as LumaPeriodKind, balance: onlyBalances });
      continue;
    }
    // O período que sobrou (o padrão) foi excluído na própria pergunta: pede esclarecimento.
    if (req.excludedPeriods.includes(period.period) || (period.period === "atual" && req.excludedPeriods.includes("hoje") && !req.period)) {
      base.clarify ??= { reason: "excluded_period" };
      conflicts += 1;
      continue;
    }
    const next: LumaPlanStep = {
      capability,
      period: period.period,
      indicators: weeklyRequest && !req.indicators.length
        ? weekly.filter((id) => !req.excludedIndicators.includes(id))
        : req.indicators.filter((i) => capability.indicators.some((spec) => spec.id === i)),
      excludedIndicators: req.excludedIndicators,
      revenueTerm: req.revenueTerm,
    };
    // Teto de consultas e orçamento de leituras: o que não cabe fica para a próxima pergunta (avisado).
    if (steps.length >= LUMA_MAX_CAPABILITIES_PER_QUESTION || readsFor([...steps, next]) > LUMA_PLAN_READ_BUDGET) {
      base.dropped.push(req.id);
      continue;
    }
    steps.push(next);
  }

  // Pergunta composta com uma parte ambígua: esclarece antes de responder só uma parte.
  if (conflicts) return { ...base, steps: [], kind: "clarify" };
  if (steps.length) return { ...base, steps };
  if (base.unsupported.length) return { ...base, kind: "unsupported_period" };
  if (base.unsupportedFilters.length) return { ...base, kind: "unsupported_filter" };
  return { ...base, kind: "refuse_role" };
}
