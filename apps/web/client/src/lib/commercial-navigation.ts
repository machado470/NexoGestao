/**
 * MOD-06a: fundação da navegação modular.
 *
 * Liga cada item de navegação ao módulo comercial a que pertence e ao direito efetivo
 * que a API devolve em `GET /commercial/entitlements` (MOD-03a). Não há um segundo mapa
 * de módulos: as rotas de cada módulo vêm do catálogo vigente (`includes`), pela própria
 * API. O que não pertence a nenhum módulo é Core.
 *
 * Regra deste lote: **a navegação nunca é reduzida pelo estado comercial.** A visibilidade
 * continua decidida só pelo RBAC (`rbac.ts`). Ocultar ou bloquear módulos depende do
 * MOD-03b (política aprovada e aplicação ligada pelo proprietário).
 */

/** Interruptor da navegação. Fica desligado até a decisão do MOD-03b. */
export const COMMERCIAL_NAVIGATION_HIDES_ITEMS = false as const;

export type TenantModuleEntitlement = {
  id: string;
  name: string;
  availability: string;
  routes: readonly string[];
  granted: boolean;
  roleAllowed: boolean;
  allowed: boolean;
};

export type TenantEntitlements = {
  /**
   * Lote L (I-3): estado comercial da organização (`tenantEnforcementView` na API, normalizado no BFF).
   * Só `active = true` (estágio `enforce` com política modular) muda a tela; `shadow` nunca.
   */
  enforcement: { active: boolean; mode?: "inactive" | "shadow" | "enforce" };
  policy: { key: string };
  catalogVersion: string;
  plan: { code: string; name: string };
  modules: readonly TenantModuleEntitlement[];
};

/**
 * Rotas do web que redirecionam para outra (App.tsx). O catálogo `2026-12-07.modular-v2`
 * lista `/finance`, que redireciona para `/finances`, a página real do Financeiro.
 * Corrigir o `includes` exige uma nova versão do catálogo (o conteúdo publicado é imutável).
 */
export const NAVIGATION_ROUTE_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "/finances": ["/finance", "/launches", "/invoices", "/expenses"],
};

/**
 * - `core`: não pertence a módulo (Core, sempre incluído);
 * - `included`: pertence a um módulo concedido;
 * - `not_included`: pertence a um módulo não concedido (com a política legada, não ocorre);
 * - `unknown`: direitos indisponíveis (carregando, erro ou sem leitura para o papel).
 */
export type NavigationCommercialState = "core" | "included" | "not_included" | "unknown";

export type NavigationCommercialInfo = {
  area: string;
  moduleName: string | null;
  state: NavigationCommercialState;
};

function normalizeRoute(route: string): string {
  const path = String(route ?? "").split(/[?#]/)[0].trim();
  if (!path) return "";
  const withSlash = path.startsWith("/") ? path : `/${path}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : withSlash;
}

/** `route` é `prefix` ou fica abaixo dele, por segmento (`/finances` não é `/finance`). */
export function routeMatches(route: string, prefix: string): boolean {
  const r = normalizeRoute(route);
  const p = normalizeRoute(prefix);
  if (!r || !p) return false;
  return r === p || r.startsWith(`${p}/`);
}

/** Módulo a que a rota pertence (prefixo mais específico vence) ou `null` (Core). */
export function findRouteModule(
  route: string,
  modules: readonly TenantModuleEntitlement[],
): TenantModuleEntitlement | null {
  const normalized = normalizeRoute(route);
  // Nos dois sentidos: a página real herda os apelidos do catálogo, e um apelido digitado na URL
  // (`/launches`) herda o módulo da página para onde redireciona (`/finances`). Lote H (MOD-06b).
  const targets = Object.entries(NAVIGATION_ROUTE_ALIASES)
    .filter(([, aliases]) => aliases.some(alias => routeMatches(normalized, alias)))
    .flatMap(([target, aliases]) => [target, ...aliases]);
  const candidates = [route, ...(NAVIGATION_ROUTE_ALIASES[normalized] ?? []), ...targets];
  let best: { module: TenantModuleEntitlement; length: number } | null = null;
  for (const module of modules) {
    for (const prefix of module.routes) {
      if (!candidates.some(candidate => routeMatches(candidate, prefix))) continue;
      const length = normalizeRoute(prefix).length;
      if (!best || length > best.length) best = { module, length };
    }
  }
  return best?.module ?? null;
}

export function describeNavigationRoute(
  route: string,
  entitlements: TenantEntitlements | null | undefined,
): NavigationCommercialInfo {
  if (!entitlements) return { area: "unknown", moduleName: null, state: "unknown" };
  const module = findRouteModule(route, entitlements.modules);
  if (!module) return { area: "core", moduleName: null, state: "core" };
  return {
    area: module.id,
    moduleName: module.name,
    state: module.granted ? "included" : "not_included",
  };
}

/**
 * Visibilidade final do item: a do RBAC. O estado comercial só passa a contar quando o
 * interruptor da navegação **e** a aplicação na API estiverem ligados (MOD-03b).
 */
export function isNavigationItemVisible(
  rbacVisible: boolean,
  info: NavigationCommercialInfo,
  entitlements: TenantEntitlements | null | undefined,
  hidesItems: boolean = COMMERCIAL_NAVIGATION_HIDES_ITEMS,
): boolean {
  if (!rbacVisible) return false;
  if (!hidesItems || !entitlements?.enforcement.active) return true;
  return info.state !== "not_included";
}

type NavigableSection = { items: ReadonlyArray<{ route: string }> };

/** Acrescenta o estado comercial a cada item, sem remover nenhum. */
export function annotateNavigationSections<S extends NavigableSection>(
  sections: readonly S[],
  entitlements: TenantEntitlements | null | undefined,
): Array<Omit<S, "items"> & { items: Array<S["items"][number] & { commercial: NavigationCommercialInfo }> }> {
  return sections.map(section => ({
    ...section,
    items: section.items.map(item => ({
      ...item,
      commercial: describeNavigationRoute(item.route, entitlements),
    })),
  }));
}

/** Atributos de diagnóstico no item (sem efeito visual). */
export function navigationCommercialAttributes(info: NavigationCommercialInfo | undefined) {
  if (!info) return {};
  return {
    "data-commercial-area": info.area,
    "data-commercial-state": info.state,
  } as const;
}
