import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./ConnectionsMap.tsx", import.meta.url), "utf8");

describe("ConnectionsMap presentation boundary", () => {
  it("uses existing admin access and commercial context without new queries or mutations", () => {
    expect(source).toContain('!isAuthenticated || role !== "ADMIN"');
    expect(source).toContain("useCommercialEntitlements()");
    expect(source).toContain("describeNavigationRoute(route, entitlements)");
    expect(source).toContain("canVisitMobileRoute(role, node.route)");
    expect(source).not.toContain(".useQuery(");
    expect(source).not.toContain(".useMutation(");
  });
  it("does not present commercial grants or documented providers as live connections", () => {
    expect(source).toContain("Direito não confirmado");
    expect(source).toContain("A situação de cada provedor é acompanhada na própria integração");
    expect(source).toContain("As linhas não representam sincronização, tráfego ou saúde em tempo real.");
    expect(source).toContain("Não conecta, desconecta, testa credenciais ou altera integrações.");
  });
  it("provides keyboard-accessible selection and established navigation", () => {
    expect(source).toContain("aria-pressed={selectedId === node.id}");
    expect(source).toContain('route: "/whatsapp"');
    expect(source).toContain('route: "/billing"');
    expect(source).toContain('route: null');
    expect(source).toContain("<Link href={selected.route}>");
  });
});
