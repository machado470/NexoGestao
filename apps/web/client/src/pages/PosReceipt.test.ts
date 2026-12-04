import { describe, expect, it } from "vitest";
import { receiptRows } from "./PosReceipt";

const money = (c: number) => (c / 100).toFixed(2);
const base = {
  receiptNumber: "PDV-ABCDEF12", orderId: "x", issuedAt: "2026-12-01T12:00:00Z", organizationName: "Loja", operatorName: null, sessionId: "s",
  customerName: null, currency: "BRL", subtotalCents: 3000, discountCents: 0, totalCents: 3000, changeCents: 0, hasReturns: false, notice: "Documento sem valor fiscal.",
  lines: [{ sku: "A", name: "Cabo", quantity: 2, unitPriceCents: 1000, totalCents: 2000, returnedQuantity: 0 }, { sku: "B", name: "Fita", quantity: 1, unitPriceCents: 1000, totalCents: 1000, returnedQuantity: 1 }],
  payments: [{ method: "CASH", amountCents: 2000, tenderedCents: 5000, changeCents: 3000 }, { method: "PIX", amountCents: 1000, tenderedCents: null, changeCents: 0 }],
} as any;

describe("POS non-fiscal receipt (§26)", () => {
  it("shows recorded items, returns, payments and change without inventing values", () => {
    const rows = receiptRows({ ...base, changeCents: 3000 }, money);
    expect(rows.items.map(i => [i.title, i.detail, i.amount])).toEqual([
      ["2 × Cabo", "A · 10.00 un.", "20.00"],
      ["1 × Fita", "B · 10.00 un. · 1 devolvido(s)", "10.00"],
    ]);
    expect(rows.totals).toEqual([{ label: "Total", amount: "30.00" }]);
    expect(rows.payments.map(p => [p.label, p.amount])).toEqual([["Dinheiro (recebido 50.00)", "20.00"], ["Pix", "10.00"], ["Troco", "30.00"]]);
  });
  it("lists subtotal and discount only when there is a discount", () => {
    expect(receiptRows({ ...base, discountCents: 500, totalCents: 2500 }, money).totals).toEqual([
      { label: "Subtotal", amount: "30.00" }, { label: "Desconto", amount: "− 5.00" }, { label: "Total", amount: "25.00" },
    ]);
  });
});
