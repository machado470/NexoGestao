import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_OUTDATED_MESSAGE, SESSION_CHANGED_MESSAGE, SESSION_VIEW_HEADER } from "@shared/session-view";
import { appRouter } from "../routers";
import { createBffApp } from "./app";
import { sessionViewOf } from "./sessionView";

/** Não usam a sessão do navegador: entrada, cadastro, recuperação, vitrine de planos e páginas abertas por link próprio. */
const PUBLIC = ["session.me", "system.health", "billing.plans", "billing.catalog", "auth.login", "auth.register", "auth.forgotPassword", "auth.resetPassword", "auth.acceptInvite", "auth.establishSession",
  "auth.verifyEmail", "auth.resendEmailVerification", "serviceAcceptance.view", "serviceAcceptance.respond", "serviceQuotes.view", "serviceQuotes.respond"].flatMap(path => path.startsWith("auth.") ? [path, `nexo.${path}`] : [path]);

/** Troca real de cookie entre a abertura da tela e o pedido, com o aplicativo inteiro e a API substituída. */
describe("sessão da tela conferida no próprio pedido", () => {
  const A = "cookie-da-ana", B = "cookie-da-bia"; const nativeFetch = globalThis.fetch;
  const people: Record<string, unknown> = { [A]: { id: "ana", orgId: "org-a", role: "ADMIN" }, [B]: { id: "bia", orgId: "org-b", role: "ADMIN" } };
  let server: Server, base: string, writes: Array<{ token: string; path: string }>;
  beforeEach(async () => {
    writes = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
      const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "", path = new URL(url).pathname;
      const busy = /^ocupado-(429|503)$/.exec(token); if (busy) return new Response("{}", { status: Number(busy[1]), headers: { "retry-after": "7" } });
      if (path.endsWith("/me")) return people[token] ? Response.json({ data: { user: people[token] } }) : new Response("{}", { status: 401 });
      writes.push({ token, path }); return Response.json({ timezone: "UTC", currency: "BRL" });
    }));
    await new Promise<void>(done => { server = createBffApp().listen(0, "127.0.0.1", () => done()); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(async () => { vi.unstubAllGlobals(); await new Promise(done => server.close(done)); });
  const call = async (path: string, cookie: string | null, view?: string, method = "GET") => {
    const answer = await nativeFetch(`${base}/api/trpc/${path}`, { method, headers: { "content-type": "application/json", ...(cookie ? { cookie: `nexo_token=${cookie}` } : {}), ...(view ? { [SESSION_VIEW_HEADER]: view } : {}) }, ...(method === "POST" ? { body: "{}" } : {}) });
    return { status: answer.status, body: await answer.json() as any, cookies: answer.headers.getSetCookie(), retryAfter: answer.headers.get("retry-after") };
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
  it("descobrir a sessão atual continua possível sem marca e com a marca de outra sessão", async () => {
    for (const view of [undefined, "pending", "???", sessionViewOf(A)]) expect((await call("session.me", B, view)).body.result.data.json.sessionView).toBe(sessionViewOf(B));
  });
  it("página anterior a esta versão, sem marca, não lê, não grava, não sai e recebe o pedido para recarregar", async () => {
    for (const [path, method] of [["settings.displayPreferences", "GET"], ["auth.revokeAllSessions", "POST"], ["session.logout", "POST"]] as const) {
      const refused = await call(path, B, undefined, method);
      expect(refused.status).toBe(412); expect(refused.body.error.json.message).toBe(PAGE_OUTDATED_MESSAGE); expect(refused.cookies).toEqual([]);
    }
    expect(writes).toEqual([]);
  });
  it("marca malformada, em maiúsculas, cortada ou repetida é recusada", async () => {
    const mark = sessionViewOf(A);
    for (const view of [" ", "x", mark.toUpperCase(), mark.slice(0, 31), `${mark}0`, `${mark}, ${mark}`, "undefined"]) expect((await call("settings.displayPreferences", A, view)).status, view).toBe(412);
    expect(writes).toEqual([]);
  });
  it("sem login nada muda: 401 nas rotas protegidas, e sair continua possível", async () => {
    for (const view of [undefined, "pending"]) expect((await call("settings.displayPreferences", null, view)).status).toBe(401);
    expect((await call("session.me", null)).body.result.data.json).toBeNull(); expect((await call("session.logout", null, undefined, "POST")).status).toBe(200);
  });
  it("lote misto: só a descoberta da sessão responde; nenhum outro item chega à API", async () => {
    const batch = (view?: string) => nativeFetch(`${base}/api/trpc/session.me,settings.displayPreferences,billing.entitlements?batch=1&input=%7B%7D`, { headers: { cookie: `nexo_token=${B}`, ...(view ? { [SESSION_VIEW_HEADER]: view } : {}) } });
    for (const view of [undefined, sessionViewOf(A)]) {
      const items = await (await batch(view)).json() as any[];
      expect(items[0].result.data.json.id).toBe("bia"); expect(items.slice(1).map(item => item.error.json.data.httpStatus)).toEqual([412, 412]);
    }
    expect(writes).toEqual([]);
  });
  it.each([429, 503])("conferir a sessão com a API em %i leva a espera até a aba, sem dizer que ninguém está conectado", async status => {
    const me = await call("session.me", `ocupado-${status}`);
    expect(me.status).toBe(status); expect(me.retryAfter).toBe("7"); expect(me.body.error.json.data.retryAfterSeconds).toBe(7); expect(me.cookies).toEqual([]);
  });
  it("toda rota protegida exige a marca; só estas respondem sem ela", async () => {
    const procedures = (appRouter as any)._def.procedures as Record<string, { _def: { type: string } }>, open: string[] = [];
    for (const [path, procedure] of Object.entries(procedures)) {
      if (PUBLIC.includes(path)) continue;
      if ((await call(path, B, undefined, procedure._def.type === "mutation" ? "POST" : "GET")).status !== 412) open.push(path);
    }
    expect(open).toEqual([]); expect(writes).toEqual([]); expect(Object.keys(procedures).length).toBeGreaterThan(300);
    expect(PUBLIC.filter(path => !procedures[path])).toEqual([]);
  }, 60_000);
  it("o canal de avisos também é recusado para a tela de outra sessão", async () => {
    const open = (view?: string) => nativeFetch(`${base}/api/notifications/stream`, { headers: { cookie: `nexo_token=${B}`, ...(view ? { [SESSION_VIEW_HEADER]: view } : {}) } });
    for (const view of [sessionViewOf(A), undefined, "pending", "x"]) expect((await open(view)).status).toBe(412); expect(writes).toEqual([]); expect((await open(sessionViewOf(B))).status).not.toBe(412);
  });
});
