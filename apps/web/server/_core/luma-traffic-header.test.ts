import { afterEach, describe, expect, it, vi } from "vitest";
import { runWithAbortSignal } from "./abortScope";
import { nexoFetch } from "./nexoClient";

describe("P2.5-B — marca do tráfego da Luma nas leituras do BFF", () => {
  afterEach(() => vi.restoreAllMocks());
  const ctx = { user: { token: "t" }, req: { headers: {} } };
  const headersOf = (call: unknown[]) => new Headers((call[1] as RequestInit).headers as HeadersInit);

  it("só leituras feitas dentro do escopo do motor levam x-luma-traffic", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true, data: {} }));
    await nexoFetch(ctx, "/dashboard/metrics", { method: "GET" });
    await runWithAbortSignal(new AbortController().signal, () => nexoFetch(ctx, "/dashboard/metrics", { method: "GET" }));
    expect(headersOf(fetchMock.mock.calls[0]).get("x-luma-traffic")).toBeNull();
    expect(headersOf(fetchMock.mock.calls[1]).get("x-luma-traffic")).toBe("1");
  });
});
