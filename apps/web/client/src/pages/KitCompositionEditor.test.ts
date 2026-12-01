import { describe, expect, it } from "vitest";
import { componentCandidates, compositionPayload, revisionCaption } from "./KitCompositionEditor";

const product = (id: string, kind: string, active = true) => ({ id, sku: id.toUpperCase(), name: id, kind, active }) as any;

describe("kit composition editor (ECOM-03)", () => {
  it("builds the payload with whole positive quantities and rejects invalid input", () => {
    expect(compositionPayload([{ productId: "a", sku: "A", name: "A", quantity: " 2 " }])).toEqual([{ productId: "a", quantity: 2 }]);
    expect(() => compositionPayload([])).toThrow(/pelo menos um/);
    for (const quantity of ["0", "1,5", "-1", "", "abc", "1000000001"]) {
      expect(() => compositionPayload([{ productId: "a", sku: "A", name: "A", quantity }])).toThrow(/Quantidade inválida para A/);
    }
    expect(() => compositionPayload(Array.from({ length: 31 }, (_, i) => ({ productId: String(i), sku: String(i), name: "x", quantity: "1" })))).toThrow(/30/);
  });

  it("offers only active simple products other than the kit and the ones already chosen (no nested kits)", () => {
    const list = [product("kit", "KIT"), product("a", "SIMPLE"), product("b", "SIMPLE"), product("v", "VARIANT"), product("p", "PARENT"), product("x", "SIMPLE", false), product("k2", "KIT")];
    expect(componentCandidates(list, "kit", [{ productId: "a", sku: "A", name: "a", quantity: "1" }]).map(p => p.id)).toEqual(["b"]);
  });

  it("does not repeat the origin when the reason states the same text", () => {
    expect(revisionCaption({ sourceLabel: "Composição vigente na ativação do histórico", reason: "Composição vigente na ativação do histórico" })).toBe("Composição vigente na ativação do histórico");
    expect(revisionCaption({ sourceLabel: "Alteração de composição", reason: " Troca " })).toBe("Alteração de composição · Troca");
    expect(revisionCaption({ sourceLabel: "Criação do kit", reason: null })).toBe("Criação do kit");
  });
});
