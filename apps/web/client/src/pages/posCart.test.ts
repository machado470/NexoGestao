import { describe, expect, it } from "vitest";
import { addToCart, cartTotals, discountForPercent, moneyInput, settlePayments } from "./posCart";

const item = { productId: "a", sku: "A", name: "A", priceCents: 1000, available: 5 };

describe("POS cart and payments (ECOM-20)", () => {
  it("adds, merges and totals the cart with discount", () => {
    const cart = addToCart(addToCart([], item), item);
    expect(cart).toEqual([{ ...item, quantity: 2 }]);
    expect(cartTotals(cart, 300)).toEqual({ subtotalCents: 2000, discountCents: 300, totalCents: 1700 });
    expect(moneyInput("0,00")).toBe(0);
    expect(moneyInput("")).toBeNull();
    expect(moneyInput("12,3")).toBe(1230);
  });

  it("requires payments to match the total exactly and computes change only for cash", () => {
    const ok = settlePayments([{ method: "CASH", amount: "30,00", tendered: "50,00" }, { method: "PIX", amount: "10,00", tendered: "99" }], 4000);
    expect(ok).toMatchObject({ remainingCents: 0, changeCents: 2000, error: null });
    expect(ok.payload).toEqual([{ method: "CASH", amountCents: 3000, tenderedCents: 5000 }, { method: "PIX", amountCents: 1000 }]);
    expect(settlePayments([{ method: "PIX", amount: "10,00", tendered: "" }], 4000)).toMatchObject({ remainingCents: 3000, payload: null });
    expect(settlePayments([{ method: "CARD", amount: "50,00", tendered: "" }], 4000).error).toMatch(/ultrapassam/);
    expect(settlePayments([{ method: "CASH", amount: "40,00", tendered: "20,00" }], 4000).error).toMatch(/menor/);
    expect(settlePayments([{ method: "CASH", amount: "20,00", tendered: "" }, { method: "CASH", amount: "20,00", tendered: "" }], 4000).error).toMatch(/única/);
    expect(settlePayments([{ method: "PIX", amount: "abc", tendered: "" }], 4000).error).toMatch(/valor válido/);
    expect(settlePayments([], 4000).error).toMatch(/ao menos/);
  });

  it("computes the percent discount shortcut without exceeding the subtotal", () => {
    expect(discountForPercent(2990, 10)).toBe(299);
    expect(discountForPercent(1000, 5)).toBe(50);
    expect(discountForPercent(1000, 0)).toBe(0);
    expect(discountForPercent(1000, 150)).toBe(1000);
    expect(discountForPercent(0, 10)).toBe(0);
  });
});
