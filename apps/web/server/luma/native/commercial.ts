/**
 * Luma Native — direito comercial por capacidade e por indicador (L1-C; achado nº 11).
 *
 * As ferramentas do painel leem `/dashboard/*`, rota do Core, mas devolvem números de módulos
 * (ordens de serviço, cobranças). A guarda comercial da API não as bloqueia por módulo; então a
 * Luma confere, antes de responder, o direito da organização a cada módulo de cada fato.
 *
 * Mesmo contrato que a navegação modular usa (`billing.entitlements` → `/commercial/entitlements`):
 * - `enforcement.mode = enforce` e módulo com `allowed = false` → o fato não sai (aviso "não incluído no plano");
 * - `shadow` ou `inactive` → nada é bloqueado; a recusa que haveria é só registrada (`wouldBlock`);
 * - direitos ilegíveis (erro) → falha fechada para módulos fora do Core; o Core sempre passa.
 * Nada aqui muda o estágio de enforcement: ele é lido da API, que o decide.
 */
import type { LumaCommercialModule } from "./types";

export type LumaEntitlements = {
  enforcement: { active: boolean; mode: "inactive" | "shadow" | "enforce" };
  modules: ReadonlyArray<{ id: string; allowed: boolean }>;
} | null;

export type LumaCommercialDecision = "allow" | "deny" | "unknown";

export type LumaCommercialView = {
  mode: "inactive" | "shadow" | "enforce" | "unknown" | "not_needed";
  decide(module: LumaCommercialModule): LumaCommercialDecision;
  /** Módulos que seriam recusados se o estágio fosse `enforce` (registro da sombra). */
  wouldBlock: LumaCommercialModule[];
};

export function commercialView(entitlements: LumaEntitlements | "error" | "not_needed"): LumaCommercialView {
  const wouldBlock: LumaCommercialModule[] = [];
  if (entitlements === "not_needed") {
    return { mode: "not_needed", wouldBlock, decide: (m) => (m === "core" ? "allow" : "unknown") };
  }
  if (entitlements === "error") {
    return { mode: "unknown", wouldBlock, decide: (m) => (m === "core" ? "allow" : "unknown") };
  }
  // Papel sem leitura dos direitos (a API devolve null): segue só o RBAC, como a navegação modular.
  if (entitlements === null) {
    return { mode: "inactive", wouldBlock, decide: () => "allow" };
  }
  const enforce = entitlements.enforcement.mode === "enforce" && entitlements.enforcement.active;
  return {
    mode: entitlements.enforcement.mode,
    wouldBlock,
    decide(module) {
      if (module === "core") return "allow";
      const entry = entitlements.modules.find((m) => m.id === module);
      const allowed = entry ? entry.allowed : false;
      if (allowed) return "allow";
      if (!wouldBlock.includes(module)) wouldBlock.push(module);
      return enforce ? "deny" : "allow";
    },
  };
}
