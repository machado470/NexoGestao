/**
 * Lote F — desacoplamento entre módulos (Nexo Modular).
 *
 * Uma tela de um módulo às vezes mostra uma seção que consulta outro módulo (materiais da OS
 * no Estoque, aviso de carga da Gestão de equipe, carteira de cobranças da Gestão de serviços
 * no Financeiro…). Com as restrições ligadas (MOD-03b), a API recusaria essas consultas para
 * quem não contratou o módulo de destino. Em vez de exigir o outro módulo (`requires`), a seção
 * **degrada**: some, ou dá lugar a um aviso, e a tela principal continua funcionando.
 *
 * A decisão usa o mesmo interruptor da navegação (MOD-06a): enquanto
 * `COMMERCIAL_NAVIGATION_HIDES_ITEMS` estiver desligado, ou a API não aplicar as restrições, todo
 * módulo está disponível e nada muda para os clientes. Falha aberta: sem direitos carregados
 * (carregando, erro, fora do layout), o módulo conta como disponível — a API é a autoridade.
 */
import { createContext, createElement, useContext, type ReactNode } from "react";
import { COMMERCIAL_NAVIGATION_HIDES_ITEMS, type TenantEntitlements } from "./commercial-navigation";

/** Módulos que hoje têm seções degradáveis em telas de outros módulos. */
export type DegradableModuleId = "estoque_produtos" | "gestao_equipe" | "gestao_servicos" | "inteligencia_empresarial" | "vendas_pdv";

/** Regra pura: o módulo só fica indisponível com o interruptor ligado, a API aplicando e o módulo não concedido. */
export function isModuleFeatureAvailable(
  moduleId: DegradableModuleId,
  entitlements: TenantEntitlements | null | undefined,
  hidesItems: boolean = COMMERCIAL_NAVIGATION_HIDES_ITEMS,
): boolean {
  if (!hidesItems || !entitlements?.enforcement.active) return true;
  const module = entitlements.modules.find(item => item.id === moduleId);
  if (!module) return true;
  return module.granted;
}

const CommercialEntitlementsContext = createContext<TenantEntitlements | null>(null);

/** Publica os direitos já lidos pelo layout (MOD-06a); não faz uma segunda leitura. */
export function CommercialEntitlementsProvider({
  value,
  children,
}: {
  value: TenantEntitlements | null | undefined;
  children: ReactNode;
}) {
  return createElement(CommercialEntitlementsContext.Provider, { value: value ?? null }, children);
}

/** Lote L (I-3): direitos publicados pelo layout (`null` fora dele, carregando ou com erro: falha aberta). */
export function useCommercialEntitlements(): TenantEntitlements | null {
  return useContext(CommercialEntitlementsContext);
}

/** `true` enquanto a seção do módulo pode consultar a API (sempre, com as restrições desligadas). */
export function useModuleAvailable(moduleId: DegradableModuleId): boolean {
  return isModuleFeatureAvailable(moduleId, useContext(CommercialEntitlementsContext));
}
