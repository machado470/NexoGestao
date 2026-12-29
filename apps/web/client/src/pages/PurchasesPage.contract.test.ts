import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deliveryText, receiptLines, receiptValue, registeredTerms } from "../components/purchases/purchase-rules";

// Comercial · Lote 4 — Compras tem um modelo só; listas, filtros e contagens são da API; detalhes abrem pelo identificador.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("./PurchasesPage.tsx");
const orders = read("../components/purchases/PurchaseOrders.tsx");
const detail = read("../components/purchases/PurchaseDetail.tsx");
const suppliers = read("../components/purchases/Suppliers.tsx");
const form = read("../components/purchases/PurchaseForm.tsx");
const plan = read("../components/inventory/StockRestockPlan.tsx");

describe("Compras — um modelo só", () => {
  it("não guarda a interface antiga nem uma segunda reposição", () => {
    for (const source of [page, orders, detail, suppliers, form]) {
      expect(source).not.toMatch(/premiumSkin|isPremiumSkinEnabled/);
      expect(source).not.toContain("commerce.restock.useQuery");
    }
    expect(existsSync(new URL("./RestockSection.tsx", import.meta.url))).toBe(false);
    expect(page).toContain('<StockRestockPlan active={view === "restock"}');
    // A entrada manual é do Estoque; em Compras a mercadoria entra pelo recebimento.
    expect(page).not.toContain("onEntry");
  });

  it("usa o mesmo detalhe e o mesmo filtro de situação do Estoque e dos Pedidos", () => {
    for (const source of [page, read("./InventoryPage.tsx"), read("./CommercePages.tsx")]) {
      expect(source).toContain("<BesideDetail");
      expect(source).not.toContain("<aside");
    }
    for (const source of [orders, read("../components/inventory/StockCatalog.tsx")]) expect(source).toContain("<SituationFilter");
  });

  it("não oferece encerrar saldo: ficou para uma entrega própria", () => {
    for (const source of [page, orders, detail]) expect(source).not.toMatch(/encerrar saldo/i);
  });
});

describe("Compras — consultas sob demanda", () => {
  it("lê cada parte só quando ela está aberta", () => {
    for (const source of [orders, suppliers, plan]) expect(source).toContain("enabled: active");
    expect(form.match(/enabled: form\.open/g)).toHaveLength(2);
    expect(suppliers).toContain("commerce.supplierProducts.useQuery({ id, page, q: term }");
    expect(page).toContain("enabled: suggesting");
    expect(page).not.toMatch(/commerce\.(purchaseOrders|supplierDirectory|products)\.useQuery/);
    // `commerce.suppliers`, com todos os produtos, só existe para abas anteriores à PR #1446.
    for (const source of [page, form, suppliers, read("../lib/stock-refresh.ts")]) expect(source).not.toMatch(/commerce\.suppliers\b|\bsuppliers[,\]] ?.*= utils/);
  });

  it("só oferece fornecedor ativo em compra nova", () => {
    expect(form).toContain('active: "active" }');
    expect(suppliers).toContain("{supplier.active ? <LinkProduct");
    expect(suppliers).toContain("{supplier.active ? <Button type=\"button\" className=\"min-h-11 flex-1 basis-32\" onClick={() => onBuy(supplier)}>Comprar</Button> : null}");
  });

  it("acompanha a última página válida e separa filtro sem resultado de primeiro uso", () => {
    expect(orders).toContain("useExistingPage(page, setPage, orders)");
    expect(suppliers.match(/useExistingPage\(/g)).toHaveLength(2);
    for (const marker of ['data-empty-cta="purchase"', 'data-empty-cta="purchase-filter"']) expect(orders).toContain(marker);
    expect(suppliers).toContain('data-empty-cta="supplier-filter"');
  });
});

describe("Compras — links diretos", () => {
  it("abre compra e fornecedor pelo identificador, a partir de qualquer área", () => {
    expect(page).toContain('params.get("order")');
    expect(page).toContain('params.get("supplier")');
    expect(detail).toContain("commerce.purchaseOrder.useQuery({ id }");
    expect(suppliers).toContain("commerce.supplier.useQuery({ id }");
    expect(read("../components/inventory/StockMovements.tsx")).toContain("/purchases?order=${origin.id}");
    expect(plan).toContain("/purchases?supplier=${group.key}");
    expect(read("../components/inventory/StockProductDetail.tsx")).toContain("/purchases?supplier=${restock.supplierId}");
    for (const source of [detail, suppliers]) expect(source).toContain("/inventory?product=${");
  });
});

describe("Compras — recebimento e pagamento", () => {
  const line = (id: string, ordered: number, received: number, cost: number) => ({ id, sku: id.toUpperCase(), quantityOrdered: ordered, quantityReceived: received, unitCostCents: cost });
  const pending = [line("a", 10, 4, 250), line("b", 5, 0, 1000)];

  it("aceita só o que foi conferido e nunca mais do que falta", () => {
    expect(receiptLines(pending, { a: "6", b: "" })).toEqual([{ lineId: "a", quantity: 6 }]);
    expect(receiptLines(pending, { a: "0", b: " 2 " })).toEqual([{ lineId: "b", quantity: 2 }]);
    expect(() => receiptLines(pending, { a: "7" })).toThrow("A: a quantidade excede o saldo a receber.");
    expect(() => receiptLines(pending, { a: "1,5" })).toThrow();
    expect(receiptValue(pending, { a: "6", b: "2" })).toBe(3500);
    for (const quantities of [{}, { a: "7" }, { a: "x", b: "2" }] as Record<string, string>[]) expect(receiptValue(pending, quantities)).toBeNull();
  });

  it("mantém o envio idempotente e a chave da NF-e com 44 dígitos", () => {
    expect(detail).toContain("receive.mutateAsync({ id, entryKey, ...payload })");
    expect(detail).toContain("invoice.length !== 44");
    expect(form).toContain("create.mutateAsync({ ...payload, entryKey })");
    expect(detail).toContain("data-receipt-payables-pending");
  });

  it("descreve a condição registrada sem prometer conta que não existe", () => {
    const terms = { paymentCondition: "ON_RECEIPT", installmentCount: 3, firstDueDays: 30, intervalDays: 15 } as const;
    expect(registeredTerms(terms)).toBe("A pagar em 3 parcelas: a primeira 30 dias depois de cada recebimento e as demais a cada 15 dias.");
    expect(registeredTerms({ ...terms, installmentCount: 1, firstDueDays: 0, intervalDays: null })).toBe("A pagar em 1 parcela, no dia de cada recebimento.");
    expect(registeredTerms({ ...terms, paymentCondition: "PREPAID" })).toMatch(/Já paga/);
    expect(registeredTerms({ paymentCondition: null, installmentCount: null, firstDueDays: null, intervalDays: null })).toMatch(/Nenhuma conta a pagar/);
  });

  it("diz a entrega só enquanto há o que receber", () => {
    expect(deliveryText({ status: "OPEN", expectedAt: "2026-12-28T12:00:00.000Z" }, "2026-12-29")).toEqual({ text: "Atrasada desde 28/12/2026", late: true });
    expect(deliveryText({ status: "PARTIALLY_RECEIVED", expectedAt: null }, "2026-12-29")).toEqual({ text: "Sem previsão de entrega", late: false });
    for (const status of ["RECEIVED", "CANCELED"] as const) expect(deliveryText({ status, expectedAt: "2026-12-01T12:00:00.000Z" }, "2026-12-29")).toBeNull();
  });
});
