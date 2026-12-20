/**
 * Decisão 7.3 (proposta, inativa): indicadores da tela inicial diante dos módulos contratados.
 * Composições do catálogo v3 (rascunho), sem gravar nem publicar nada.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getCommercialCatalogV3Draft } from "../../../../api/src/common/commercial/commercial-catalog";
import type { TenantEntitlements } from "./commercial-navigation";
import {
  HOME_KPI_CARDS,
  HOME_KPI_CONTRACT_PATH,
  HOME_KPIS_APPLY_COMMERCIAL_STATE,
  resolveHomeKpi,
  resolveHomeKpis,
  type HomeKpiId,
} from "./home-kpi-commercial";

const v3 = getCommercialCatalogV3Draft();

function entitlementsFor(plan: string, active = true): TenantEntitlements {
  const granted = new Set(v3.planComposition.find(c => c.plan === plan)?.modules ?? []);
  return {
    enforcement: { active },
    policy: { key: "PROPOSED" },
    catalogVersion: v3.version,
    plan: { code: plan, name: plan },
    modules: v3.modules.map(module => ({
      id: module.id,
      name: module.name,
      availability: module.availability,
      routes: module.includes.filter(item => item.startsWith("/")),
      granted: granted.has(module.id),
      roleAllowed: true,
      allowed: granted.has(module.id),
    })),
  };
}

const byId = (plan: string) =>
  Object.fromEntries(resolveHomeKpis(entitlementsFor(plan), true).map(card => [card.id, card.commercial])) as Record<
    HomeKpiId,
    ReturnType<typeof resolveHomeKpi>
  >;

describe("decisão 7.3: indicadores da tela inicial (inativa)", () => {
  it("fica desligada: com o interruptor no padrão, nenhum cartão muda", () => {
    expect(HOME_KPIS_APPLY_COMMERCIAL_STATE).toBe(false);
    for (const card of resolveHomeKpis(entitlementsFor("FREE"))) {
      expect(card.commercial).toEqual({ showValue: true, notice: null, action: { kind: "navigate", path: card.path }, reason: "inactive" });
    }
  });

  it("sem aplicação na API ou sem direitos lidos, nada é ocultado", () => {
    for (const card of resolveHomeKpis(entitlementsFor("FREE", false), true)) {
      expect(card.commercial).toMatchObject({ showValue: true, action: { kind: "navigate" }, reason: "inactive" });
    }
    for (const entitlements of [null, undefined]) {
      for (const card of resolveHomeKpis(entitlements, true)) {
        expect(card.commercial).toMatchObject({ showValue: true, action: { kind: "navigate" }, reason: "unknown" });
      }
    }
  });

  it("FREE: preserva Core e Gestão de serviços, oculta o número do WhatsApp e oferece contratação", () => {
    const free = byId("FREE");
    expect(free.clientes).toMatchObject({ showValue: true, reason: "preserved", action: { kind: "navigate", path: "/customers" } });
    expect(free.os_em_aberto).toMatchObject({ showValue: true, reason: "preserved" });
    expect(free.agendamentos_hoje).toMatchObject({ showValue: true, reason: "preserved" });
    expect(free.falhas_comunicacao).toEqual({
      showValue: false,
      notice: "Disponível no módulo WhatsApp",
      action: { kind: "contract", path: HOME_KPI_CONTRACT_PATH, moduleId: "whatsapp", moduleName: "WhatsApp" },
      reason: "value_not_contracted",
    });
    // Recebimentos e carteira vencida vêm da OS (FI-1): o número fica e, com a prioridade para a OS
    // aprovada na 7.3, o atalho vai para a lista de OS (onde o FREE recebe e cancela cobranças).
    for (const id of ["recebido_semana", "caixa_em_risco"] as const) {
      expect(free[id]).toEqual({ showValue: true, notice: null, reason: "service_order_route", action: { kind: "navigate", path: "/service-orders" } });
    }
  });

  it("STARTER: Finanças contratado, só o WhatsApp oculto; PRO e BUSINESS: tudo como hoje", () => {
    const starter = byId("STARTER");
    expect(starter.recebido_semana).toMatchObject({ showValue: true, reason: "preserved", action: { kind: "navigate", path: "/finances?view=paid" } });
    expect(starter.falhas_comunicacao).toMatchObject({ showValue: false, reason: "value_not_contracted" });
    for (const plan of ["PRO", "BUSINESS"]) {
      for (const resolution of Object.values(byId(plan))) expect(resolution).toMatchObject({ showValue: true, reason: "preserved", action: { kind: "navigate" } });
    }
  });

  it("sem a OS no plano, o atalho de módulo não contratado vira contratação em /billing", () => {
    const entitlements = entitlementsFor("FREE");
    const withoutServiceOrders = {
      ...entitlements,
      modules: entitlements.modules.map(module => (module.id === "gestao_servicos" ? { ...module, granted: false, allowed: false } : module)),
    };
    const card = HOME_KPI_CARDS.find(item => item.id === "recebido_semana")!;
    // O número também é de Gestão de serviços: fica oculto, com a contratação desse módulo.
    expect(resolveHomeKpi(card, withoutServiceOrders, true)).toMatchObject({ showValue: false, action: { kind: "contract", moduleId: "gestao_servicos" } });
    // Número do Core com atalho para Finanças e OS fora do plano: contratação de Finanças.
    const coreCard = { ...card, dataArea: "core" };
    expect(resolveHomeKpi(coreCard, withoutServiceOrders, true)).toMatchObject({
      showValue: true,
      reason: "destination_not_contracted",
      action: { kind: "contract", path: HOME_KPI_CONTRACT_PATH, moduleId: "financeiro" },
    });
  });

  it("todo atalho alternativo é uma tela de Gestão de serviços na v3", () => {
    const modules = entitlementsFor("FREE").modules;
    for (const card of HOME_KPI_CARDS.filter(item => item.serviceOrderPath)) {
      expect(modules.find(module => module.routes.some(route => card.serviceOrderPath!.startsWith(route)))?.id).toBe("gestao_servicos");
    }
  });

  it("nenhum indicador do Core perde o número em nenhum plano", () => {
    for (const { plan } of v3.planComposition) {
      for (const card of resolveHomeKpis(entitlementsFor(plan), true)) {
        if (card.dataArea === "core" || card.dataArea === "gestao_servicos") expect(card.commercial.showValue).toBe(true);
      }
    }
  });

  it("módulo de dados ausente do catálogo não é tratado como falta de direito", () => {
    const entitlements = entitlementsFor("FREE");
    const card = { id: "clientes" as const, label: "X", path: "/customers", dataArea: "modulo_inexistente" };
    expect(resolveHomeKpi(card, entitlements, true)).toMatchObject({ showValue: true, reason: "preserved" });
  });

  it("contrato: os cartões de ExecutiveDashboard.tsx são os do modelo (rótulo e atalho)", () => {
    const source = readFileSync(path.resolve(__dirname, "..", "pages", "ExecutiveDashboard.tsx"), "utf8");
    const block = source.slice(source.indexOf("const kpiCards = ["), source.indexOf("].filter(({ path }) => canVisitMobileRoute"));
    expect(block.length).toBeGreaterThan(0);
    const labels = [...block.matchAll(/^ {6}label: "([^"]+)",/gm)].map(m => m[1]);
    const paths = [...block.matchAll(/^ {6}path: "([^"]+)",/gm)].map(m => m[1]);
    expect(labels).toEqual(HOME_KPI_CARDS.map(card => card.label));
    expect(paths).toEqual(HOME_KPI_CARDS.map(card => card.path));
  });
});
