import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { integrationLabel } from "./ConnectionsMap";

const source = readFileSync(new URL("./ConnectionsMap.tsx", import.meta.url), "utf8");

describe("ConnectionsMap presentation boundary", () => {
  it("uses existing admin access, commercial context and one existing read for real states, without mutations", () => {
    expect(source).toContain('!isAuthenticated || role !== "ADMIN"');
    expect(source).toContain("useCommercialEntitlements()");
    expect(source).toContain("describeNavigationRoute(route, entitlements)");
    expect(source).toContain("canVisitMobileRoute(role, node.route)");
    // F2 · Lote 12: a situação real das integrações vem do resumo administrativo (já existente), só para o administrador.
    expect(source.match(/\.useQuery\(/g)?.length).toBe(1);
    expect(source).toContain("trpc.settings.administrativeSummary.useQuery(undefined, { enabled: isAuthenticated && role === \"ADMIN\"");
    expect(source).not.toContain(".useMutation(");
  });
  it("does not present commercial grants or documented providers as live connections", () => {
    expect(source).toContain("Direito não confirmado");
    expect(source).toContain("A situação de cada provedor é acompanhada na própria integração");
    expect(source).toContain("As linhas do mapa não representam sincronização, tráfego ou saúde em tempo real.");
    expect(source).toContain("Não conecta, desconecta, testa credenciais ou altera integrações");
    expect(source).toContain('ATTENTION: "Pede atenção"');
    expect(source).toContain("data-integration-action");
  });
  it("only claims an integration works when the API sent proof for this company", () => {
    expect(integrationLabel({ state: "CONNECTED", verified: true })).toBe("Funcionando");
    expect(integrationLabel({ state: "CONNECTED", verified: false })).toBe("Configurado, não verificado");
    // API anterior, sem o campo.
    expect(integrationLabel({ state: "CONNECTED" })).toBe("Configurado, não verificado");
    expect(integrationLabel({ state: "ATTENTION", verified: false })).toBe("Pede atenção");
    expect(source).not.toContain('"Conectado"');
  });
  it("provides keyboard-accessible selection and established navigation", () => {
    expect(source).toContain("aria-pressed={selectedId === node.id}");
    expect(source).toContain('route: "/whatsapp"');
    expect(source).toContain('route: "/billing"');
    expect(source).toContain('route: null');
    expect(source).toContain("<Link href={selected.route}>");
  });
});
