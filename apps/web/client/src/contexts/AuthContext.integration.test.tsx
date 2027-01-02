import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_VIEW_HEADER } from "@shared/session-view";

vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));

/**
 * O contexto de autenticação de verdade, com React, tRPC e React Query. Só a rede, o relógio e o documento são trocados:
 * o projeto não traz um navegador de teste, então o documento abaixo tem apenas o que o React usa para montar a árvore.
 */
class El extends EventTarget {
  nodeType = 1; childNodes: El[] = []; parentNode: El | null = null; attributes: Record<string, string> = {}; style: any = { setProperty() {} }; nodeValue = ""; open = false; namespaceURI = "http://www.w3.org/1999/xhtml";
  constructor(public tagName: string, public ownerDocument: any) { super(); this.nodeType = tagName === "#text" ? 3 : tagName === "#comment" ? 8 : 1; }
  get nodeName() { return this.tagName.toUpperCase(); } get localName() { return this.tagName; }
  get firstChild() { return this.childNodes[0] ?? null; } get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling(): El | null { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(c => c.textContent).join(""); }
  set textContent(v: string) { this.childNodes = []; if (v) this.appendChild(this.ownerDocument.createTextNode(v)); }
  setAttribute(k: string, v: string) { this.attributes[k] = String(v); } getAttribute(k: string) { return this.attributes[k] ?? null; } removeAttribute(k: string) { delete this.attributes[k]; } hasAttribute(k: string) { return k in this.attributes; }
  removeChild(c: El) { this.childNodes = this.childNodes.filter(x => x !== c); c.parentNode = null; return c; }
  appendChild(c: El) { c.parentNode?.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; }
  insertBefore(c: El, ref: El | null) { c.parentNode?.removeChild(c); const i = ref ? this.childNodes.indexOf(ref) : this.childNodes.length; this.childNodes.splice(i, 0, c); c.parentNode = this; return c; }
  contains(n: El | null): boolean { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  closest(selector: string) { const name = selector.slice(1, -1); let n: El | null = this; while (n && !n.hasAttribute(name)) n = n.parentNode; return n; }
  find(test: (e: El) => boolean): El | undefined { for (const c of this.childNodes) { if (c.nodeType === 1 && test(c)) return c; const inner = c.find(test); if (inner) return inner; } return undefined; }
  showModal() { this.open = true; } focus() {} getRootNode() { return this.ownerDocument; }
}
const storage = () => { const m = new Map<string, string>(); return { get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }; };

type Answer = { person?: string | null; status?: number; retryAfterSeconds?: number; network?: boolean };
describe("contexto de autenticação diante de falhas do servidor", () => {
  let win: any, doc: any, root: any, answer: Answer, asked: number, writes: Array<{ view: string | null }>, channel: EventTarget, api: any, redirected: string[];
  const text = () => doc.body.textContent as string;
  const button = (name: string) => doc.body.find((e: El) => e.getAttribute("data-session-action") === name) as El | undefined;
  /** O clique chega como no navegador: primeiro a quem escuta a janela na captura. */
  const click = async (name: string) => { const target = button(name)!, event = new Event("click"); Object.defineProperty(event, "target", { value: target }); win.dispatchEvent(event); await tick(0); };
  const tick = async (ms: number) => { const { act } = await import("react"); await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const announce = async (type: string) => { const event = new Event("message"); Object.assign(event, { data: { type, at: Date.now() } }); channel.dispatchEvent(event); await tick(0); };
  const person = (id: string) => ({ id, organizationId: `org-${id}`, role: "ADMIN", name: id, sessionView: `view-${id}` });

  beforeEach(async () => {
    vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(new Date("2027-01-02T12:00:00Z")); vi.spyOn(Math, "random").mockReturnValue(0); vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "info").mockImplementation(() => {});
    answer = { person: "ana" }; asked = 0; writes = []; redirected = []; channel = new EventTarget();
    win = new EventTarget(); doc = new EventTarget();
    const location = { pathname: "/customers", search: "", hash: "", href: "http://app.test/customers", origin: "http://app.test", replace: (to: string) => redirected.push(to), assign: (to: string) => redirected.push(to) };
    const go = (_s: unknown, _t: string, to: string) => { location.pathname = new URL(to, location.origin).pathname; };
    Object.assign(doc, { nodeType: 9, visibilityState: "visible", activeElement: null, defaultView: win, createElement: (t: string) => new El(t, doc), createElementNS: (_: string, t: string) => new El(t, doc), createTextNode: (v: string) => Object.assign(new El("#text", doc), { nodeValue: v }), createComment: () => new El("#comment", doc) });
    doc.body = new El("body", doc); doc.documentElement = doc.body;
    Object.assign(win, { document: doc, location, history: { pushState: go, replaceState: go, state: null }, localStorage: storage(), sessionStorage: storage(), navigator: { onLine: true, userAgent: "teste" }, HTMLIFrameElement: class {}, getSelection: () => null, BroadcastChannel: undefined });
    win.window = win; win.BroadcastChannel = class { postMessage() {} close() {} addEventListener(t: string, f: any) { channel.addEventListener(t, f); } removeEventListener(t: string, f: any) { channel.removeEventListener(t, f); } };
    for (const [k, v] of Object.entries({ window: win, document: doc, location, history: win.history, localStorage: win.localStorage, sessionStorage: win.sessionStorage, navigator: win.navigator, BroadcastChannel: win.BroadcastChannel, HTMLElement: El, Element: El, Node: El, IS_REACT_ACT_ENVIRONMENT: true, addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) })) vi.stubGlobal(k, v);
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const paths = new URL(url).pathname.replace("/api/trpc/", "").split(","), view = new Headers(init.headers).get(SESSION_VIEW_HEADER);
      if (answer.network) throw new TypeError("Failed to fetch");
      const items = paths.map(path => {
        if (path === "session.me") { asked++; return answer.status ? { error: { json: { message: "x", code: -32000, data: { code: "X", httpStatus: answer.status, retryAfterSeconds: answer.retryAfterSeconds } } } } : { result: { data: { json: answer.person ? person(answer.person) : null } } }; }
        const allowed = answer.person != null && view === `view-${answer.person}`; if (allowed) writes.push({ view });
        return allowed ? { result: { data: { json: {} } } } : { error: { json: { message: "recusado", code: -32012, data: { httpStatus: 412 } } } };
      });
      return Response.json(items, { status: 200 });
    }));
    const { createElement: h, act, useState } = await import("react"), { createRoot } = await import("react-dom/client"), { QueryClientProvider } = await import("@tanstack/react-query");
    const { trpc, getQueryClient, getTrpcClient } = await import("@/lib/trpc"), { AuthProvider, useAuth } = await import("./AuthContext"); api = getTrpcClient();
    const Draft = () => { const { user } = useAuth(); const [draft] = useState(() => `rascunho de ${user?.id ?? "ninguém"}`); return h("p", null, user ? draft : "sem sessão"); };
    const Gate = () => { const { user } = useAuth(); return user ? h(Draft) : h("p", null, "sem sessão"); };
    const container = doc.createElement("div"); doc.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(h(trpc.Provider, { client: api, queryClient: getQueryClient() } as any, h(QueryClientProvider, { client: getQueryClient() }, h(AuthProvider, null, h(Gate))))); });
    await tick(50); expect(text()).toBe("rascunho de ana"); asked = 0;
  });
  afterEach(async () => { const { act } = await import("react"); await act(async () => root?.unmount()); vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  /** O envio é agrupado por um temporizador, e o relógio aqui só anda quando mandamos. */
  const save = async () => { const sent = api.customers.create.mutate({ name: "x" } as any).then(() => "gravou", () => "recusado"); await tick(50); return sent; };

  it("403 permanente: bloqueia, guarda o rascunho, para de perguntar e oferece saída com aviso de perda", async () => {
    answer = { status: 403 }; await announce("logout"); await tick(600_000);
    expect(asked).toBe(3); expect(text()).toContain("rascunho de ana"); expect(text()).toContain("não confirmou seu acesso"); expect(doc.body.find((e: El) => e.tagName === "dialog").getAttribute("class")).toContain("pointer-events-auto"); expect(await save()).toBe("recusado"); expect(writes).toEqual([]); expect(redirected).toEqual([]);
    await click("ask"); expect(text()).toContain("será perdido"); expect(redirected).toEqual([]); await click("back"); expect(text()).not.toContain("será perdido"); expect(text()).toContain("rascunho de ana");
    await click("ask"); await click("leave"); expect(redirected).toHaveLength(1); expect(redirected[0]).toMatch(/^\/login/);
  });
  it("403 que passa: a mesma pessoa volta com o rascunho, e nada é gravado sozinho", async () => {
    answer = { status: 403 }; await announce("logout"); await tick(600_000); answer = { person: "ana" }; await click("retry"); await tick(2_000);
    expect(text()).toBe("rascunho de ana"); expect(asked).toBe(4); expect(writes).toEqual([]); expect(await save()).toBe("gravou"); expect(writes).toEqual([{ view: "view-ana" }]);
  });
  it("outra pessoa entra durante a recusa: a aba recomeça como ela, sem o rascunho anterior", async () => {
    answer = { status: 403 }; await announce("logout"); await tick(600_000); answer = { person: "bia" }; await announce("login"); await tick(2_100);
    expect(text()).toContain("rascunho de bia"); expect(text()).not.toContain("rascunho de ana"); expect(writes).toEqual([]);
  });
  it("sessão encerrada de fato durante a recusa leva à entrada", async () => {
    answer = { status: 403 }; await announce("logout"); await tick(600_000); answer = { person: null }; await announce("logout"); await tick(2_100);
    expect(text()).toContain("sem sessão"); expect(writes).toEqual([]);
  });
  it.each([[{ status: 503 }], [{ status: 429, retryAfterSeconds: 20 }], [{ network: true }]])("falha %o não encerra nem libera a aba", async failure => {
    answer = failure; await announce("logout"); await tick(5_000); expect(text()).toContain("rascunho de ana"); expect(text()).toContain("Não foi possível confirmar"); expect(await save()).toBe("recusado");
    answer = { person: "ana" }; await tick(60_000); expect(text()).toBe("rascunho de ana"); expect(writes).toEqual([]); expect(redirected).toEqual([]);
  });
  it("anúncio falso com servidor bom não muda nada; verdadeiro leva à entrada", async () => {
    await announce("logout"); await tick(100); expect(text()).toBe("rascunho de ana"); expect(asked).toBe(1);
    answer = { person: null }; await announce("logout"); await tick(100); expect(redirected[0]).toMatch(/^\/login/);
  });
});
