import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { REQUIRED_API_ROUTE, waitForApiVersion } from "./apiVersionGate";

type Status = "ready" | "old" | "unreachable";
/** Relógio próprio: cada espera avança o tempo sem parar o teste. */
function gate(statusAt: (ms: number) => Status) {
  let time = 0;
  const logs: string[] = [];
  const result = waitForApiVersion("http://api/v1", {
    check: async () => statusAt(time), now: () => time, sleep: async ms => { time += ms; }, log: message => { logs.push(message); },
  });
  return { result, logs };
}

describe("publicação da Web antes da API", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve())));

  it("abre na hora quando a API já é a nova", async () => {
    expect(await gate(() => "ready").result).toEqual({ status: "ready", waitedMs: 0 });
  });

  it("espera a API anterior ser trocada e avisa uma vez só", async () => {
    const { result, logs } = gate(ms => (ms < 40_000 ? "old" : ms < 44_000 ? "unreachable" : "ready"));
    expect(await result).toEqual({ status: "ready", waitedMs: 44_000 });
    expect(logs).toHaveLength(1);
  });

  it("passa do healthcheck de 300 s se a API não vier, para a Web anterior continuar no ar", async () => {
    const { status, waitedMs } = await gate(() => "old").result;
    expect(status).toBe("old");
    expect(waitedMs).toBeGreaterThan(300_000);
  });

  it("não prende a Web quando a API está fora do ar", async () => {
    expect(await gate(() => "unreachable").result).toEqual({ status: "unreachable", waitedMs: 30_000 });
  });

  it("reconhece pela resposta real: 404 é a API anterior, 401 é a nova; nenhuma credencial é enviada", async () => {
    const seen: Array<{ url?: string; authorization?: string }> = [];
    server = createServer((request, response) => {
      seen.push({ url: request.url, authorization: request.headers.authorization });
      response.writeHead(seen.length < 3 ? 404 : 401).end("{}");
    });
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const { status } = await waitForApiVersion(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, { sleep: async () => {}, log: () => {} });
    expect(status).toBe("ready");
    expect(seen).toEqual(Array(3).fill({ url: `/v1${REQUIRED_API_ROUTE}`, authorization: undefined }));
  });

  it("exige uma rota que existe na API deste mesmo código", () => {
    const api = readFileSync(new URL("../../../api/src/commerce/stock-overview.ts", import.meta.url), "utf8");
    expect(REQUIRED_API_ROUTE).toBe("/commerce/stock/movements");
    expect(api).toContain('@Controller("commerce/stock")');
    expect(api).toContain('@Get("movements")');
  });

  it("vale só para o servidor publicado e acontece antes de abrir a porta", () => {
    const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(index).toContain('if (process.env.NODE_ENV === "production")');
    expect(index.indexOf("await waitForApiVersion(")).toBeGreaterThan(-1);
    expect(index.indexOf("await waitForApiVersion(")).toBeLessThan(index.indexOf("server.listen("));
  });
});
