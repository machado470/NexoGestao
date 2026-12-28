import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MOBILE_TAB_LABELS, mobileTabIds, moveMenuItem, orderedMenuItems, visibleFavorites } from "./mobile-tabs";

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
  it("a central da Luma usa a apresentação dedicada no Premium e mantém o card no legado", () => {
    const page = read("../pages/LumaPage.tsx");
    expect(page).toContain("<LumaAssistant role={role} workspace={{ name: user?.name }} />");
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
  });
  it("leva a ordem salva das páginas que viraram abas para a área que as reúne", () => {
    const areas = [{ id: "customers" }, { id: "appointments" }, { id: "commerce" }, { id: "account" }];
    const saved = ["fiscal", "calendar", "inventory", "settings", "people"];
    expect(visibleFavorites(saved, areas).map(item => item.id)).toEqual(["commerce", "appointments", "account"]);
    expect(moveMenuItem(saved, areas, "account", -1)).toEqual(["commerce", "account", "appointments", "customers", "people"]);
  });
  it("fica guardado por empresa e usuário, não no estado do layout (remontado a cada rota)", () => {
    expect(read("../components/MobileAppNavigation.tsx")).toContain('useOperationalMemoryState<string[]>("nexo.menu.favorites.v1", [])');
  });
});

describe("menu premium em grade única", () => {
  const items = [{ id: "customers" }, { id: "finances" }, { id: "people" }];
  it("usa os antigos favoritos primeiro sem duplicar nem esconder módulos", () => {
    expect(orderedMenuItems(["finances", "inaccessible", "finances"], items)).toEqual([items[1], items[0], items[2]]);
    expect(orderedMenuItems(null, [...items, items[0]])).toEqual(items);
  });
  it("reordena áreas visíveis e preserva a preferência de áreas não disponíveis", () => {
    expect(moveMenuItem(["finances", "hidden"], items, "people", -1)).toEqual(["finances", "people", "customers", "hidden"]);
    expect(moveMenuItem(["hidden"], items, "customers", -1)).toEqual(["customers", "finances", "people", "hidden"]);
    expect(moveMenuItem(["hidden"], items, "absent", 1)).toEqual(["customers", "finances", "people", "hidden"]);
  });
  it("remove as seções expansíveis e o Criar duplicado no menu Premium", () => {
    const nav = read("../components/MobileAppNavigation.tsx");
    expect(nav).toContain('data-menu-grid="premium"');
    expect(nav).toContain("grid-cols-3");
    expect(nav).toContain("filteredItems.map(renderTile)");
    expect(nav).not.toContain("collapsedGroups");
    expect(nav).not.toContain("onCreate");
    expect(nav).not.toContain("Gerenciar meu plano");
  });
});
