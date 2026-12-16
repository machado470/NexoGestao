import { describe, expect, it } from "vitest";
import type { Product } from "@shared/commerce";
import { productAvailability } from "./ProductShowcaseCard";

const product = (values: Partial<Product>) => ({ kind: "SIMPLE", active: true, onHand: 10, reservedQuantity: 0, minQuantity: 0, ...values }) as Product;
const label = (values: Partial<Product>) => productAvailability(product(values), String);

describe("disponibilidade na vitrine", () => {
  it("desconta reservas e respeita o mínimo", () => {
    expect(label({ reservedQuantity: 4 })).toEqual({ label: "6 disponíveis", tone: "ok" });
    expect(label({ onHand: 3, minQuantity: 5 }).tone).toBe("low");
    expect(label({ onHand: 4, reservedQuantity: 4 })).toEqual({ label: "Sem saldo livre", tone: "out" });
  });
  it("não presume disponibilidade de kit, produto pai ou inativo", () => {
    expect(label({ kind: "KIT", availableKits: undefined }).label).toBe("Disponibilidade não informada");
    expect(label({ kind: "PARENT" }).label).toBe("Saldo por variação");
    expect(label({ active: false }).label).toBe("Inativo");
  });
});
