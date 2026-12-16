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

  it("usa o total real da API, inclusive de tipo que não coube na fila", () => {
    const totals = { OVERDUE_CHARGE: 40, OVERDUE_SERVICE_ORDER: 17, FAILED_MESSAGE: 1, CUSTOMER_AWAITING_RESPONSE: 0, UNCONFIRMED_APPOINTMENT: 8 };
    expect(summarizeDashboardPending(items, "ADMIN", totals).map(({ type, count }) => [type, count]))
      .toEqual([["OVERDUE_CHARGE", 40], ["OVERDUE_SERVICE_ORDER", 17], ["UNCONFIRMED_APPOINTMENT", 8], ["FAILED_MESSAGE", 1]]);
    expect(summarizeDashboardPending(items, "STAFF", totals).map(({ type }) => type)).not.toContain("OVERDUE_CHARGE");
  });

  it("excludes inaccessible financial items from the graph and totals", () => {
    expect(summarizeDashboardPending(items, "STAFF").map(({ type }) => type))
      .toEqual(["OVERDUE_SERVICE_ORDER", "FAILED_MESSAGE"]);
    expect(summarizeDashboardPending(items, null)).toEqual([]);
  });
});
