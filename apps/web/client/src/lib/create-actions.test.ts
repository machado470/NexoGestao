import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CREATE_ACTIONS, availableCreateActions, groupCreateActions } from "./create-actions";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const keys = (role: Parameters<typeof availableCreateActions>[0]) => availableCreateActions(role, null).map(action => action.key);

describe("Criar universal", () => {
  it("oferece só o que o papel pode criar", () => {
    expect(keys("ADMIN")).toHaveLength(CREATE_ACTIONS.length);
    expect(keys("MANAGER")).toEqual(["customer", "appointment", "order", "quote", "sale", "charge", "service"]);
    expect(keys("STAFF")).toEqual(["customer", "appointment", "order", "sale"]);
    for (const role of ["VIEWER", "CONTRACTOR", null] as const) expect(keys(role)).toEqual([]);
  });
  it("cada destino abre o formulário oficial, com a mesma permissão do botão", () => {
    const pages: Record<string, string> = {
      "/customers": "CustomersPage", "/appointments": "AppointmentsPage", "/service-orders": "ServiceOrdersPage",
      "/quotes": "QuotesPage", "/finances": "FinancesPage", "/purchases": "PurchasesPage", "/inventory": "CommercePages",
      "/financial-health": "CommercePages", "/service-catalog": "ServiceCatalogPage", "/people": "PeoplePage",
    };
    for (const action of CREATE_ACTIONS) {
      const [path, query] = action.route.split("?");
      expect(read("../App.tsx")).toContain(`<Route path="${path}"`);
      if (!query) { expect(path).toBe("/pos"); continue; }
      expect(query).toBe("action=create");
      expect(read(`../pages/${pages[path]}.tsx`)).toContain(`useCreateFromRoute("${action.permission}"`);
    }
  });
  it("agrupa sem perder nem repetir ações", () => {
    const groups = groupCreateActions(availableCreateActions("ADMIN", null));
    expect(groups.flatMap(group => group.actions)).toHaveLength(CREATE_ACTIONS.length);
    expect(groups.map(group => group.group)).toEqual(["Atendimento", "Vendas e dinheiro", "Estoque e cadastros"]);
    expect(groupCreateActions(availableCreateActions("STAFF", null)).map(group => group.group)).toEqual(["Atendimento", "Vendas e dinheiro"]);
  });
  it("não cria nada por conta própria e não altera o cabeçalho do Dashboard V5", () => {
    expect(read("../components/CreateMenu.tsx")).not.toMatch(/trpc|useMutation|fetch\(/);
    expect(read("../components/MainLayout.tsx")).toContain('canCreate && !isRouteActive(location, "/executive-dashboard")');
  });
});
