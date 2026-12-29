import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pageToShow } from "./useExistingPage";

const settled = { isFetching: false, isPlaceholderData: false };

describe("página que deixou de existir", () => {
  it("acompanha a última página válida respondida pela API", () => {
    expect(pageToShow(3, { data: { page: 2 }, ...settled })).toBe(2);
    expect(pageToShow(2, { data: { page: 2 }, ...settled })).toBe(2);
  });
  it("não volta por causa de uma resposta provisória, em releitura ou ausente", () => {
    expect(pageToShow(3, { data: { page: 2 }, isFetching: false, isPlaceholderData: true })).toBe(3);
    expect(pageToShow(3, { data: { page: 2 }, isFetching: true, isPlaceholderData: false })).toBe(3);
    expect(pageToShow(3, settled)).toBe(3);
  });
  it("vale para Produtos, Reposição e Movimentos", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    expect(read("../pages/InventoryPage.tsx")).toContain("useExistingPage(page, setPage, products);");
    expect(read("../components/inventory/StockRestockPlan.tsx")).toContain("useExistingPage(page, setPage, plan);");
    expect(read("../components/inventory/StockMovements.tsx")).toContain("useExistingPage(page, setPage, movements);");
  });
});
