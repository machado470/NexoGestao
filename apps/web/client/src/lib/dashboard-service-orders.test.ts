import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { activeServiceOrdersFromMetrics } from "./dashboard-service-orders";

describe("active service orders over a single population (Codex P2, #1369)", () => {
  it("adds OPEN/ASSIGNED and IN_PROGRESS so overdue (OPEN/ASSIGNED/IN_PROGRESS) is compared with the same set", () => {
    expect(activeServiceOrdersFromMetrics({ openServiceOrders: 8, inProgressOrders: 15, overdueServiceOrders: 5 })).toEqual({ active: 23, overdue: 5 });
  });

  it("keeps an in-progress-only backlog coherent (previously divided by OPEN/ASSIGNED only)", () => {
    // 0 open/assigned, 4 in progress, 3 overdue among them: the old meter divided 3 by 0.
    expect(activeServiceOrdersFromMetrics({ openServiceOrders: 0, inProgressOrders: 4, overdueServiceOrders: 3 })).toEqual({ active: 4, overdue: 3 });
  });

  it("never invents zeros and rejects an overdue count larger than its population", () => {
    expect(activeServiceOrdersFromMetrics({ inProgressOrders: 4 })).toEqual({ active: null, overdue: null });
    expect(activeServiceOrdersFromMetrics({ openServiceOrders: 1, inProgressOrders: 1, overdueServiceOrders: 5 })).toEqual({ active: 2, overdue: null });
    expect(activeServiceOrdersFromMetrics({ openServiceOrders: 1, inProgressOrders: 1, overdueServiceOrders: 1 }, true)).toEqual({ active: null, overdue: null });
  });

  it("is what the dashboard uses, with the API comparison taking precedence", () => {
    const source = readFileSync("client/src/pages/ExecutiveDashboard.tsx", "utf8");
    expect(source).toContain("active: comparisonData?.serviceOrders.active ?? fallbackActiveOrders.active");
    expect(source).toContain("overdueActive: comparisonData?.serviceOrders.overdueActive ?? fallbackActiveOrders.overdue");
    expect(source).not.toContain('readNullableNumber(metrics, "openServiceOrders")');
    expect(source).not.toMatch(/meter: .*openServiceOrders/);
  });
});
