import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const catalog = readFileSync(new URL("./ServiceCatalogPage.tsx", import.meta.url), "utf8");
const commerce = readFileSync(new URL("./CommercePages.tsx", import.meta.url), "utf8");
const inventory = commerce.slice(commerce.indexOf("export function InventoryPage()"), commerce.indexOf("\nexport function ", commerce.indexOf("export function InventoryPage()") + 20));
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

describe("Catalog and inventory Premium V1", () => {
  it("reuses the premium kit only when the corresponding skin is enabled", () => {
    expect(catalog).toContain('data-catalog={premiumSkin ? "premium" : undefined}');
    expect(commerce).toContain("inventoryPremium = false");
    expect(inventory).toContain("inventoryPremium={premiumSkin}");
    expect(css).toContain('[data-catalog="premium"]');
    for (const source of [catalog, inventory]) {
      expect(source).toContain("<MetricCard");
      expect(source).toContain("<DetailModal");
      expect(source).toContain("onCloseAutoFocus={event => restoreFocus");
      expect(source).toContain('origin.focus({ preventScroll: true })');
    }
  });

  it("keeps metric scopes factual and reports read failures", () => {
    expect(catalog).toContain('context: "Total filtrado"');
    expect(catalog).toContain('value: activeTotal.data?.total, context: "Catálogo inteiro"');
    expect(catalog).toContain('value: archivedTotal.data?.total, context: "Catálogo inteiro"');
    expect(catalog).toContain('list.isError ? "Indisponível"');
    expect(inventory).toContain("Total do resultado filtrado");
    expect(inventory).toContain('note: "Catálogo inteiro"');
    expect(inventory).toContain('(own ? products.isError : radar.isError) return "Indisponível"');
  });

  it("keeps the selected item explicit and opens its official details", () => {
    expect(catalog).toContain("catalogItems.find(item => item.id === detailId)");
    expect(catalog).toContain("<CatalogPhoto id={detailItem.id}");
    expect(catalog).toContain("<History key={detailItem.id}");
    expect(inventory).toContain("catalogItems.find(item => item.id === detailId)");
    expect(inventory).toContain("Produto indisponível nesta consulta");
    expect(inventory).toContain('detailProduct.availableKits ?? "Indisponível"');
  });

  it("preserves both inventory views and the existing mutation flows", () => {
    expect(inventory).toContain('hidden={premiumSkin && inventoryView !== "products"}');
    expect(inventory).toContain('hidden={premiumSkin && inventoryView !== "movements"}');
    for (const marker of ["commerce.createProduct.useMutation", "commerce.move.useMutation", "commerce.createKit.useMutation", "commerce.withdrawKit.useMutation", "StockAdjustActions", "EditProductButton", "CostHistoryButton", "ProductCatalogTools"]) expect(inventory).toContain(marker);
    expect(catalog).toContain('can(role, "catalog:manage")');
    expect(catalog).toContain("useFormDiscardGuard");
  });
});
