import { buildAbcTree, treeReconciles, type TreeAmounts } from "./abc-tree";

const amounts = (revenueCents: number, extra: Partial<TreeAmounts> = {}): TreeAmounts => ({
  orders: 1, quantity: 1, revenueCents, marginCents: revenueCents / 2, unknownCostLines: 0, unknownCostRevenueCents: 0, ...extra,
});
const value = (a: TreeAmounts) => a.revenueCents;

describe("ABC hierarchical consolidation (ECOM-15)", () => {
  // L1 › L2 › L3 › L4 › L5, plus a sibling S under L1 and an unrelated root R without sales.
  const categories = [
    { id: "l1", name: "Nível 1", parentId: null, active: true },
    { id: "l2", name: "Nível 2", parentId: "l1", active: true },
    { id: "l3", name: "Nível 3", parentId: "l2", active: false },
    { id: "l4", name: "Nível 4", parentId: "l3", active: true },
    { id: "l5", name: "Nível 5", parentId: "l4", active: true },
    { id: "s", name: "Irmã", parentId: "l1", active: true },
    { id: "r", name: "Sem vendas", parentId: null, active: true },
  ];

  it("consolidates five levels without double counting and keeps own values apart", () => {
    const own = new Map([
      ["l1", { total: amounts(100), estimated: null }],
      ["l5", { total: amounts(500, { unknownCostLines: 1, unknownCostRevenueCents: 500, marginCents: 0 }), estimated: null }],
      ["s", { total: amounts(50), estimated: amounts(50) }],
    ]);
    const orders = new Map([["l1", new Set(["o1"])], ["l5", new Set(["o1", "o2"])], ["s", new Set(["o3"])]]);
    const nodes = buildAbcTree(categories, own, orders, value);
    expect(nodes.map((n) => [n.categoryId, n.depth, n.own.revenueCents, n.consolidated.revenueCents, n.consolidated.orders])).toEqual([
      ["l1", 0, 100, 650, 3], ["l2", 1, 0, 500, 2], ["l3", 2, 0, 500, 2], ["l4", 3, 0, 500, 2], ["l5", 4, 500, 500, 2], ["s", 1, 50, 50, 1],
    ]);
    expect(nodes.find((n) => n.categoryId === "l3")).toMatchObject({ active: false, childCount: 1 });
    expect(nodes.find((n) => n.categoryId === "l1")!.consolidated).toMatchObject({ unknownCostLines: 1, unknownCostRevenueCents: 500, marginCents: 75, estimatedRevenueCents: 50 });
    expect(nodes.some((n) => n.categoryId === "r")).toBe(false); // no sales in its subtree
    expect(treeReconciles(nodes)).toBe(true);
    expect(treeReconciles(nodes.map((n) => (n.categoryId === "l2" ? { ...n, own: { ...n.own, revenueCents: 1 } } : n)))).toBe(false);
  });

  it("follows the current hierarchy after a reorganization and sorts siblings by consolidated value", () => {
    const moved = categories.map((c) => (c.id === "l4" ? { ...c, parentId: null } : c));
    const own = new Map([["l5", { total: amounts(500), estimated: null }], ["l1", { total: amounts(100), estimated: null }]]);
    const nodes = buildAbcTree(moved, own, new Map(), value);
    expect(nodes.filter((n) => n.depth === 0).map((n) => [n.categoryId, n.consolidated.revenueCents])).toEqual([["l4", 500], ["l1", 100]]);
    expect(treeReconciles(nodes)).toBe(true);
  });

  it("refuses a corrupted cycle instead of looping", () => {
    const cyclic = [{ id: "a", name: "A", parentId: "b", active: true }, { id: "b", name: "B", parentId: "a", active: true }];
    const nodes = buildAbcTree(cyclic, new Map([["a", { total: amounts(1), estimated: null }]]), new Map(), value);
    expect(nodes).toEqual([]); // no root is reachable: nothing is invented
  });
});
