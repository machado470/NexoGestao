/**
 * Codex P2 (#1369): `overdueServiceOrders` counts OPEN, ASSIGNED and IN_PROGRESS orders past their
 * due date, while `openServiceOrders` counts only OPEN and ASSIGNED. Any ratio or label that puts the
 * overdue count next to an "active" count must use the same population:
 *   active = openServiceOrders (OPEN, ASSIGNED) + inProgressOrders (IN_PROGRESS).
 * Missing fields return null (never zero), so the dashboard can show "Indisponível".
 */
export function activeServiceOrdersFromMetrics(metrics: Record<string, unknown>, unavailable = false) {
  const read = (key: string) => {
    const value = metrics[key];
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  };
  if (unavailable) return { active: null, overdue: null };
  const open = read("openServiceOrders");
  const inProgress = read("inProgressOrders");
  const overdue = read("overdueServiceOrders");
  const active = open === null || inProgress === null ? null : open + inProgress;
  // The overdue orders are a subset of the active population; a larger value means inconsistent data.
  return { active, overdue: active === null || overdue === null || overdue > active ? null : overdue };
}
