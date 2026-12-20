import { describe, expect, it } from "vitest";
import { agingText } from "./StockAgingSection";

describe("agingText (ECOM-18)", () => {
  it("describes each class without inventing dates", () => {
    expect(agingText({ class: "STAGNANT", daysWithoutSale: 1200, daysSinceCreated: 2000 })).toBe("1.200 dias sem venda");
    expect(agingText({ class: "NEVER_SOLD", daysWithoutSale: null, daysSinceCreated: 200 })).toBe("Nunca vendido · cadastrado há 200 dias");
    expect(agingText({ class: "NEW", daysWithoutSale: null, daysSinceCreated: 3 })).toBe("Novo · cadastrado há 3 dia(s)");
  });
});
