/**
 * Catálogo modular servido por `/billing/catalog` (Nexo Modular, MOD-02a).
 * O frontend não guarda preços: só normaliza o que a API publica e calcula a
 * estimativa exibida. A validação que vale é a do backend.
 */

export type CatalogAvailability = "available" | "partial" | "unavailable" | "external_provider";

export type CatalogModule = {
  id: string;
  name: string;
  description: string;
  /** `null` = preço ainda não definido pelo catálogo oficial. */
  priceCents: number | null;
  availability: CatalogAvailability;
  availabilityNote: string | null;
  requires: string[];
  excludedCosts: string | null;
};

export type ModularCatalog = {
  version: string;
  status: "proposal" | "published";
  core: { name: string; priceCents: number; includedUsers: number; includes: string[] };
  modules: CatalogModule[];
  users: { min: number; max: number };
  extraUserCents: number | null;
};

const AVAILABILITY = new Set<CatalogAvailability>(["available", "partial", "unavailable", "external_provider"]);

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const cents = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Retorna `null` quando a resposta não forma um catálogo utilizável. */
export function normalizeModularCatalog(value: unknown): ModularCatalog | null {
  const raw = asObject(value);
  const core = asObject(raw.core);
  const users = asObject(raw.users);
  const corePrice = cents(core.priceCents);
  const includedUsers = Number(core.includedUsers);
  const status = raw.status;

  if (!corePrice || !Number.isSafeInteger(includedUsers) || includedUsers < 1) return null;
  // Só proposta ou publicação vigente chegam ao site; qualquer outro estado não é exibido.
  if (status !== "proposal" && status !== "published") return null;

  const modules = (Array.isArray(raw.modules) ? raw.modules : []).flatMap(item => {
    const module = asObject(item);
    const id = text(module.id);
    const price = module.priceCents === null ? null : cents(module.priceCents);
    const availability = module.availability as CatalogAvailability;
    if (!id || (price === null && module.priceCents !== null) || !text(module.name) || !AVAILABILITY.has(availability)) return [];
    return [
      {
        id,
        name: text(module.name),
        description: text(module.description),
        priceCents: price,
        availability,
        availabilityNote: text(module.availabilityNote) || null,
        requires: Array.isArray(module.requires) ? module.requires.map(text).filter(Boolean) : [],
        excludedCosts: text(module.excludedCosts) || null,
      },
    ];
  });

  if (!modules.length) return null;

  const extraUser = (Array.isArray(raw.addons) ? raw.addons : [])
    .map(asObject)
    .find(addon => addon.id === "usuario_adicional" && addon.availability !== "unavailable");
  const min = Number(users.min);
  const max = Number(users.max);

  return {
    version: text(raw.version),
    status,
    core: {
      name: text(core.name) || "Nexo Core",
      priceCents: corePrice,
      includedUsers,
      includes: Array.isArray(core.includes) ? core.includes.map(text).filter(Boolean) : [],
    },
    modules,
    users: {
      min: Number.isSafeInteger(min) && min >= 1 ? min : includedUsers,
      max: Number.isSafeInteger(max) && max >= includedUsers ? max : includedUsers,
    },
    extraUserCents: cents(extraUser?.priceCents),
  };
}

export const isSelectableModule = (module: CatalogModule) =>
  module.availability !== "unavailable" && module.priceCents !== null;

/** Adiciona um módulo e, automaticamente, as dependências obrigatórias dele. */
export function selectWithDependencies(catalog: ModularCatalog, selected: string[], moduleId: string): string[] {
  const byId = new Map(catalog.modules.map(module => [module.id, module]));
  const next = new Set(selected);
  const visit = (id: string) => {
    const module = byId.get(id);
    if (!module || !isSelectableModule(module) || next.has(id)) return;
    next.add(id);
    module.requires.forEach(visit);
  };
  visit(moduleId);
  return catalog.modules.filter(module => next.has(module.id)).map(module => module.id);
}

/** Módulos selecionados que exigem `moduleId` (para explicar por que ele está travado). */
export function requiredBy(catalog: ModularCatalog, selected: string[], moduleId: string): CatalogModule[] {
  return catalog.modules.filter(module => selected.includes(module.id) && module.requires.includes(moduleId));
}

export function estimateMonthlyCents(catalog: ModularCatalog, selected: string[], users: number): number {
  const modules = catalog.modules
    .filter(module => selected.includes(module.id))
    .reduce((sum, module) => sum + (module.priceCents ?? 0), 0);
  const extraUsers = Math.max(0, users - catalog.core.includedUsers);
  return catalog.core.priceCents + modules + extraUsers * (catalog.extraUserCents ?? 0);
}
