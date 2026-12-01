import { describe, expect, it } from "vitest";
import { visibleTreeNodes } from "./AbcCategoryTree";

const amounts = { orders: 0, quantity: 0, revenueCents: 0, marginCents: 0, unknownCostLines: 0, unknownCostRevenueCents: 0, value: 0, estimatedRevenueCents: 0 };
const n = (categoryId: string, parentId: string | null, depth: number, childCount = 0) =>
  ({ categoryId, parentId, name: categoryId, active: true, depth, childCount, own: amounts, consolidated: amounts });

describe("ABC category tree (ECOM-15)", () => {
  const nodes = [n("a", null, 0, 1), n("a1", "a", 1, 1), n("a11", "a1", 2), n("b", null, 0)];
  it("shows roots only by default and reveals each level only when its ancestors are expanded", () => {
    expect(visibleTreeNodes(nodes, new Set()).map(x => x.categoryId)).toEqual(["a", "b"]);
    expect(visibleTreeNodes(nodes, new Set(["a"])).map(x => x.categoryId)).toEqual(["a", "a1", "b"]);
    expect(visibleTreeNodes(nodes, new Set(["a1"])).map(x => x.categoryId)).toEqual(["a", "b"]); // parent collapsed
    expect(visibleTreeNodes(nodes, new Set(["a", "a1"])).map(x => x.categoryId)).toEqual(["a", "a1", "a11", "b"]);
  });
});
