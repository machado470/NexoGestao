import { describe, expect, it } from "vitest";
import { summarizeDashboardPending } from "./DashboardPendingChart";

describe("dashboard pending breakdown", () => {
  const items = [
    { type: "OVERDUE_CHARGE" },
    { type: "OVERDUE_CHARGE" },
    { type: "OVERDUE_SERVICE_ORDER" },
    { type: "FAILED_MESSAGE" },
  ];

  it("counts the returned items without creating empty categories", () => {
    expect(summarizeDashboardPending(items, "ADMIN").map(({ type, count }) => [type, count]))
      .toEqual([["OVERDUE_CHARGE", 2], ["OVERDUE_SERVICE_ORDER", 1], ["FAILED_MESSAGE", 1]]);
    expect(summarizeDashboardPending([], "ADMIN")).toEqual([]);
  });

  it("excludes inaccessible financial items from the graph and totals", () => {
    expect(summarizeDashboardPending(items, "STAFF").map(({ type }) => type))
      .toEqual(["OVERDUE_SERVICE_ORDER", "FAILED_MESSAGE"]);
    expect(summarizeDashboardPending(items, null)).toEqual([]);
  });
});
