import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Comercial · Lote 3 — o Estoque tem um modelo só, e filtros, grupos e páginas são calculados na API.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("./InventoryPage.tsx");
const commerce = read("./CommercePages.tsx");
const create = read("./ProductCreateEditor.tsx");
const catalog = read("../components/inventory/StockCatalog.tsx");
const plan = read("../components/inventory/StockRestockPlan.tsx");
const movements = read("../components/inventory/StockMovements.tsx");
const detail = read("../components/inventory/StockProductDetail.tsx");
const purchases = read("./PurchasesPage.tsx");
const css = read("../index.css");

describe("Estoque — um modelo só", () => {
  it("não guarda a interface antiga nem o radar que baixava o catálogo inteiro", () => {
    for (const source of [page, create, catalog, plan, movements, detail]) expect(source).not.toMatch(/premiumSkin|isPremiumSkinEnabled/);
    expect(commerce).not.toMatch(/InventoryPage|catalogColumns|radarTotals/);
    expect(existsSync(new URL("../components/inventory/StockRadar.tsx", import.meta.url))).toBe(false);
    for (const source of [page, plan, movements, detail]) expect(source).not.toContain("commerce.restock.useQuery");
  });

  it("preserva lista, galeria, colunas e as escolhas já salvas no aparelho", () => {
    expect(page).toContain('"nexo.inventory.layout.v1"');
    expect(page).toContain('"nexo.inventory.hidden-columns.v1"');
    expect(page).toContain("Restaurar padrão");
    for (const column of ["barcode", "category", "brand", "description", "stock", "cost", "price", "minimum", "bin", "packaging"]) {
      expect(page).toContain(`["${column}",`);
      expect(page).toContain(`showsColumn("${column}")`);
    }
    expect(page).toContain("<ProductShowcaseCard");
    expect(page).toContain("<StockProductRow");
  });

  it("preserva todas as operações e tipos de produto", () => {
    for (const marker of ["commerce.move.useMutation", "commerce.withdrawKit.useMutation", "StockAdjustActions", "GenerateVariantsButton", "EditProductButton", "KitCostButton", "KitCompositionButton", "CostHistoryButton", "ProductCategoriesManager", "ProductBrandsManager", "ProductCatalogTools", "<OrderPicker", "Adicionar variação", "Buscar variações"])
      expect(page).toContain(marker);
    for (const marker of ["commerce.createProduct.useMutation", "commerce.createKit.useMutation", '"PARENT"', '"VARIANT"', '"KIT"', '"RAW_MATERIAL"', "AdvancedProductFields", "TechnicalSheetSection"])
      expect(create).toContain(marker);
    expect(page).toContain('useCreateFromRoute("inventory:manage"');
    expect(detail).toContain("Vender no PDV");
    expect(detail).toContain("/picking?q=${encodeURIComponent(product.sku)}");
    expect(page).toContain('const canSell = Boolean(role && can(role, "pos:operate"));');
  });
});

describe("Estoque — dados do catálogo inteiro", () => {
  it("lê a situação, os grupos e o histórico prontos da API", () => {
    expect(page).toContain("commerce.stockSituations.useQuery(filter");
    expect(page).toContain("commerce.stockProducts.useQuery(");
    expect(plan).toContain("commerce.stockRestock.useQuery(");
    expect(movements).toContain("commerce.stockMovements.useQuery(");
    // A compra do fornecedor leva todas as sugestões dele, não as da página.
    expect(plan).toContain("/purchases?buySupplier=${group.key}&window=${windowDays}");
    expect(purchases).toContain("entry.supplierId === routeSupplier");
    expect(purchases).toContain("all.slice(0, 100)");
  });

  it("abre o detalhe pelo identificador e lê o saldo do formulário pelo produto escolhido", () => {
    expect(detail).toContain("commerce.stockProduct.useQuery({ id }");
    expect(page).toContain("commerce.stockProduct.useQuery({ id: moveForm.values.product }");
    expect(page).toContain("moveTarget.data?.product ?? seen.get(moveForm.values.product)");
    expect(page).not.toContain(".find(item => item.id === detail");
  });

  it("não consulta movimentos nem reposição antes de a aba ser aberta", () => {
    expect(page).toContain('<StockRestockPlan active={view === "radar"}');
    expect(page).toContain('active={view === "movements"}');
    for (const source of [plan, movements]) expect(source).toContain("enabled: active");
  });

  it("separa o primeiro cadastro de um filtro sem resultado", () => {
    expect(page).toContain('data-inventory-empty="first-use"');
    expect(page).toContain('data-empty-cta="inventory"');
    expect(page).toContain('data-empty-cta="inventory-filter"');
  });

  it("mantém o detalhe ao lado da lista visível durante a rolagem", () => {
    expect(page).toContain("data-product-beside");
    expect(css).toContain(".app-root .nexo-app-content:has([data-order-beside], [data-product-beside])");
  });
});

describe("Compras — recebimento", () => {
  it("mostra o andamento pelas quantidades registradas e mantém o fluxo compartilhado", () => {
    expect(purchases).toContain("value={order.unitsReceived} max={order.unitsOrdered}");
    expect(purchases).toContain("commerce.receivePurchase.useMutation");
    expect(purchases).toContain("receive.mutateAsync({ id, entryKey, ...payload })");
    expect(purchases).toContain('<RestockSection active={!premiumSkin || view === "restock"} onBuy={buySuggestion} onBuyMany={buySuggestions} />');
  });
});
