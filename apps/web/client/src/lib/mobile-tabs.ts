/**
 * Barra inferior V9 (Plano Mestre §16.3): Início → Luma → Atividade → Financeiro → Menu.
 * "Menu" não é destino: abre o diálogo com todas as áreas. Quem não lê o Financeiro continua com
 * Ordens de Serviço nessa posição, como antes — nunca um atalho que o RBAC recusaria.
 */
export const MOBILE_TAB_LABELS: Readonly<Record<string, string>> = {
  dashboard: "Início",
  luma: "Luma",
  activity: "Atividade",
  appointments: "Agenda",
  customers: "Clientes",
  finances: "Financeiro",
  "service-orders": "O.S.",
};

export function mobileTabIds({ premium, financeAllowed }: { premium: boolean; financeAllowed: boolean }): string[] {
  const last = financeAllowed ? "finances" : "service-orders";
  // O tema legado (VITE_PREMIUM_SKIN=false) conserva a barra anterior: Luma e Atividade são do Premium.
  return premium ? ["dashboard", "luma", "activity", last] : ["dashboard", "appointments", "customers", last];
}

/** Itens do menu que só existem no tema Premium. */
export const PREMIUM_ONLY_NAVIGATION = new Set(["luma", "activity"]);

/** Favoritos guardados podem citar áreas sem acesso hoje: só os visíveis contam, na ordem em que foram marcados. */
export function visibleFavorites<T extends { id: string }>(saved: unknown, items: readonly T[]): T[] {
  if (!Array.isArray(saved)) return [];
  const byId = new Map(items.map(item => [item.id, item]));
  return [...new Set(saved)].flatMap(id => (typeof id === "string" && byId.has(id) ? [byId.get(id)!] : []));
}

export function toggleFavoriteId(saved: unknown, id: string): string[] {
  const list = Array.isArray(saved) ? saved.filter((value): value is string => typeof value === "string") : [];
  return list.includes(id) ? list.filter(value => value !== id) : [...list, id];
}
