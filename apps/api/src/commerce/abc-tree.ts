/**
 * ECOM-15 — hierarchical consolidation of the ABC curve by category.
 *
 * Policy:
 * - Each sale keeps the category recorded on its line (categoryId/categoryCaptured, or the current category for
 *   legacy sales, per legacyPolicy). The tree only ADDS those "own" values up the CURRENT hierarchy; it never
 *   reassigns a sale to another category and does not claim the hierarchy was the same at the time of sale.
 * - Own value: sales recorded directly in the category. Consolidated value: own + consolidated of the children.
 *   A sale is therefore counted once per level in the consolidated view but exactly once in the own values, so the
 *   sum of own values of every node equals the sum of the consolidated values of the roots (no double counting).
 * - Orders are counted as DISTINCT orders in each subtree (an order with items in two children counts once in
 *   the parent).
 * - Only the roots are classified (mutually exclusive, reconcilable sets); inner nodes show their share of the
 *   classified total but no class.
 */
export type TreeCategory = { id: string; name: string; parentId: string | null; active: boolean };
export type TreeAmounts = {
  orders: number;
  quantity: number;
  revenueCents: number;
  marginCents: number;
  unknownCostLines: number;
  unknownCostRevenueCents: number;
};
export type TreeOwn = { total: TreeAmounts; estimated: TreeAmounts | null };

export type AbcTreeNode = {
  categoryId: string;
  parentId: string | null;
  name: string;
  active: boolean;
  depth: number;
  childCount: number;
  own: TreeAmounts & { value: number; estimatedRevenueCents: number };
  consolidated: TreeAmounts & { value: number; estimatedRevenueCents: number };
};

const zero = (): TreeAmounts => ({ orders: 0, quantity: 0, revenueCents: 0, marginCents: 0, unknownCostLines: 0, unknownCostRevenueCents: 0 });
const plus = (a: TreeAmounts, b: TreeAmounts): TreeAmounts => ({
  orders: a.orders + b.orders,
  quantity: a.quantity + b.quantity,
  revenueCents: a.revenueCents + b.revenueCents,
  marginCents: a.marginCents + b.marginCents,
  unknownCostLines: a.unknownCostLines + b.unknownCostLines,
  unknownCostRevenueCents: a.unknownCostRevenueCents + b.unknownCostRevenueCents,
});

/**
 * Builds the tree of the categories that have sales in their subtree, in depth-first order (children sorted by
 * consolidated value, then name). `ordersOf` gives the distinct order ids recorded directly in each category.
 */
export function buildAbcTree(
  categories: TreeCategory[],
  own: Map<string, TreeOwn>,
  ordersOf: Map<string, Set<string>>,
  valueOf: (a: TreeAmounts) => number,
): AbcTreeNode[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parentOf = (id: string) => {
    const parent = byId.get(id)?.parentId ?? null;
    return parent && byId.has(parent) ? parent : null;
  };
  // Categories with sales and all their current ancestors (guarded against corrupt cycles).
  const included = new Set<string>();
  for (const id of own.keys()) {
    let current: string | null = id;
    for (let guard = 0; current && !included.has(current) && guard < 64; guard++) {
      included.add(current);
      current = parentOf(current);
    }
  }
  const children = new Map<string | null, string[]>();
  for (const id of included) {
    const parent = parentOf(id);
    children.set(parent, [...(children.get(parent) ?? []), id]);
  }
  const consolidated = new Map<string, { amounts: TreeAmounts; estimated: number; orders: Set<string> }>();
  const visiting = new Set<string>();
  const consolidate = (id: string): { amounts: TreeAmounts; estimated: number; orders: Set<string> } => {
    const cached = consolidated.get(id);
    if (cached) return cached;
    if (visiting.has(id)) throw new Error("Hierarquia de categorias inconsistente (ciclo).");
    visiting.add(id);
    const mine = own.get(id);
    let amounts = mine ? { ...mine.total } : zero();
    let estimated = mine?.estimated?.revenueCents ?? 0;
    const orders = new Set(ordersOf.get(id) ?? []);
    for (const child of children.get(id) ?? []) {
      const c = consolidate(child);
      amounts = plus(amounts, c.amounts);
      estimated += c.estimated;
      for (const o of c.orders) orders.add(o);
    }
    amounts.orders = orders.size;
    const result = { amounts, estimated, orders };
    consolidated.set(id, result);
    visiting.delete(id);
    return result;
  };
  const sortIds = (ids: string[]) =>
    ids.sort((a, b) => valueOf(consolidate(b).amounts) - valueOf(consolidate(a).amounts) || byId.get(a)!.name.localeCompare(byId.get(b)!.name, "pt-BR") || a.localeCompare(b));
  const nodes: AbcTreeNode[] = [];
  const walk = (id: string, depth: number) => {
    const category = byId.get(id)!;
    const mine = own.get(id);
    const ownAmounts = mine ? { ...mine.total, orders: ordersOf.get(id)?.size ?? mine.total.orders } : zero();
    const c = consolidate(id);
    const kids = sortIds([...(children.get(id) ?? [])]);
    nodes.push({
      categoryId: id,
      parentId: parentOf(id),
      name: category.name,
      active: category.active,
      depth,
      childCount: kids.length,
      own: { ...ownAmounts, value: valueOf(ownAmounts), estimatedRevenueCents: mine?.estimated?.revenueCents ?? 0 },
      consolidated: { ...c.amounts, value: valueOf(c.amounts), estimatedRevenueCents: c.estimated },
    });
    for (const kid of kids) walk(kid, depth + 1);
  };
  for (const root of sortIds([...(children.get(null) ?? [])])) walk(root, 0);
  return nodes;
}

/** Sum of the own values of every node and of the consolidated values of the roots must match (no double count). */
export function treeReconciles(nodes: AbcTreeNode[]) {
  const keys = ["quantity", "revenueCents", "marginCents", "unknownCostRevenueCents"] as const;
  const ownSum = nodes.reduce((acc, n) => keys.map((k, i) => acc[i] + n.own[k]), keys.map(() => 0));
  const rootSum = nodes.filter((n) => n.depth === 0).reduce((acc, n) => keys.map((k, i) => acc[i] + n.consolidated[k]), keys.map(() => 0));
  return ownSum.every((v, i) => v === rootSum[i]);
}
