/**
 * Lote L (I-3) — URL direta, recusa nas telas e contratação, de ponta a ponta no web.
 *
 * Hoje (interruptor `COMMERCIAL_NAVIGATION_HIDES_ITEMS` desligado, estágio `off`) nada muda para os
 * clientes. Os casos com restrição ligam o interruptor só aqui (mock) e usam direitos com `mode: enforce`.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TenantEntitlements } from "./commercial-navigation";

const state = vi.hoisted(() => ({ location: "/finances", role: "ADMIN" as string | null }));
vi.mock("wouter", () => ({ useLocation: () => [state.location, vi.fn()] }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ role: state.role }) }));

import { CommercialEntitlementsProvider } from "./commercial-module-gate";
import { CommercialRouteGate } from "./commercial-route-gate";
import { commercialUpgradeHref } from "@/components/CommercialUpgradeNotice";
import { AppPageErrorState } from "@/components/internal-page-system";
import { isEntitlementsQueryKey, onCommercialDenial, reportCommercialDenial, shouldRetryQuery } from "./commercial-denial-events";

type Mode = "inactive" | "shadow" | "enforce";
const tenant = (mode: Mode, financeGranted: boolean, policy = "MODULAR_ENFORCED"): TenantEntitlements => ({
  enforcement: { active: mode === "enforce", mode },
  policy: { key: policy },
  catalogVersion: "test",
  plan: { code: "FREE", name: "Free" },
  modules: [
    { id: "financeiro", name: "Financeiro", availability: "available", routes: ["/finance", "/financial-ledger"], granted: financeGranted, roleAllowed: true, allowed: financeGranted },
    { id: "gestao_servicos", name: "Gestão de serviços", availability: "available", routes: ["/service-orders"], granted: true, roleAllowed: true, allowed: true },
  ],
});

const PAGE = <p data-testid="page">tela real</p>;
const render = (value: TenantEntitlements | null, hidesItems?: boolean, location = "/finances") => {
  state.location = location;
  return renderToStaticMarkup(
    <CommercialEntitlementsProvider value={value}>
      <CommercialRouteGate hidesItems={hidesItems}>{PAGE}</CommercialRouteGate>
    </CommercialEntitlementsProvider>,
  );
};
const BARE = renderToStaticMarkup(PAGE);

/** Erro do tRPC como o BFF repassa a recusa comercial (`upstreamCode` + `commercialDenial`). */
const denialError = (module = "financeiro") => ({ data: { code: "FORBIDDEN", upstreamCode: "COMMERCIAL_MODULE_NOT_INCLUDED", commercialDenial: { module, missing: [module], upgradePath: "/billing" } } });
const rbacError = { data: { code: "FORBIDDEN", upstreamCode: "FORBIDDEN" } };

afterEach(() => {
  state.role = "ADMIN";
});

describe("Lote L (I-3): URL direta (CommercialRouteGate)", () => {
  it("hoje (interruptor desligado): a tela é idêntica à de antes, em qualquer modo e política", () => {
    for (const mode of ["inactive", "shadow", "enforce"] as const) {
      for (const value of [tenant(mode, false), tenant(mode, true, "LEGACY_FULL_ACCESS"), null]) {
        expect(render(value)).toBe(BARE); // nenhum elemento a mais na árvore
      }
    }
  });

  it("OFF e SHADOW nunca mudam a tela, mesmo com o interruptor ligado", () => {
    expect(render(tenant("inactive", false), true)).toBe(BARE);
    expect(render(tenant("shadow", false), true)).toBe(BARE);
  });

  it("enforce + módulo não contratado: contratação no lugar da tela (que nem é montada)", () => {
    const html = render(tenant("enforce", false), true);
    expect(html).not.toContain("tela real");
    expect(html).toContain('data-testid="commercial-upgrade-notice"');
    expect(html).toContain('data-module="financeiro"');
    expect(html).toContain("Financeiro não está incluído no plano da sua empresa");
    expect(html).toContain("Ver planos e contratar");
  });

  it("enforce: módulo contratado, rota do Core e direitos indisponíveis abrem a tela (falha aberta)", () => {
    expect(render(tenant("enforce", true), true)).toBe(BARE);
    expect(render(tenant("enforce", false), true, "/customers")).toBe(BARE);
    expect(render(tenant("enforce", false), true, "/billing")).toBe(BARE);
    expect(render(null, true)).toBe(BARE);
  });

  it("apelido da URL herda o módulo da página real (`/launches` → Financeiro)", () => {
    expect(render(tenant("enforce", false), true, "/launches")).toContain('data-module="financeiro"');
  });

  it("papel sem acesso à assinatura recebe a orientação, sem o botão de contratar", () => {
    state.role = "STAFF";
    const html = render(tenant("enforce", false), true);
    expect(html).toContain("Fale com o administrador");
    expect(html).not.toContain("Ver planos e contratar");
  });

  it("rollback na camada web: interruptor desligado devolve todas as telas na hora", () => {
    expect(render(tenant("enforce", false), true)).not.toBe(BARE);
    expect(render(tenant("enforce", false), false)).toBe(BARE);
  });

  it("destino da contratação leva o módulo só com id válido", () => {
    expect(commercialUpgradeHref("financeiro")).toBe("/billing?modulo=financeiro");
    expect(commercialUpgradeHref("../x")).toBe("/billing");
    expect(commercialUpgradeHref(null)).toBe("/billing");
  });
});

describe("Lote L (I-3): recusa comercial nas telas (commercialDenialFromError)", () => {
  it("estado de erro: recusa comercial vira contratação; outros erros seguem como antes", () => {
    const render = (error: unknown) =>
      renderToStaticMarkup(
        <CommercialEntitlementsProvider value={tenant("enforce", false)}>
          <AppPageErrorState description="Falhou" onAction={() => undefined} error={error} />
        </CommercialEntitlementsProvider>,
      );
    const denied = render(denialError());
    expect(denied).toContain("Financeiro não está incluído no plano da sua empresa");
    expect(denied).not.toContain("Tentar novamente");
    for (const error of [rbacError, new Error("boom"), undefined]) {
      const html = render(error);
      expect(html).toContain("Tentar novamente");
      expect(html).not.toContain("commercial-upgrade-notice");
    }
  });

  it("cache de consultas: só a recusa comercial relê os direitos, avisa a tela e não é repetida", () => {
    const invalidateQueries = vi.fn();
    const seen: unknown[] = [];
    const stop = onCommercialDenial((denial) => seen.push(denial));
    expect(reportCommercialDenial(rbacError, { invalidateQueries } as never)).toBeNull();
    expect(reportCommercialDenial(new Error("boom"), { invalidateQueries } as never)).toBeNull();
    expect(invalidateQueries).not.toHaveBeenCalled();
    expect(reportCommercialDenial(denialError("whatsapp"), { invalidateQueries } as never)).toMatchObject({ module: "whatsapp" });
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    const { predicate } = invalidateQueries.mock.calls[0][0];
    expect(predicate({ queryKey: [["billing", "entitlements"], { type: "query" }] })).toBe(true);
    expect(predicate({ queryKey: [["billing", "status"], { type: "query" }] })).toBe(false);
    expect(seen).toHaveLength(1);
    stop();
    reportCommercialDenial(denialError(), { invalidateQueries } as never);
    expect(seen).toHaveLength(1);
    // Repetição: igual à de antes (uma vez) para qualquer erro, nenhuma para a recusa comercial.
    expect([shouldRetryQuery(0, new Error("x")), shouldRetryQuery(1, new Error("x"))]).toEqual([true, false]);
    expect(shouldRetryQuery(0, rbacError)).toBe(true);
    expect(shouldRetryQuery(0, denialError())).toBe(false);
    expect(isEntitlementsQueryKey([["billing", "entitlements"]])).toBe(true);
  });
});
