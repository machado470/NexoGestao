/**
 * MOD-06b — acesso direto por URL a uma tela de módulo. **Integrado no Lote L (I-3)**, com o interruptor
 * desligado: `CommercialRouteGate` (rotas do `App.tsx`) e `commercial-denial-events` (telas).
 *
 * Quem digita a URL de uma tela (ou abre um favorito) não passa pelo menu. Quando a navegação
 * modular estiver ligada, a tela de um módulo não contratado deve mostrar a contratação (upsell)
 * em vez de carregar e receber recusas da API. A regra é a mesma da navegação (MOD-06a) e do
 * gate das seções (Lote F), para que menu, URL e seções nunca divirjam:
 *
 * - interruptor `COMMERCIAL_NAVIGATION_HIDES_ITEMS` desligado → `allow`;
 * - API sem aplicação (`enforcement.active = false`) ou direitos indisponíveis → `allow`
 *   (falha aberta: a API é a autoridade);
 * - rota do Core → `allow`, sempre;
 * - rota de módulo concedido → `allow`; de módulo não concedido → `upsell`.
 *
 * Usado pelas rotas do `App.tsx` (`withMainLayout` → `CommercialRouteGate`) desde o Lote L.
 */
import {
  COMMERCIAL_NAVIGATION_HIDES_ITEMS,
  findRouteModule,
  type TenantEntitlements,
} from "./commercial-navigation";

/** Mesmo caminho que a API devolve na recusa (`COMMERCIAL_UPGRADE_PATH`). */
export const COMMERCIAL_UPGRADE_ROUTE = "/billing" as const;

/** Código da recusa comercial da API (MOD-03b), repassado pelo BFF em `data.upstreamCode`. */
export const COMMERCIAL_MODULE_DENIAL_CODE = "COMMERCIAL_MODULE_NOT_INCLUDED" as const;

export type CommercialRouteAccess =
  | { kind: "allow"; reason: "hides_off" | "enforcement_inactive" | "no_entitlements" | "core" | "included" }
  | { kind: "upsell"; moduleId: string; moduleName: string; upgradePath: typeof COMMERCIAL_UPGRADE_ROUTE };

export function commercialRouteAccess(
  route: string,
  entitlements: TenantEntitlements | null | undefined,
  hidesItems: boolean = COMMERCIAL_NAVIGATION_HIDES_ITEMS,
): CommercialRouteAccess {
  if (!hidesItems) return { kind: "allow", reason: "hides_off" };
  if (!entitlements) return { kind: "allow", reason: "no_entitlements" };
  if (!entitlements.enforcement.active) return { kind: "allow", reason: "enforcement_inactive" };
  const module = findRouteModule(route, entitlements.modules);
  if (!module) return { kind: "allow", reason: "core" };
  if (module.granted) return { kind: "allow", reason: "included" };
  return { kind: "upsell", moduleId: module.id, moduleName: module.name, upgradePath: COMMERCIAL_UPGRADE_ROUTE };
}

export type CommercialDenial = { module: string | null; missing: string[]; upgradePath: typeof COMMERCIAL_UPGRADE_ROUTE };

/**
 * Erro do tRPC que é a recusa comercial da API (403 `COMMERCIAL_MODULE_NOT_INCLUDED`), distinta da
 * recusa de papel (`FORBIDDEN` sem esse código). Devolve o módulo quando o BFF o repassou.
 */
export function commercialDenialFromError(error: unknown): CommercialDenial | null {
  const data = (error as { data?: { upstreamCode?: unknown; commercialDenial?: unknown } } | null)?.data;
  if (!data || data.upstreamCode !== COMMERCIAL_MODULE_DENIAL_CODE) return null;
  const details = data.commercialDenial as { module?: unknown; missing?: unknown } | undefined;
  const id = (value: unknown): value is string => typeof value === "string" && /^[a-z][a-z0-9_]{1,63}$/.test(value);
  const missing = Array.isArray(details?.missing) ? details!.missing.filter(id) : [];
  return { module: id(details?.module) ? details!.module : (missing[0] ?? null), missing, upgradePath: COMMERCIAL_UPGRADE_ROUTE };
}

export function isCommercialModuleDenial(error: unknown): boolean {
  return commercialDenialFromError(error) !== null;
}
