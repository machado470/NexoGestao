import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matchesQueue, pickedUnits } from "./PickingPage";
import { expectedDelivery, purchaseDraftTotal } from "./PurchasesPage";
import { quoteStageFromRoute, quoteTrail } from "./QuotesPage";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Orçamentos: trilha da negociação", () => {
  it("lê a etapa só do estado oficial e da O.S. vinculada", () => {
    expect(quoteTrail({ status: "DRAFT" }).step).toBe(1);
    expect(quoteTrail({ status: "SHARED" }).step).toBe(2);
    expect(quoteTrail({ status: "ACCEPTED", conversion: null }).step).toBe(3);
    expect(quoteTrail({ status: "REJECTED" }).next).toContain("Recusado");
    expect(quoteTrail({ status: "ACCEPTED", conversion: {} as never }).step).toBe(4);
  });
});

describe("Orçamentos: filtro por etapa", () => {
  it("aceita só etapas oficiais pela URL", () => {
    expect(quoteStageFromRoute(new URLSearchParams("stage=SHARED"))).toBe("SHARED");
    expect(quoteStageFromRoute(new URLSearchParams("stage=shared"))).toBeNull();
    expect(quoteStageFromRoute(new URLSearchParams(""))).toBeNull();
  });
  it("só oferece o filtro quando a API devolve os totais por etapa", () => {
    expect(read("./QuotesPage.tsx")).toContain("premiumSkin && (stages || stage) ? <QuoteStages");
  });
});

describe("Compras: previsão de entrega", () => {
  const at = (day: string) => `${day}T12:00:00.000Z`;
  it("compara o dia civil e só para compras a receber", () => {
    expect(expectedDelivery({ status: "OPEN", expectedAt: at("2026-12-14") }, "2026-12-15")).toEqual({ label: "14/12/2026", late: true });
    expect(expectedDelivery({ status: "PARTIALLY_RECEIVED", expectedAt: at("2026-12-15") }, "2026-12-15")).toEqual({ label: "15/12/2026", late: false });
    expect(expectedDelivery({ status: "RECEIVED", expectedAt: at("2026-12-01") }, "2026-12-15")).toBeNull();
    expect(expectedDelivery({ status: "OPEN", expectedAt: null }, "2026-12-15")).toBeNull();
  });
});

describe("Compras: total do formulário", () => {
  it("soma só os itens completos e avisa dos demais", () => {
    expect(purchaseDraftTotal([
      { productId: "a", quantity: "3", cost: "10,50" },
      { productId: "b", quantity: "2", cost: "0" },
      { productId: "", quantity: "1", cost: "5,00" },
      { productId: "c", quantity: "x", cost: "5,00" },
    ])).toEqual({ cents: 3150, incomplete: 2 });
  });
});

describe("Expedição: conferência", () => {
  it("nunca conta além do saldo atual do pedido", () => {
    expect(pickedUnits([{ id: "a", pending: 2 }, { id: "b", pending: 3 }], { a: 5, b: 1 })).toBe(3);
  });
  it("acha na fila o pedido que leva o produto lido", () => {
    const order = { customer: { id: "c", name: "Ateliê Sol" }, lines: [{ name: "Tinta", sku: "TIN-1", barcode: "789", pending: 1 }, { name: "Pincel", sku: "PIN-1", barcode: null, pending: 0 }] } as never;
    expect(matchesQueue(order, "789")).toBe(true);
    expect(matchesQueue(order, "ateliê")).toBe(true);
    expect(matchesQueue(order, "PIN-1")).toBe(false);
  });
  it("trocar de pedido esconde a separação em vez de desmontá-la", () => {
    const page = read("./PickingPage.tsx");
    expect(page).toContain("opened.includes(order.id) ? (");
    expect(page).toContain("<div hidden={active !== order.id}>");
    expect(page).toContain("closeOrder(order.id)");
  });
});
