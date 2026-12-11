import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const commerce = readFileSync(new URL("./CommercePages.tsx", import.meta.url), "utf8");
const inventory = commerce.slice(commerce.indexOf("export function InventoryPage()"), commerce.indexOf("\nexport function ", commerce.indexOf("export function InventoryPage()") + 20));
const purchases = readFileSync(new URL("./PurchasesPage.tsx", import.meta.url), "utf8");

describe("Premium inventory presentation", () => {
  it("keeps filtered totals distinct from counts on the loaded page", () => {
    expect(inventory).toContain("products.data?.total");
    expect(inventory).toContain("Total do resultado filtrado");
    expect(inventory).toContain("Nesta página");
    expect(inventory).toContain('products.isSuccess && !products.isFetching && !products.isError');
    expect(inventory).toContain('typeof metric.value === "number" ? metric.value : "—"');
  });
  it("gives the catalog full width in Premium while keeping the legacy grid", () => {
    expect(inventory).toContain('premiumSkin ? "grid-cols-1" : "xl:grid-cols-[minmax(0,1fr)_minmax(17rem,23rem)]"');
    expect(inventory).toContain('aria-label="Produtos em estoque"');
    expect(inventory).toContain("Últimas movimentações");
    expect(inventory).toContain('setSearch(""); setCategoryFilter("all"); setPage(1);');
  });
  it("preserves catalog, movements and advanced product tools", () => {
    for (const marker of ["commerce.products.useQuery", "commerce.movements.useQuery", "commerce.move.useMutation", "commerce.createKit.useMutation", "commerce.withdrawKit.useMutation", "StockAdjustActions", "GenerateVariantsButton", "KitCompositionButton", "CostHistoryButton", "AdvancedProductFields", "readHiddenCatalogColumns", "stockQuantity(p.onHand - p.reservedQuantity, p.rawMaterialUnit)"]) expect(inventory).toContain(marker);
  });
  it("shows receipt progress from recorded quantities and keeps the shared purchase flow", () => {
    expect(purchases).toContain("value={order.unitsReceived} max={order.unitsOrdered}");
    expect(purchases).toContain("commerce.receivePurchase.useMutation");
    expect(purchases).toContain("receive.mutateAsync({ id, entryKey, ...payload })");
    expect(purchases).toContain("<RestockSection />");
  });
});
