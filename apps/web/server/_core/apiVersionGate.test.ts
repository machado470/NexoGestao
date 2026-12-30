import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { REQUIRED_API_ROUTE, probeApi, waitForApiVersion, type Probe } from "./apiVersionGate";

class Exit extends Error {
  constructor(readonly code: number) { super(`exit ${code}`); }
}
/** Relógio próprio: cada espera avança o tempo sem parar o teste. */
async function gate(statusAt: (ms: number) => Probe) {
  let time = 0;
  const logs: string[] = [];
  const outcome = await waitForApiVersion("http://api/v1", {
    check: async () => statusAt(time), now: () => time, sleep: async ms => { time += ms; },
    log: message => { logs.push(message); }, exit: code => { throw new Exit(code); },
  }).catch((error: unknown) => {
    if (error instanceof Exit) return { exitCode: error.code };
    throw error;
  });
  return { outcome, logs, time };
}

describe("publicação da Web antes da API", () => {
  it("abre na hora quando a API já é a nova", async () => {
    expect((await gate(() => "ready")).outcome).toEqual({ status: "ready", waitedMs: 0 });
  });

  it("espera a API anterior ser trocada e avisa uma vez só", async () => {
    const { outcome, logs } = await gate(ms => (ms < 40_000 ? "old" : "ready"));
    expect(outcome).toEqual({ status: "ready", waitedMs: 40_000 });
    expect(logs).toHaveLength(1);
  });

  it("não abre durante uma queda depois de ver a API anterior, por mais longa que seja", async () => {
    // 120 s sem resposta: quatro vezes a espera de quem nunca viu a API.
    const { outcome } = await gate(ms => (ms < 10_000 ? "old" : ms < 130_000 ? "silent" : "ready"));
    expect(outcome).toEqual({ status: "ready", waitedMs: 130_000 });
    expect((await gate(ms => (ms < 10_000 ? "old" : "silent"))).outcome).toEqual({ exitCode: 1 });
    expect((await gate(ms => (ms === 20_000 ? "old" : "silent"))).outcome).toEqual({ exitCode: 1 });
  });

  it("encerra com erro no prazo máximo, depois do healthcheck de 300 s", async () => {
    for (const status of ["old", "unproven"] as const) {
      const { outcome, logs, time } = await gate(() => status);
      expect(outcome).toEqual({ exitCode: 1 });
      expect(time).toBeGreaterThan(300_000);
      expect(logs[logs.length - 1]).toContain("ERRO");
    }
  });

  it("não abre com resposta que não prova a rota, mesmo seguida de queda", async () => {
    expect((await gate(ms => (ms < 4_000 ? "unproven" : "silent"))).outcome).toEqual({ exitCode: 1 });
    expect((await gate(ms => (ms < 60_000 ? "unproven" : "ready"))).outcome).toEqual({ status: "ready", waitedMs: 60_000 });
  });

  it("só sobe sem a API quando nunca houve resposta", async () => {
    expect((await gate(() => "silent")).outcome).toEqual({ status: "silent", waitedMs: 30_000 });
  });
});

describe("sondagem da API", () => {
  let server: Server | undefined;
  afterEach(async () => {
    const current = server;
    server = undefined;
    if (current) await new Promise<void>(resolve => current.close(() => resolve()));
  });
  const seen: Array<{ url?: string; authorization?: string; cookie?: string }> = [];
  const listen = async (answer: (response: ServerResponse) => void) => {
    seen.length = 0;
    server = createServer((request, response) => {
      seen.push({ url: request.url, authorization: request.headers.authorization, cookie: request.headers.cookie });
      answer(response);
    });
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  };
  const path = `/v1${REQUIRED_API_ROUTE}`;
  const envelope = JSON.stringify({ success: false, error: "x", message: "x", code: null, data: null, path, requestId: null });
  const json = { "content-type": "application/json" };

  it("reconhece a API nova pelo 401 dela e a anterior pelo 404 dela, sem enviar credencial", async () => {
    expect(await probeApi(await listen(response => response.writeHead(401, json).end(envelope)))).toBe("ready");
    expect(seen).toEqual([{ url: path, authorization: undefined, cookie: undefined }]);
    server!.close();
    expect(await probeApi(await listen(response => response.writeHead(404, json).end(envelope)))).toBe("old");
  });

  it.each([200, 204, 302, 400, 403, 429, 500, 502, 503])("não aceita %i como prova, nem no formato da API", async status => {
    const url = await listen(response => response.writeHead(status, { ...json, location: "/" }).end(status === 204 ? undefined : envelope));
    expect(await probeApi(url)).toBe("unproven");
  });

  it.each([
    ["página de proxy", "<html>401</html>"],
    ["corpo vazio", ""],
    ["outro serviço", JSON.stringify({ error: "unauthorized" })],
    ["outro caminho", JSON.stringify({ success: false, path: "/v1/health" })],
    ["sucesso", JSON.stringify({ success: true, path })],
  ])("não aceita 401 ou 404 que não é da API: %s", async (_name, body) => {
    for (const status of [401, 404]) {
      expect(await probeApi(await listen(response => response.writeHead(status, json).end(body)))).toBe("unproven");
      server!.close();
    }
  });

  it("distingue a ausência de resposta", async () => {
    const url = await listen(response => response.destroy());
    expect(await probeApi(url)).toBe("silent");
  });
});

describe("ligação com o servidor e com a API", () => {
  it("vale só para o servidor publicado e acontece antes de abrir a porta", () => {
    const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(index).toContain('if (process.env.NODE_ENV === "production")');
    expect(index.indexOf("await waitForApiVersion(")).toBeGreaterThan(-1);
    expect(index.indexOf("await waitForApiVersion(")).toBeLessThan(index.indexOf("server.listen("));
  });

  it("usa a saída real do processo, com código de erro", () => {
    const source = readFileSync(new URL("./apiVersionGate.ts", import.meta.url), "utf8");
    expect(source).toContain("exit = process.exit as (code: number) => never");
  });

  it("exige uma rota que existe na API deste código, com o envelope que a sondagem confere", () => {
    const api = (path: string) => readFileSync(new URL(`../../../api/src/${path}`, import.meta.url), "utf8");
    const indicators = api("commerce/sales-indicators.ts");
    expect(REQUIRED_API_ROUTE).toBe("/commerce/sales-indicators");
    expect(indicators).toContain('@Controller("commerce/sales-indicators")');
    expect(indicators).toContain("@Get() summary(");
    const filter = api("common/http/api-exception.filter.ts");
    expect(filter).toContain("success: false,");
    expect(filter).toContain("path: req?.originalUrl ?? req?.url ?? null,");
  });
});
