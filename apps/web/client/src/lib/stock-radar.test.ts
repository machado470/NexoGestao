import { describe, expect, it } from "vitest";
import { radarTotals, stockPreview, type RadarItem } from "./stock-radar";

const item = (values: Partial<RadarItem>): RadarItem => ({
  productId: "0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d01", sku: "A", name: "A", onHand: 5, reservedQuantity: 0, damagedQuantity: 0, minQuantity: 0,
  openPurchaseUnits: 0, leadTimeDays: null, supplierName: null, available: 5, dailyAverage: 0, coverageDays: null, target: 0, suggestedQuantity: 0,
  status: "OK", reasons: [], ...values,
});

describe("radar de estoque", () => {
  it("conta pela situação oficial e não presume zero sem a fonte", () => {
    expect(radarTotals(undefined)).toBeNull();
    expect(radarTotals([item({ status: "RUPTURE", suggestedQuantity: 4 }), item({ reservedQuantity: 2 }), item({ damagedQuantity: 1 })]))
      .toEqual({ restock: 1, rupture: 1, reserved: 1, damaged: 1 });
  });
});

describe("prévia da movimentação", () => {
  it("considera reservas na saída", () => {
    expect(stockPreview({ onHand: 10, reserved: 4, direction: "OUT", quantity: 6 })).toEqual({ available: 6, after: 4, exceeds: false });
    expect(stockPreview({ onHand: 10, reserved: 4, direction: "OUT", quantity: 7 }).exceeds).toBe(true);
    expect(stockPreview({ onHand: 10, reserved: 4, direction: "IN", quantity: 7 })).toEqual({ available: 6, after: 17, exceeds: false });
  });
  it("não mostra saldo final sem quantidade válida", () => {
    expect(stockPreview({ onHand: 10, reserved: 0, direction: "IN", quantity: null }).after).toBeNull();
  });
});
