import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// F2 · Lote 7 — financeiro operacional e as duas pendências do Lote 6, sem indicador inventado nem regra contábil nova.
const read = (path: string) => readFileSync(path, "utf8");
const finances = read("client/src/pages/FinancesPage.tsx");
const commerce = read("client/src/pages/CommercePages.tsx");
const purchaseForm = read("client/src/components/purchases/PurchaseForm.tsx");
const restock = read("client/src/components/inventory/StockRestockPlan.tsx");
const shared = read("shared/commerce.ts");
const ordersApi = read("../api/src/commerce/sales-orders.ts");
const restockApi = read("../api/src/commerce/restock.ts");

describe("F2 · Lote 7 — API ampliada com compatibilidade", () => {
  it("adds the latest non-canceled charge to the order list with one bounded query", () => {
    expect(ordersApi).toContain('where: { orgId, status: { not: "CANCELED" } }');
    expect(ordersApi).toContain("charge: charges[0] ?? null");
    expect(shared).toContain("}).nullable().optional(),");
  });

  it("identifies the restock supplier by id from the same company", () => {
    expect(restockApi).toContain("supplier: { select: { id: true, name: true } }");
    expect(restockApi).toContain("supplierId: supplier?.supplierId ?? null");
    expect(shared).toContain("supplierId: z.string().uuid().nullable().optional()");
    expect(purchaseForm).toContain("items.every(item => item.supplierId === supplierId)");
    expect(restock).toContain('const key = item.supplierId ?? "none";');
  });

  it("shows the charge situation on shipped orders", () => {
    expect(read("client/src/components/sales/SalesPortfolio.tsx")).toContain('data-order-charge={order.charge?.status ?? (order.status === "FULFILLED" && order.charge === null ? (order.channel === "POS" ? "pos" : "none") : undefined)}');
  });
});

describe("F2 · Lote 7 — financeiro", () => {
  it("lists next actions from existing reads only, and never counts an incomplete portfolio", () => {
    // F2 · Lote 13: a cobertura da leitura decide entre "nada pendente" e "não foi possível conferir".
    expect(finances).toContain("<FinanceNextActions\n            items={nextActions}\n            coverage={");
    expect(finances).toContain("portfolio: portfolioComplete ? (portfolio as NextActionCharge[]) : undefined");
    expect(finances).toContain('trpc.commerce.salesOrders.useQuery({ page: 1, status: "FULFILLED" }, { ...transientReadOptions, enabled: seesOrders })');
    expect(finances).toContain('can(role, "inventory:manage")');
    expect(finances).toContain('useModuleAvailable("vendas_pdv")');
    expect(finances).toContain("trpc.treasury.overview.useQuery({ accountPage: 1, payablePage: 1, movementPage: 1 }");
  });

  it("shows the origin of each charge and the partial payment progress", () => {
    expect(finances).toContain("function chargeOrigin(charge: Charge)");
    expect(finances).toContain("data-charge-partial");
    expect(finances).toContain("Pagas em parte");
  });

  it("removes redundant pagination and raw technical reasons", () => {
    expect(finances).toContain("pagination && (!premiumSkin || pagination.pages > 1)");
    expect(finances).toContain("function queueReason(item: Charge)");
    expect(finances).toContain('const queue = premiumSkin ? queueAll.filter(needsAction) : queueAll;');
  });

  it("keeps payment registration, idempotency and cancellation in the existing settlement flow", () => {
    expect(finances).toContain("useChargeSettlement({ refresh })");
    expect(finances).toContain("settlement.openCancellation(charge)");
  });
});
