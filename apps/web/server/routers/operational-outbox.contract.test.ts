import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "../routers";
import { tenantOutboxHealth } from "./operational";

const admin = { req: { headers: {}, cookies: {} }, res: {}, user: { token: "trusted-token", validated: true, role: "ADMIN" } } as any;
const at = "2026-12-04T12:00:00.000Z";
const valid = {
  generatedAt: at,
  period: { from: "2026-11-27T12:00:00.000Z", to: at },
  filters: { eventType: null, status: "FAILED" as const },
  thresholds: { lockTimeoutMs: 60000, delayAlertMs: 300000, maxAttempts: 8 },
  totals: { PENDING: 1, RETRY: 1, PROCESSING: 2, PROCESSED: 2, FAILED: 1 },
  stalled: 1, delayed: 1, retried: 5, maxAttempts: 8,
  oldestPendingAvailableAt: at, maxDelayMs: 1800000,
  lastProcessed: { at, eventType: "CHARGE_CREATED" },
  byType: [{ eventType: "CHARGE_CREATED", total: 6, failed: 1, pending: 4, processed: 1 }],
  events: {
    page: 1, pages: 1, total: 1,
    items: [{
      id: "e1", eventType: "CHARGE_CREATED", aggregateType: "Charge", status: "FAILED" as const, attempts: 8,
      createdAt: at, availableAt: at, lockedAt: null, processedAt: null, condition: null, error: "Authorization=<redacted>",
    }],
  },
  readOnly: true as const,
  reprocessing: "Este painel não reenvia eventos.",
};

afterEach(() => vi.restoreAllMocks());

describe("operations.tenantOutbox contract (ECOM-21)", () => {
  it("forwards only validated filters to the tenant endpoint, never an orgId", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ success: true, data: valid }), { status: 200 }));
    await expect(appRouter.createCaller(admin).operations.tenantOutbox({ status: "FAILED", eventType: "CHARGE_CREATED", page: 2 })).resolves.toEqual(valid);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toMatch(/\/v1\/operations\/outbox\?eventType=CHARGE_CREATED&status=FAILED&page=2$/);
    await expect((appRouter.createCaller(admin).operations.tenantOutbox as any)({ orgId: "other" })).rejects.toThrow();
  });

  it.each([
    ["unknown status", { status: "DELETED" }],
    ["injection in type", { eventType: "x'; drop" }],
    ["non-ISO date", { from: "ontem" }],
    ["page zero", { page: 0 }],
  ])("rejects %s before calling the API", async (_label, input) => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    await expect((appRouter.createCaller(admin).operations.tenantOutbox as any)(input)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is restricted to administrators", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const staff = { ...admin, user: { ...admin.user, role: "STAFF" } };
    await expect(appRouter.createCaller(staff).operations.tenantOutbox()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["payload", (c: any) => { c.events.items[0].payload = { email: "a@b.c" }; }],
    ["idempotencyKey", (c: any) => { c.events.items[0].idempotencyKey = "k"; }],
    ["lockedBy", (c: any) => { c.events.items[0].lockedBy = "worker"; }],
    ["orgId", (c: any) => { c.orgId = "other"; }],
    ["readOnly false", (c: any) => { c.readOnly = false; }],
  ])("rejects a response carrying %s", (_label, mutate) => {
    const copy = structuredClone(valid);
    mutate(copy);
    expect(() => tenantOutboxHealth.parse(copy)).toThrow();
  });
});
