import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_CHANGED_MESSAGE, SESSION_VIEW_HEADER } from "@shared/session-view";
import { createBffApp } from "./app";
import { sessionViewOf } from "./sessionView";

/** Troca real de cookie entre a abertura da tela e o pedido, com o aplicativo inteiro e a API substituída. */
describe("sessão da tela conferida no próprio pedido", () => {
  const A = "cookie-da-ana", B = "cookie-da-bia"; const nativeFetch = globalThis.fetch;
  const people: Record<string, unknown> = { [A]: { id: "ana", orgId: "org-a", role: "ADMIN" }, [B]: { id: "bia", orgId: "org-b", role: "ADMIN" } };
  let server: Server, base: string, writes: Array<{ token: string; path: string }>;
  beforeEach(async () => {
    writes = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "", path = new URL(url).pathname;
      if (path.endsWith("/me")) return people[token] ? Response.json({ data: { user: people[token] } }) : new Response("{}", { status: 401 });
      writes.push({ token, path }); return Response.json({ timezone: "UTC", currency: "BRL" });
    }));
    await new Promise<void>(done => { server = createBffApp().listen(0, "127.0.0.1", () => done()); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(async () => { vi.unstubAllGlobals(); await new Promise(done => server.close(done)); });
  const call = async (path: string, cookie: string | null, view?: string, method = "GET") => {
    const answer = await nativeFetch(`${base}/api/trpc/${path}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie: `nexo_token=${cookie}` } : {}), ...(view ? { [SESSION_VIEW_HEADER]: view } : {}) }, ...(method === "POST" ? { body: "{}" } : {}) });
    return { status: answer.status, body: await answer.json() as any };
  };

  it("a identidade da tela não revela o cookie e muda a cada sessão", async () => {
    const me = await call("session.me", A); expect(me.body.result.data.json.sessionView).toBe(sessionViewOf(A));
    expect(JSON.stringify(me.body)).not.toContain(A); expect(sessionViewOf(A)).not.toBe(sessionViewOf(B)); expect(sessionViewOf(A)).toMatch(/^[a-f0-9]{32}$/);
  });
  it("leitura e gravação da tela da Ana com o cookie da Bia são recusadas antes de chegar à API", async () => {
    for (const [path, method] of [["settings.displayPreferences", "GET"], ["auth.revokeAllSessions", "POST"], ["session.logout", "POST"]] as const) {
      const refused = await call(path, B, sessionViewOf(A), method); expect(refused.status).toBe(412); expect(refused.body.error.json.message).toBe(SESSION_CHANGED_MESSAGE);
    }
    expect(writes).toEqual([]);
  });
  it("aba que ainda não confirmou quem está conectado não lê nem grava", async () => {
    expect((await call("settings.displayPreferences", B, "pending")).status).toBe(412); expect(writes).toEqual([]);
  });
  it("sessão certa segue funcionando, e o cabeçalho nunca autoriza sozinho", async () => {
    expect((await call("settings.displayPreferences", A, sessionViewOf(A))).status).toBe(200); expect(writes.map(w => w.token)).toEqual([A]);
    expect((await call("settings.displayPreferences", null, sessionViewOf(A))).status).toBe(401); expect((await call("settings.displayPreferences", "forjado", sessionViewOf("forjado"))).status).toBe(401);
  });
  it("descobrir a sessão atual continua possível para a aba antiga; página antiga sem o cabeçalho não quebra", async () => {
    expect((await call("session.me", B, sessionViewOf(A))).body.result.data.json.sessionView).toBe(sessionViewOf(B));
    expect((await call("settings.displayPreferences", B)).status).toBe(200);
  });
  it("o canal de avisos também é recusado para a tela de outra sessão", async () => {
    const open = (view: string) => nativeFetch(`${base}/api/notifications/stream`, { headers: { cookie: `nexo_token=${B}`, [SESSION_VIEW_HEADER]: view } });
    expect((await open(sessionViewOf(A))).status).toBe(412); expect(writes).toEqual([]); expect((await open(sessionViewOf(B))).status).not.toBe(412);
  });
});
