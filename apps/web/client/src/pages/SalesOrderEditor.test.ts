import { describe, expect, it } from "vitest";
import { draftsToLines } from "./SalesOrderEditor";

const d = (quantity: string, price: string) => ({ productId: "p", sku: "CABO", name: "Cabo", quantity, price });
describe("draftsToLines (ECOM-07)", () => {
  it("converts quantities and prices, keeping an empty price as 'keep current'", () => {
    expect(draftsToLines([d("4", "9,00")])).toEqual([{ productId: "p", quantity: 4, unitPriceCents: 900 }]);
    expect(draftsToLines([d("1", "")])).toEqual([{ productId: "p", quantity: 1 }]);
  });
  it("rejects empty orders, invalid quantities and prices in Portuguese", () => {
    expect(() => draftsToLines([])).toThrow(/pelo menos um item/);
    expect(() => draftsToLines([d("0", "1,00")])).toThrow(/Quantidade inválida/);
    expect(() => draftsToLines([d("1,5", "1,00")])).toThrow(/Quantidade inválida/);
    expect(() => draftsToLines([d("1", "abc")])).toThrow(/Preço inválido/);
  });
});
