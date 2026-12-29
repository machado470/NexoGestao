import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// F2 · Lote 6 — operação comercial integrada, só com leituras e ações que já existiam.
const read = (path: string) => readFileSync(`client/src/${path}`, "utf8");
const commerce = read("pages/CommercePages.tsx");
const portfolio = read("components/sales/SalesPortfolio.tsx");
const picking = read("pages/PickingPage.tsx");
const purchases = read("pages/PurchasesPage.tsx");
const restock = read("pages/RestockSection.tsx");
const radar = read("components/inventory/StockRadar.tsx");
const journey = read("lib/sales-journey.ts");
const pos = read("pages/PosPage.tsx");
const css = read("index.css");

describe("F2 · Lote 6 — pedidos e separação", () => {
  it("shows the next action of each order from the order list and registered facts", () => {
    // Comercial · Lote 1: a pendência vem na própria lista; a fila cobria só os 50 pedidos mais antigos.
    expect(commerce).not.toContain("trpc.commerce.pickingQueue.useQuery");
    expect(portfolio).toContain("order.pendingUnits");
    expect(portfolio).toContain('data-order-next={order.status === "OPEN" && order.pendingUnits ? "ship" : undefined}');
    expect(commerce).toContain("void utils.commerce.pickingQueue.invalidate();");
    expect(journey).toContain("export function salesNextStep(");
    expect(commerce).toContain("salesNextStep(order)");
    expect(commerce).toContain("data-next-step={next.kind}");
  });

  it("opens the picking of one order, even outside the first page, or the queue filtered by a product", () => {
    expect(commerce).toContain("href={`/picking?order=${order.id}`}");
    expect(picking).toContain('const routeOrder = params.get("order");');
    expect(picking).toContain('params.get("q")');
    expect(picking).toContain("id={`picking-order-${id}`}");
    expect(picking).toContain("trpc.commerce.pickingOrder.useQuery({ id }");
    expect(picking).not.toContain("QUEUE_LIMIT");
    expect(commerce).toContain("href={`/picking?q=${encodeURIComponent(detailProduct.sku)}`}");
  });
});

describe("F2 · Lote 6 — reposição e compras", () => {
  it("takes a restock suggestion straight to a purchase draft that the person confirms", () => {
    expect(radar).toContain("navigate(`/purchases?buy=${item.productId}`)");
    expect(purchases).toContain('new URLSearchParams(useSearch()).get("buy")');
    expect(purchases).toContain("trpc.commerce.restock.useQuery({ windowDays: 30, reviewDays: 7 }");
    expect(purchases).toContain("entry.suggestedQuantity > 0");
  });

  it("groups suggestions of the same supplier and only prefills a supplier with a unique name match", () => {
    expect(restock).toContain("onBuyMany?: (items: Restock[\"items\"]) => void");
    expect(restock).toContain(".filter(([, items]) => items.length > 1)");
    expect(purchases).toContain("return matches.length === 1 ? matches[0].id : \"\";");
    expect(purchases).toContain('<RestockSection active={!premiumSkin || view === "restock"} onBuy={buySuggestion} onBuyMany={buySuggestions} />');
    // Nada é criado automaticamente: o formulário de compra continua sendo a confirmação.
    expect(purchases).toContain("(payload, entryKey) => create.mutateAsync({ ...payload, entryKey })");
  });
});

describe("F2 · Lote 6 — cabeçalho do Estoque e PDV em 1024 px", () => {
  it("keeps the commerce modules in one scrollable row and compacts the inventory header on phones", () => {
    expect(commerce).toContain('data-commerce-nav={hero ? "strip" : undefined}');
    expect(commerce).toContain('hero ? "overflow-x-auto p-0.5 [scrollbar-width:none] sm:flex-wrap" : "flex-wrap"');
    expect(commerce).toContain('<span data-mobile-hidden className="hidden sm:inline">');
    expect(commerce).toContain("grid w-full grid-cols-2 items-start gap-2 sm:flex sm:w-auto sm:flex-wrap [&>details[open]]:col-span-2");
  });

  it("lets the sale be finished from the summary whenever the main button is out of view, with the same guards", () => {
    expect(pos).toContain("const canFinish = !sell.isPending && cart.length > 0 && !settled.error;");
    expect(pos).toContain("{canFinish ? (");
    expect(pos).toContain('data-pos-summary className="pos-mobile-summary"');
    expect(css).toContain(".pos-mobile-summary { left: auto; right: 1.5rem; width: min(24rem, 34vw); }");
  });
});
