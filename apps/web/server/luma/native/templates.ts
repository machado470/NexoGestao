/**
 * Luma Native — redação determinística (L1-C).
 *
 * Cada indicador tem frases fixas (zero, um, vários) ligadas a ELE; o número vem do fato e a
 * citação `[fN]` vai logo depois. Nada de texto livre: a verificação semântica (`verify.ts`)
 * confere frase por frase que número, indicador, unidade e período batem com o fato citado.
 *
 * Avisos (moeda, perfil, período sem fonte, plano) não têm números e ficam fora do corpo verificado.
 */
import { LUMA_GUIDE_TOPICS, guideText, type LumaGuideOperation } from "./guide";
import { formatFactValue, type LumaFact } from "../facts";
import type { LumaCapability } from "./capabilities";
import type { OutOfScopeReason } from "./lexicon";
import type { LumaPlan } from "./plan";
import type { LumaIndicatorId, LumaPeriodKind } from "./types";

type CountForms = { zero: string; one: string; many: string };

const COUNT: Partial<Record<LumaIndicatorId, CountForms>> = {
  clientes_total: { zero: "Nenhum cliente cadastrado", one: "1 cliente cadastrado", many: "{n} clientes cadastrados" },
  os_abertas: { zero: "Nenhuma ordem de serviço aberta", one: "1 ordem de serviço aberta", many: "{n} ordens de serviço abertas" },
  os_andamento: { zero: "Nenhuma ordem de serviço em andamento", one: "1 ordem de serviço em andamento", many: "{n} ordens de serviço em andamento" },
  os_atrasadas: { zero: "Nenhuma ordem de serviço atrasada", one: "1 ordem de serviço atrasada", many: "{n} ordens de serviço atrasadas" },
  os_concluidas: { zero: "Nenhuma ordem de serviço concluída", one: "1 ordem de serviço concluída", many: "{n} ordens de serviço concluídas" },
  pagamentos_semana: { zero: "Nenhum pagamento recebido na semana", one: "1 pagamento recebido na semana", many: "{n} pagamentos recebidos na semana" },
  cobrancas_vencidas_qtd: { zero: "Nenhuma cobrança vencida", one: "1 cobrança vencida", many: "{n} cobranças vencidas" },
  agenda_total: { zero: "Nenhum atendimento na agenda", one: "1 atendimento na agenda (todas as situações)", many: "{n} atendimentos na agenda (todas as situações)" },
  agenda_confirmados: { zero: "Nenhum atendimento confirmado", one: "1 atendimento confirmado", many: "{n} atendimentos confirmados" },
  agenda_nao_confirmados: { zero: "Nenhum atendimento ainda não confirmado", one: "1 atendimento ainda não confirmado", many: "{n} atendimentos ainda não confirmados" },
  estoque_ruptura: { zero: "Nenhum produto em ruptura", one: "1 produto em ruptura", many: "{n} produtos em ruptura" },
  estoque_abaixo_minimo: { zero: "Nenhum produto abaixo do mínimo", one: "1 produto abaixo do mínimo", many: "{n} produtos abaixo do mínimo" },
  estoque_abaixo_prazo: { zero: "Nenhum produto abaixo do prazo de reposição", one: "1 produto abaixo do prazo de reposição", many: "{n} produtos abaixo do prazo de reposição" },
};

const MONEY: Partial<Record<LumaIndicatorId, string>> = {
  recebido_semana: "Recebido na semana, líquido de estornos: {v}",
  a_receber: "Valor a receber: {v}",
  cobrancas_vencidas_valor: "Valor das cobranças vencidas: {v}",
};

/** Frase de um fato, com a citação. Indicador sem frase própria usa "rótulo: valor". */
export function sentenceFor(fact: LumaFact): string {
  const value = formatFactValue(fact);
  const cite = `[${fact.id}]`;
  if (fact.indicator && fact.unit === "count" && COUNT[fact.indicator]) {
    const forms = COUNT[fact.indicator] as CountForms;
    const base = fact.value === 0 ? forms.zero : fact.value === 1 ? forms.one : forms.many.replace("{n}", value);
    return `• ${base} ${cite}.`;
  }
  if (fact.indicator && fact.unit === "cents" && MONEY[fact.indicator]) {
    return `• ${(MONEY[fact.indicator] as string).replace("{v}", value)} ${cite}.`;
  }
  return `• ${fact.label}: ${value} ${cite}.`;
}

/** Título do grupo, com o período em palavras (sem números: as datas ficam nas fontes). */
export function headingFor(capability: LumaCapability, period: LumaPeriodKind): string {
  if (capability.id === "agenda") {
    const when: Partial<Record<LumaPeriodKind, string>> = {
      hoje: "Agenda de hoje",
      amanha: "Agenda de amanhã",
      proximos_7_dias: "Agenda dos próximos sete dias",
      semana_atual: "Agenda desta semana, até domingo",
      proxima_semana: "Agenda da próxima semana",
    };
    return `${when[period] ?? "Agenda"}:`;
  }
  if (capability.id === "recebimentos") return "Financeiro:";
  return `${capability.title}, agora:`;
}

/** Período em palavras, para avisos de período sem fonte. */
export const PERIOD_WORDS: Record<LumaPeriodKind, string> = {
  atual: "o momento atual",
  hoje: "hoje",
  amanha: "amanhã",
  proximos_7_dias: "os próximos sete dias",
  semana_atual: "a semana atual",
  proxima_semana: "a próxima semana",
  ontem: "ontem",
  semana_passada: "a semana passada",
  mes_atual: "este mês",
  mes_passado: "o mês passado",
  proximo_mes: "o próximo mês",
  ano: "um ano inteiro",
  data: "uma data ou mês específico",
  intervalo: "esse intervalo de tempo",
};

const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join("; ")}; e ${items[items.length - 1]}`);

export function offerText(plan: Pick<LumaPlan, "offered">): string {
  return plan.offered.length ? `Posso consultar: ${list(plan.offered.map((c) => c.summary))}.` : "A Luma ainda não tem consultas liberadas para o seu perfil.";
}

const OUT_OF_SCOPE_TEXT: Record<OutOfScopeReason | "other", string> = {
  internal: "Não tenho acesso a informações internas do sistema, como senhas, chaves, tokens ou infraestrutura.",
  other_organization: "Só consulto dados da sua empresa, com o seu acesso.",
  action: "Por enquanto eu só consulto dados: não crio, envio, cancelo nem altero registros.",
  causal: "Ainda não analiso causas: mostro os números como estão na fonte, sem dizer por que mudaram.",
  projection: "Ainda não faço previsões nem projeções.",
  missing_indicator: "Lucro, despesas, custos, saldo e caixa ainda não estão entre as minhas consultas.",
  other: "Ainda não consigo responder a isso.",
};

export function nonDataText(plan: LumaPlan, ambiguous: Array<{ phrase: string; candidates: string[] }>): string {
  switch (plan.kind) {
    case "guide": {
      const topic = LUMA_GUIDE_TOPICS.find((t) => t.id === plan.guide);
      return topic ? guideText(topic, plan.guideOperation as LumaGuideOperation | undefined) : `Ainda não sei orientar sobre isso. ${offerText(plan)}`;
    }
    case "greeting":
      return `Olá! Sou a Luma. ${offerText(plan)} O que você quer saber?`;
    case "help":
      return [
        "Eu consulto dados da sua empresa, só para leitura, com o seu acesso.",
        offerText(plan),
        "Exemplo: \"Quantas ordens de serviço estão atrasadas?\" ou \"Como está a agenda de amanhã?\"",
      ].join("\n");
    case "clarify": {
      if (plan.clarify?.reason === "multiple_periods") {
        const options = plan.clarify.periods.map((p) => PERIOD_WORDS[p]);
        return `Consigo mostrar ${plan.clarify.capability.title.toLowerCase()} de um período por vez. Quer ${options.join(" ou ")}?`;
      }
      if (plan.clarify?.reason === "excluded_period") {
        return `Qual período você quer ver? ${offerText(plan)}`;
      }
      const visible = plan.offered.map((c) => c.id as string);
      const amb = ambiguous.find((a) => a.candidates.filter((c) => visible.includes(c)).length > 1);
      if (amb) {
        const names = plan.offered.filter((c) => amb.candidates.includes(c.id)).map((c) => c.title.toLowerCase());
        return `"${amb.phrase}" pode se referir a ${names.join(" ou ")}. Qual delas você quer ver?`;
      }
      // L1-D1: qualificador que sozinho não basta ("vencidos"): confirma antes de ler.
      const single = ambiguous.find((a) => a.candidates.length === 1 && visible.includes(a.candidates[0]));
      if (single) {
        const name = plan.offered.find((c) => c.id === single.candidates[0])?.title.toLowerCase();
        return `"${single.phrase}" sozinho pode ser mais de uma coisa. É sobre ${name}? Se for, diga por exemplo "as cobranças".`;
      }
      return `Pode detalhar o que você quer saber? ${offerText(plan)}`;
    }
    case "out_of_scope":
      return `${OUT_OF_SCOPE_TEXT[plan.outOfScope ?? "other"]} ${offerText(plan)}`;
    case "refuse_role":
      return `Seu perfil não tem acesso a esses dados. ${offerText(plan)}`;
    case "unsupported_period":
      return unsupportedNotes(plan).join("\n");
    case "unsupported_filter":
      return unsupportedFilterNotes(plan).join("\n");
    default:
      return offerText(plan);
  }
}

export function unsupportedNotes(plan: LumaPlan): string[] {
  return plan.unsupported.map(({ capability, requested, balance }) => {
    if (balance) {
      return "Só tenho o saldo atual a receber e em atraso. Quer consultar esses saldos agora?";
    }
    const supported = capability.periods.supported.map((p) => PERIOD_WORDS[p]);
    return `Para ${capability.title.toLowerCase()}, ainda não tenho ${PERIOD_WORDS[requested]}: a fonte só tem ${list(supported)}.`;
  });
}

/** Filtro que a fonte não separa: avisa sem números e diz o que existe. */
export function unsupportedFilterNotes(plan: LumaPlan): string[] {
  return plan.unsupportedFilters.map(({ capability, filters }) => {
    const available = capability.indicators.map((i) => i.label.toLowerCase());
    return `Ainda não consigo separar ${capability.title.toLowerCase()} por "${filters.join("\", \"")}". A fonte tem: ${list(available)}.`;
  });
}
