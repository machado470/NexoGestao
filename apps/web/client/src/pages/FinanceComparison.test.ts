import { describe, expect, it } from "vitest";
import { comparisonWidths } from "./FinanceComparison";

describe("FinanceComparison — escala de indicadores oficiais", () => {
  it("usa a mesma escala para os valores comparáveis", () => {
    expect(comparisonWidths([1000, 500, 0])).toEqual([100, 50, 0]);
    expect(comparisonWidths([0, 0])).toEqual([0, 0]);
  });
  it("não desenha valores inventados ou entradas negativas", () => {
    for (const values of [[], [null, 500], [undefined, 500], [-1, 500], [NaN, 500], [Infinity, 500], [0.5, 500]]) {
      expect(comparisonWidths(values)).toBeNull();
    }
  });
});
