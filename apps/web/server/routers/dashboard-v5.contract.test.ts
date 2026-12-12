import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dashboardKpiComparisonSchema, dashboardPerformanceSchema } from "./dashboard";
import { commercialInsightsSchema } from "../../shared/commerce";

const source = readFileSync(new URL("./dashboard.ts", import.meta.url), "utf8");
const window = { from: "2026-12-01T03:00:00.000Z", to: "2026-12-11T13:30:00.000Z" };

describe("Dashboard V5 BFF contracts", () => {
  it("proxies the new API reads without fallbacks or fabricated values", () => {
    expect(source).toContain("nexoFetch<unknown>(ctx, `/dashboard/kpi-comparison`");
    expect(source).toContain("nexoFetch<unknown>(ctx, `/dashboard/performance?days=${input.days}`");
    expect(source).toContain('z.enum(["7", "30", "90"])');
    const block = source.slice(source.indexOf("kpiComparison: protectedProcedure"), source.indexOf("executivePipeline: protectedProcedure"));
    expect(block).not.toMatch(/catch|\?\? 0|default\(/);
  });

  it("accepts real comparisons and keeps a missing base as null", () => {
    const parsed = dashboardKpiComparisonSchema.parse({
      timezone: "America/Sao_Paulo", generatedAt: window.to, basis: "month_to_date_vs_previous_month_same_elapsed_time",
      newCustomers: { current: 4, previous: 0, changePct: null, currentPeriod: window, previousPeriod: window },
      serviceOrders: {
        active: 26, overdueActive: 3, activeStatuses: ["OPEN", "ASSIGNED", "IN_PROGRESS"],
        opened: { current: 9, previous: 12, changePct: -25, currentPeriod: window, previousPeriod: window },
        completed: { current: 7, previous: 7, changePct: 0, currentPeriod: window, previousPeriod: window },
      },
    });
    expect(parsed.newCustomers.changePct).toBeNull();
    expect(() => dashboardKpiComparisonSchema.parse({ ...parsed, serviceOrders: { ...parsed.serviceOrders, overdueActive: -1 } })).toThrow();
  });

  it("only accepts the payments-registered performance metric", () => {
    const performance = {
      metric: "payments_registered", timezone: "America/Sao_Paulo", currency: "BRL", days: 7, generatedAt: window.to,
      current: { ...window, totalCents: 15000, payments: 3 }, previous: { ...window, totalCents: 10000, payments: 2 },
      changePct: 50, daily: [{ date: "2026-12-11", receivedCents: 3000, payments: 1 }],
    };
    expect(dashboardPerformanceSchema.parse(performance).changePct).toBe(50);
    expect(() => dashboardPerformanceSchema.parse({ ...performance, metric: "sales" })).toThrow();
    expect(() => dashboardPerformanceSchema.parse({ ...performance, days: 14 })).toThrow();
  });

  it("keeps today's sales comparison optional for older APIs", () => {
    const shape = commercialInsightsSchema.shape.today;
    expect(shape.safeParse(undefined).success).toBe(true);
    expect(shape.safeParse({ basis: "x", ...window, orders: 2, totalCents: 3500, previous: { ...window, orders: 0, totalCents: 0 }, ordersChangePct: null, totalChangePct: null }).success).toBe(true);
  });
});
