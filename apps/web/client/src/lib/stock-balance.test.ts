import { describe, expect, it } from "vitest";
import { stockBalance, stockPreview } from "./stock-balance";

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

describe("régua de saldo", () => {
  const product = { kind: "SIMPLE" as const, onHand: 10, reservedQuantity: 4, damagedQuantity: 0, minQuantity: 0 };
  it("divide livre, reservado e avariado sem passar da largura", () => {
    expect(stockBalance(product)).toEqual({ free: 60, reserved: 40, damaged: 0, minimum: null, low: false });
    const damaged = stockBalance({ ...product, damagedQuantity: 10 })!;
    expect(damaged.free + damaged.reserved + damaged.damaged).toBeCloseTo(100);
  });
  it("mostra o mínimo dentro da régua, mesmo sem saldo", () => {
    expect(stockBalance({ ...product, onHand: 0, reservedQuantity: 0, minQuantity: 6 })).toMatchObject({ free: 0, low: true });
    expect(stockBalance({ ...product, onHand: 0, reservedQuantity: 0, minQuantity: 6 })!.minimum).toBeCloseTo(66.67, 1);
    // Saldo igual ao mínimo não está abaixo dele: mesma regra da API.
    expect(stockBalance({ ...product, minQuantity: 6 })!.low).toBe(false);
    expect(stockBalance({ ...product, onHand: 0, reservedQuantity: 0 })!.low).toBe(false);
  });
  it("não inventa saldo para kit e produto pai", () => {
    expect(stockBalance({ ...product, kind: "KIT" })).toBeNull();
    expect(stockBalance({ ...product, kind: "PARENT" })).toBeNull();
  });
});
