import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MOBILE_TAB_LABELS, mobileTabIds, toggleFavoriteId, visibleFavorites } from "./mobile-tabs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("barra inferior V9 (§16.3)", () => {
  it("mantém a ordem aprovada: Início, Luma, Atividade, Financeiro e, por último, Menu", () => {
    expect(mobileTabIds({ premium: true, financeAllowed: true }).map(id => MOBILE_TAB_LABELS[id])).toEqual(["Início", "Luma", "Atividade", "Financeiro"]);
    const nav = read("../components/MobileAppNavigation.tsx");
    expect(nav.indexOf("{tabs.map(")).toBeLessThan(nav.indexOf('{premiumSkin ? "Menu" : "Mais"}'));
  });
  it("quem não lê o Financeiro recebe O.S. no lugar, nunca um atalho recusado", () => {
    expect(mobileTabIds({ premium: true, financeAllowed: false })).toEqual(["dashboard", "luma", "activity", "service-orders"]);
  });
  it("o tema legado conserva a barra anterior", () => {
    expect(mobileTabIds({ premium: false, financeAllowed: true })).toEqual(["dashboard", "appointments", "customers", "finances"]);
  });
  it("Luma e Atividade são rotas reais, dentro do layout e depois do login", () => {
    const app = read("../App.tsx");
    for (const [path, route] of [["/luma", "LumaRoute"], ["/activity", "ActivityRoute"]]) {
      expect(app).toContain(`<Route path="${path}" component={${route}} />`);
      expect(app).toContain(`const ${route} = lazyProtectedPage(`);
    }
  });
  it("a central da Luma monta o mesmo card do Dashboard, sem consulta ou texto próprio", () => {
    const page = read("../pages/LumaPage.tsx");
    expect(page).toContain("<LumaAssistant role={role} />");
    expect(page).not.toMatch(/trpc\.|fetch\(|localStorage/);
  });
});

describe("favoritos do menu", () => {
  const items = [{ id: "customers" }, { id: "finances" }];
  it("mostra só áreas visíveis, na ordem marcada e sem repetir", () => {
    expect(visibleFavorites(["finances", "people", "customers", "finances"], items)).toEqual([{ id: "finances" }, { id: "customers" }]);
  });
  it("ignora memória corrompida", () => {
    expect(visibleFavorites({ a: 1 }, items)).toEqual([]);
    expect(visibleFavorites([null, 3, "customers"], items)).toEqual([{ id: "customers" }]);
    expect(toggleFavoriteId("x", "customers")).toEqual(["customers"]);
  });
  it("marca e desmarca sem perder favoritos de áreas hoje sem acesso", () => {
    expect(toggleFavoriteId(["people"], "customers")).toEqual(["people", "customers"]);
    expect(toggleFavoriteId(["people", "customers"], "customers")).toEqual(["people"]);
  });
  it("fica guardado por empresa e usuário, não no estado do layout (remontado a cada rota)", () => {
    expect(read("../components/MobileAppNavigation.tsx")).toContain('useOperationalMemoryState<string[]>("nexo.menu.favorites.v1", [])');
  });
});
