import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient", () => ({ nexoFetch: vi.fn() }));
import { nexoFetch } from "../_core/nexoClient";
import { financeRouter } from "./finance";

const fetch = vi.mocked(nexoFetch);
const context = { user: { token: "local-audit-token", validated: true, role: "MANAGER" }, req: { headers: {}, cookies: {} }, res: {} } as any;
beforeEach(() => fetch.mockReset());

describe("finance received by origin (ADR 0005 phase 1)", () => {
  const overview = {
    openCount: 0, openAmountCents: 0, overdueCount: 0, overdueAmountCents: 0, paidCount: 1, paidAmountCents: 500,
    posReceipts: { origin: "POS", receivedCents: 3350, paymentsCount: 3, refundedCents: 1950, pendingRefundCents: 400, pendingRefundCount: 1, netCents: 1400 },
    receivedByOrigin: [{ origin: "CHARGES", netCents: 500 }, { origin: "POS", netCents: 1400 }],
    totalReceivedAmountCents: 1900,
  };
  it("composes overview and the current month read-only, keeping each origin", async () => {
    const month = new Date().toISOString().slice(0, 7);
    fetch.mockImplementation(async (_ctx: any, path: string) =>
      path === "/finance/overview"
        ? { ok: true, data: overview }
        : { ok: true, data: [{ month, amountCents: 500, refundedAmountCents: 0, netAmountCents: 500, posAmountCents: 3350, posRefundedAmountCents: 1950, posNetAmountCents: 1400, totalNetAmountCents: 1900 }] }
    );
    const r = await financeRouter.createCaller(context).charges.receivedByOrigin();
    expect(fetch.mock.calls.map(c => [c[1], (c[2] as any).method]).sort()).toEqual([["/finance/charges/revenue-by-month", "GET"], ["/finance/overview", "GET"]]);
    expect(r.total.receivedByOrigin).toEqual(overview.receivedByOrigin);
    expect(r.currentMonth).toMatchObject({ month, totalNetAmountCents: 1900 });
  });
  it("rejects an unknown origin and accepts a month without data", async () => {
    fetch.mockImplementation(async (_ctx: any, path: string) =>
      path === "/finance/overview" ? { ok: true, data: { ...overview, receivedByOrigin: [{ origin: "MARKETPLACE", netCents: 1 }] } } : { ok: true, data: [] }
    );
    await expect(financeRouter.createCaller(context).charges.receivedByOrigin()).rejects.toThrow();
    fetch.mockImplementation(async (_ctx: any, path: string) => (path === "/finance/overview" ? { ok: true, data: overview } : { ok: true, data: [] }));
    expect((await financeRouter.createCaller(context).charges.receivedByOrigin()).currentMonth).toBeNull();
  });

  it("uses the organization's current month returned by the API (§29)", async () => {
    fetch.mockImplementation(async (_ctx: any, path: string) =>
      path === "/finance/overview"
        ? { ok: true, data: { ...overview, currentMonth: "2026-11" } }
        : { ok: true, data: [{ month: "2026-11", amountCents: 1, refundedAmountCents: 0, netAmountCents: 1, posAmountCents: 0, posRefundedAmountCents: 0, posNetAmountCents: 0, totalNetAmountCents: 1 }, { month: "2026-12", amountCents: 9, refundedAmountCents: 0, netAmountCents: 9, posAmountCents: 0, posRefundedAmountCents: 0, posNetAmountCents: 0, totalNetAmountCents: 9 }] }
    );
    expect((await financeRouter.createCaller(context).charges.receivedByOrigin()).currentMonth).toMatchObject({ month: "2026-11", totalNetAmountCents: 1 });
  });
});
