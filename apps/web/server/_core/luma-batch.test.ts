import { afterEach, describe, expect, it, vi } from "vitest";
import { runWithAbortSignal } from "./abortScope";
import { nexoFetch } from "./nexoClient";

/** P2.6-R1 — lote de leituras do motor da Luma no BFF (LUMA_BATCH_READS). */
describe("P2.6-R1 — lote de leituras da Luma no BFF", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  const ctx = { user: { token: "t" }, req: { headers: {} } };
  const inScope = <T>(run: () => Promise<T>) => runWithAbortSignal(new AbortController().signal, run);

  it("leituras disparadas juntas viram uma chamada; cada item volta com o próprio resultado ou erro", async () => {
    vi.stubEnv("LUMA_BATCH_READS", "true");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
      expect(String(input)).toContain("/luma/usage/native/batch");
      expect(JSON.parse(String(init?.body))).toEqual({ paths: ["/dashboard/metrics", "/finance/open-balances"] });
      return Response.json({ success: true, data: { results: [
        { status: 200, body: { success: true, data: { totalCustomers: 3 } } },
        { status: 403, body: { success: false, message: "Sem permissão", code: "FORBIDDEN" } },
      ] } });
    });
    const [ok, denied] = await inScope(() => Promise.allSettled([
      nexoFetch(ctx, "/dashboard/metrics", { method: "GET" }),
      nexoFetch(ctx, "/finance/open-balances", { method: "GET" }),
    ]));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ok).toEqual({ status: "fulfilled", value: { success: true, data: { totalCustomers: 3 } } });
    expect(denied.status).toBe("rejected");
    expect((denied as PromiseRejectedResult).reason.code).toBe("FORBIDDEN");
  });

  it("API sem a rota do lote (404): cada leitura é refeita separadamente", async () => {
    vi.stubEnv("LUMA_BATCH_READS", "true");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any) =>
      String(input).includes("/native/batch") ? new Response(JSON.stringify({ message: "Not Found" }), { status: 404 }) : Response.json({ success: true, data: { path: String(input) } }));
    const results = await inScope(() => Promise.all([
      nexoFetch(ctx, "/dashboard/metrics", { method: "GET" }),
      nexoFetch(ctx, "/appointments?summary=counts", { method: "GET" }),
    ]));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(results.map((r: any) => r.data.path.replace(/^.*\/v1|^.*:\d+/, ""))).toEqual(["/dashboard/metrics", "/appointments?summary=counts"]);
  });

  it("leitura isolada vai direto (lote só com 2 ou mais)", async () => {
    vi.stubEnv("LUMA_BATCH_READS", "true");
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ success: true, data: { ok: 1 } }));
    await inScope(() => nexoFetch(ctx, "/dashboard/metrics", { method: "GET" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/dashboard/metrics");
  });

  it("opção desligada, fora do escopo do motor, escrita ou rota fora da lista: sem lote", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ success: true, data: {} }));
    await inScope(() => nexoFetch(ctx, "/dashboard/metrics", { method: "GET" }));
    vi.stubEnv("LUMA_BATCH_READS", "true");
    await nexoFetch(ctx, "/dashboard/metrics", { method: "GET" });
    await inScope(() => nexoFetch(ctx, "/service-orders", { method: "GET" }));
    await inScope(() => nexoFetch(ctx, "/dashboard/metrics", { method: "POST", body: "{}" }));
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("/native/batch"))).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("mais de 8 leituras viram lotes de no máximo 8", async () => {
    vi.stubEnv("LUMA_BATCH_READS", "true");
    const sizes: number[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input: any, init?: any) => {
      const paths = JSON.parse(String(init?.body)).paths as string[];
      sizes.push(paths.length);
      return Response.json({ results: paths.map(() => ({ status: 200, body: { ok: true } })) });
    });
    await inScope(() => Promise.all(Array.from({ length: 10 }, () => nexoFetch(ctx, "/dashboard/metrics", { method: "GET" }))));
    expect(sizes).toEqual([8, 2]);
  });

  it("restante de 1 item depois de um lote cheio também vai direto", async () => {
    vi.stubEnv("LUMA_BATCH_READS", "true");
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
      calls.push(String(input));
      if (String(input).includes("/native/batch")) return Response.json({ results: JSON.parse(String(init?.body)).paths.map(() => ({ status: 200, body: {} })) });
      return Response.json({ success: true, data: {} });
    });
    await inScope(() => Promise.all(Array.from({ length: 9 }, () => nexoFetch(ctx, "/dashboard/metrics", { method: "GET" }))));
    expect(calls.filter((u) => u.includes("/native/batch"))).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });
});
