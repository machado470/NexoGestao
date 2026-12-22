import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// F2 · Lote 5 — Comercial: PDV mais rápido, estoque com ações diretas e catálogo integrado, sem novas consultas.
const read = (path: string) => readFileSync(`client/src/${path}`, "utf8");
const pos = read("pages/PosPage.tsx");
const cart = read("pages/posCart.ts");
const inventory = read("pages/CommercePages.tsx");
const radar = read("components/inventory/StockRadar.tsx");
const sw = read("components/inventory/CatalogSwitch.tsx");
const services = read("pages/ServiceCatalogPage.tsx");
const css = read("index.css");

describe("F2 · Lote 5 — PDV", () => {
  it("shows the counter's products on open and filters while typing, with the existing read", () => {
    expect(pos).toContain("trpc.pos.products.useQuery({ q: search }, { enabled: premiumSkin || search.trim().length > 0, retry: false })");
    expect(pos).toContain("setTimeout(() => setSearch(q.trim()), 250)");
    // Leitor de código de barras / SKU exato continua adicionando direto; um único resultado com saldo também.
    expect(pos).toContain("p.barcode === text || p.sku.toUpperCase() === text.toUpperCase()");
    expect(pos).toContain("found.length === 1 && found[0].available > inCart(found[0].id)");
  });

  it("never lets the cart pass the available balance and allows removing a line in one tap", () => {
    expect(pos).toContain("disabled={l.quantity >= l.available}");
    expect(pos).toContain("aria-label={`Remover ${l.name} da venda`}");
    expect(pos).toContain("disabled={left < 1}");
    expect(pos).toContain("const left = p.available - taken;");
  });

  it("keeps discounts for supervisors only, with percent shortcuts computed from the subtotal", () => {
    expect(pos).toContain("const discountCents = supervisor ? moneyInput(discount) ?? 0 : 0;");
    expect(pos).toContain("{supervisor && cart.length ? (");
    expect(pos).toContain("discountForPercent(totals.subtotalCents, pct)");
    expect(cart).toContain("export function discountForPercent(subtotalCents: number, percent: number)");
  });

  it("keeps the total and the way to payment reachable on phones and tablets", () => {
    expect(pos).toContain('data-pos-summary className="pos-mobile-summary lg:hidden"');
    expect(pos).toContain('id="pos-current-sale"');
    // Fixo na tela e escondido quando "Finalizar" já aparece.
    expect(pos).toContain("{cart.length && !finishVisible ? (");
    expect(pos).toContain("new IntersectionObserver(([entry]) => setFinishVisible(entry.isIntersecting))");
    expect(css).toContain(".pos-mobile-summary");
    expect(css).toMatch(/\.pos-mobile-summary \{ left: 1rem; bottom: calc\(80px/);
    expect(css).toContain("position: fixed;\n    left: calc(88px + 1rem);");
  });

  it("links an empty or out-of-stock catalog to the inventory only for who can manage it", () => {
    expect(pos).toContain('const canStock = Boolean(role && can(role, "inventory:manage"));');
    expect(pos).toContain('{canStock ? <Button asChild className="nexo-brand-action min-h-11"><Link href="/inventory?action=create" data-empty-cta="pos-catalog">');
    expect(pos).toContain("p.available < 1 && canStock ? <Link href={`/inventory?q=${encodeURIComponent(p.sku)}`}");
    // O Estoque abre o PDV já filtrado.
    expect(pos).toContain('new URLSearchParams(useSearch()).get("q")');
  });

  it("preserves the sale guarantees: idempotent key, currency check, blind cash closure", () => {
    for (const marker of ["entryKey,", "expectedCurrency: currency", "payments: settled.payload", "useFormDiscardGuard", "countedCashCents: cents"]) expect(pos).toContain(marker);
  });
});

describe("F2 · Lote 5 — Estoque e catálogo", () => {
  it("keeps the indicators but puts the products first on phones and tablets", () => {
    expect(inventory).toContain('data-inventory-metrics="compact"');
    expect(inventory).toContain('className="hidden min-w-0 grid-cols-4 gap-3 lg:grid"');
  });

  it("separates the first product from an empty filter", () => {
    expect(inventory).toContain('data-inventory-empty="first-use"');
    expect(inventory).toContain('data-empty-cta="inventory"');
    expect(inventory).toContain('data-empty-cta="inventory-filter"');
  });

  it("offers direct entry and selling from the product card, respecting permissions", () => {
    expect(inventory).toContain("data-quick-entry");
    expect(inventory).toContain('const canSell = Boolean(role && can(role, "pos:operate"));');
    expect(inventory).toContain("href={`/pos?q=${encodeURIComponent(p.sku)}`}");
    expect(inventory).toContain("Vender no PDV");
  });

  it("goes from the restock radar straight to the entry or the product window", () => {
    expect(radar).toContain("onEntry?: (item: RadarItem) => void;");
    expect(radar).toContain("Registrar entrada");
    expect(inventory).toContain('setPendingAction({ id: item.productId, sku: item.sku, action: "entry" })');
    expect(inventory).toContain("if (!target && query !== pendingAction.sku) return;");
  });

  it("links services and products as two parts of one catalog, without duplicating actions", () => {
    expect(sw).toContain('!can(role, "catalog:read") || !can(role, "inventory:manage")');
    expect(services).toContain('<CatalogSwitch current="services" />');
    expect(inventory).toContain('<CatalogSwitch current="products" />');
  });
});
