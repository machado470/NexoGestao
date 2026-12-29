import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const catalog = readFileSync(new URL("./ServiceCatalogPage.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

describe("Service catalog Premium V1", () => {
  it("reuses the premium kit only when the corresponding skin is enabled", () => {
    expect(catalog).toContain('data-catalog={premiumSkin ? "premium" : undefined}');
    expect(css).toContain('[data-catalog="premium"]');
    expect(catalog).toContain("<MetricCard");
    expect(catalog).toContain("<DetailModal");
    expect(catalog).toContain("onCloseAutoFocus={event => restoreFocus");
    expect(catalog).toContain("origin.focus({ preventScroll: true })");
  });

  it("keeps metric scopes factual and reports read failures", () => {
    expect(catalog).toContain('context: "Total filtrado"');
    expect(catalog).toContain('value: activeTotal.data?.total, context: "Catálogo inteiro"');
    expect(catalog).toContain('value: archivedTotal.data?.total, context: "Catálogo inteiro"');
    expect(catalog).toContain('list.isError ? "Indisponível"');
  });

  it("keeps the selected item explicit, opens its official details and preserves permissions", () => {
    expect(catalog).toContain("catalogItems.find(item => item.id === detailId)");
    expect(catalog).toContain("<CatalogPhoto id={detailItem.id}");
    expect(catalog).toContain("<History key={detailItem.id}");
    expect(catalog).toContain('can(role, "catalog:manage")');
    expect(catalog).toContain("useFormDiscardGuard");
  });
});
