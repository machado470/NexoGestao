import { beforeEach, describe, expect, it, vi } from "vitest";
import { authRouter } from "./routers/auth";
import { authedGet } from "./_core/nexoTransport";
vi.mock("./_core/nexoTransport", () => ({ authedFetch: vi.fn(), authedGet: vi.fn(), authedPost: vi.fn() }));

const session = {
  id: "0ea2f508-23c7-4cdd-89f0-abc000000001",
  deviceLabel: "Chrome no Windows",
  createdAt: "2026-12-31T12:00:00.000Z",
  lastSeenAt: "2026-12-31T12:00:00.000Z",
  expiresAt: "2027-01-07T12:00:00.000Z",
  current: true,
};
const legacy = { sessions: [session], currentTracked: true };
const list = () =>
  authRouter.createCaller({ user: { token: "session", validated: true, role: "STAFF" }, req: { headers: {} } } as any).sessions();

/** API e web são publicadas em momentos diferentes. O par "API nova × BFF anterior" é provado na suíte da API. */
describe("open sessions across API versions (CFG-01)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks the current API whether there are more", async () => {
    vi.mocked(authedGet).mockResolvedValue({ ...legacy, hasMore: true });
    await expect(list()).resolves.toEqual({ ...legacy, hasMore: true });
    expect(authedGet).toHaveBeenCalledWith(expect.anything(), "/auth/sessions", { include: "more" });
  });
  it("accepts the previous API without inventing that there are no more", async () => {
    vi.mocked(authedGet).mockResolvedValue(legacy);
    const result = await list();
    expect(result.sessions).toHaveLength(1);
    expect(result.hasMore).toBeUndefined();
  });
  it("still refuses a field it does not know, so nothing internal reaches the browser", async () => {
    vi.mocked(authedGet).mockResolvedValue({ ...legacy, sessions: [{ ...session, sessionVersion: 3 }] });
    await expect(list()).rejects.toThrow();
  });
});
