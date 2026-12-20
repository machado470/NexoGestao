/**
 * Decisão 7.3 (DB-1, ponto 5.2) — indicadores da tela inicial diante dos módulos contratados.
 *
 * Aprovada pelo proprietário em 09/12/2026 (Lote E):
 * 1. **Indicadores do Core e de módulos contratados ficam como estão** (valor e atalho).
 * 2. **Valor exclusivo de módulo não contratado é ocultado.** O cartão continua visível, sem o
 *    número, com "Disponível no módulo X" e a opção de contratação (`/billing`).
 * 3. **Valor preservado, destino não contratado:** o número fica. O atalho vai **para a OS**
 *    quando a mesma ação existe lá e a OS está no plano (`serviceOrderPath`); só sem essa
 *    alternativa ele vira a opção de contratação.
 *
 * Inativo: enquanto `HOME_KPIS_APPLY_COMMERCIAL_STATE` for `false` ou a aplicação na API
 * (`enforcement.active`) estiver desligada, todo cartão sai como hoje. Direitos indisponíveis
 * (carregando, erro, papel sem leitura) também não ocultam nada. A ligação à tela é do MOD-06b.
 */
import { findRouteModule, type TenantEntitlements } from "./commercial-navigation";

/** Interruptor da decisão 7.3. Fica desligado até a aprovação e o MOD-03b/06b. */
export const HOME_KPIS_APPLY_COMMERCIAL_STATE = false as const;

/** Destino da opção de contratação para quem está logado (`BillingRoute`). */
export const HOME_KPI_CONTRACT_PATH = "/billing";

export type HomeKpiId =
  | "recebido_semana"
  | "os_em_aberto"
  | "caixa_em_risco"
  | "falhas_comunicacao"
  | "clientes"
  | "agendamentos_hoje";

export type HomeKpiCard = {
  id: HomeKpiId;
  label: string;
  /** Atalho do cartão, igual ao `path` em `ExecutiveDashboard.tsx` (teste de contrato). */
  path: string;
  /**
   * Origem do número: `core` ou o módulo que produz o dado. Recebimentos e carteira vencida
   * vêm das cobranças da OS (FI-1): Gestão de serviços, não Financeiro.
   */
  dataArea: "core" | string;
  /**
   * Prioridade para a OS (aprovação da 7.3): tela da OS que oferece a mesma ação quando o
   * atalho principal é de módulo não contratado. Recebimentos e cobranças vencidas são
   * consultados, recebidos e cancelados na própria OS desde a PR 4b.
   */
  serviceOrderPath?: string;
};

export const HOME_KPI_CARDS: readonly HomeKpiCard[] = [
  { id: "recebido_semana", label: "Recebido na semana", path: "/finances?view=paid", dataArea: "gestao_servicos", serviceOrderPath: "/service-orders" },
  { id: "os_em_aberto", label: "O.S. em aberto", path: "/service-orders?status=open", dataArea: "gestao_servicos" },
  { id: "caixa_em_risco", label: "Caixa em risco", path: "/finances?view=charges&status=overdue", dataArea: "gestao_servicos", serviceOrderPath: "/service-orders" },
  { id: "falhas_comunicacao", label: "Falhas de comunicação", path: "/whatsapp", dataArea: "whatsapp" },
  { id: "clientes", label: "Clientes", path: "/customers", dataArea: "core" },
  { id: "agendamentos_hoje", label: "Agendamentos de hoje", path: "/calendar", dataArea: "gestao_servicos" },
];

export type HomeKpiAction =
  | { kind: "navigate"; path: string }
  | { kind: "contract"; path: typeof HOME_KPI_CONTRACT_PATH; moduleId: string; moduleName: string };

export type HomeKpiResolution = {
  /** `false` só quando o número é exclusivo de um módulo não contratado. */
  showValue: boolean;
  /** Texto no lugar do número (só quando `showValue` é `false`). */
  notice: string | null;
  action: HomeKpiAction;
  /** Diagnóstico: por que o cartão ficou assim. */
  reason: "inactive" | "unknown" | "preserved" | "value_not_contracted" | "service_order_route" | "destination_not_contracted";
};

/**
 * Estado do cartão. `enabled` existe para os testes exercitarem a regra com o interruptor
 * ligado; a tela usa o padrão (`HOME_KPIS_APPLY_COMMERCIAL_STATE`).
 */
export function resolveHomeKpi(
  card: HomeKpiCard,
  entitlements: TenantEntitlements | null | undefined,
  enabled: boolean = HOME_KPIS_APPLY_COMMERCIAL_STATE,
): HomeKpiResolution {
  const navigate: HomeKpiAction = { kind: "navigate", path: card.path };
  if (!entitlements) return { showValue: true, notice: null, action: navigate, reason: "unknown" };
  if (!enabled || entitlements.enforcement.active !== true) {
    return { showValue: true, notice: null, action: navigate, reason: "inactive" };
  }
  const contract = (moduleId: string, moduleName: string): HomeKpiAction => ({
    kind: "contract",
    path: HOME_KPI_CONTRACT_PATH,
    moduleId,
    moduleName,
  });

  // 2. Número exclusivo de módulo não contratado: oculto, com a opção de contratação.
  if (card.dataArea !== "core") {
    const dataModule = entitlements.modules.find(module => module.id === card.dataArea);
    // Módulo ausente do catálogo: não se presume falta de direito (nada é ocultado).
    if (dataModule && !dataModule.granted) {
      return {
        showValue: false,
        notice: `Disponível no módulo ${dataModule.name}`,
        action: contract(dataModule.id, dataModule.name),
        reason: "value_not_contracted",
      };
    }
  }

  // 3. Número preservado; atalho para tela de módulo não contratado: a OS, se estiver no plano;
  //    senão, a contratação.
  const destination = findRouteModule(card.path, entitlements.modules);
  if (destination && !destination.granted) {
    if (card.serviceOrderPath) {
      const serviceOrderModule = findRouteModule(card.serviceOrderPath, entitlements.modules);
      if (!serviceOrderModule || serviceOrderModule.granted) {
        return { showValue: true, notice: null, action: { kind: "navigate", path: card.serviceOrderPath }, reason: "service_order_route" };
      }
    }
    return { showValue: true, notice: null, action: contract(destination.id, destination.name), reason: "destination_not_contracted" };
  }

  // 1. Core ou módulo contratado: como hoje.
  return { showValue: true, notice: null, action: navigate, reason: "preserved" };
}

export function resolveHomeKpis(
  entitlements: TenantEntitlements | null | undefined,
  enabled: boolean = HOME_KPIS_APPLY_COMMERCIAL_STATE,
): Array<HomeKpiCard & { commercial: HomeKpiResolution }> {
  return HOME_KPI_CARDS.map(card => ({ ...card, commercial: resolveHomeKpi(card, entitlements, enabled) }));
}
