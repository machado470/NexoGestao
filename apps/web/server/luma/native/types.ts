/**
 * Luma Native (L1-C) — tipos compartilhados entre Language, Reasoning, catálogo e verificação.
 */
import type { LumaToolName } from "../facts";

export type LumaCapabilityId = LumaToolName;

export type LumaIndicatorId =
  | "clientes_total"
  | "os_abertas"
  | "os_andamento"
  | "os_atrasadas"
  | "os_concluidas"
  | "recebido_semana"
  | "pagamentos_semana"
  | "a_receber"
  | "cobrancas_vencidas_qtd"
  | "cobrancas_vencidas_valor"
  | "agenda_total"
  | "agenda_confirmados"
  | "agenda_nao_confirmados"
  | "estoque_ruptura"
  | "estoque_abaixo_minimo"
  | "estoque_abaixo_prazo";

/** Períodos que a Luma reconhece na pergunta. Nem todo período tem fonte (ver catálogo). */
export type LumaPeriodKind =
  | "atual"
  | "hoje"
  | "amanha"
  | "proximos_7_dias"
  | "semana_atual"
  | "proxima_semana"
  | "ontem"
  | "semana_passada"
  | "mes_atual"
  | "mes_passado"
  | "proximo_mes"
  | "ano"
  | "data"
  /** Intervalo explícito sem fonte ("próximos 30 dias", "últimas 2 semanas"). */
  | "intervalo";

/** Módulos comerciais do catálogo (MOD-02a) que as cinco capacidades usam. */
export type LumaCommercialModule = "core" | "financeiro" | "gestao_servicos" | "estoque_produtos";
