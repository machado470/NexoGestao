import { TRPCClientError } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearReadGates, readGateLink } from "./read-gate";

const LIST = "dashboard.notificationCenter.list", RIGHTS = "billing.entitlements";
const failure = (httpStatus: number, retryAfterSeconds?: number) => TRPCClientError.from({ error: { message: "Espere", code: -32029, data: { code: "X", httpStatus, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) } } } as any);
let sent: string[], answer: (path: string) => unknown;
const call = (path: string, type = "query") => new Promise<any>(done => {
  const next = (op: any) => observable<any, any>(observer => { sent.push(op.path); const result = answer(op.path); if (result instanceof Promise) void result.then(e => observer.error(e)); else if (result instanceof Error) observer.error(result); else { observer.next({ result: { data: result } }); observer.complete(); } });
  (readGateLink as any)()({ op: { path, type }, next }).subscribe({ next: (value: any) => done(value.result.data), error: done });
});

describe("prazo do servidor por rota", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); sent = []; answer = () => "ok"; clearReadGates(); });
  afterEach(() => vi.useRealTimers());
  it("durante o prazo nenhuma origem gera chamada, e o tempo restante é informado", async () => {
    answer = () => failure(429, 60); await call(LIST); answer = () => "ok"; vi.setSystemTime(20_500);
    const refused = await call(LIST); expect(refused.data).toMatchObject({ httpStatus: 429, retryAfterSeconds: 40 }); expect(sent).toHaveLength(1);
    vi.setSystemTime(59_999); await call(LIST); expect(sent).toHaveLength(1); vi.setSystemTime(60_000); expect(await call(LIST)).toBe("ok"); expect(sent).toHaveLength(2);
  });
  it("503 com prazo também espera, sem virar 429; outras rotas seguem livres", async () => {
    answer = () => failure(503, 5); await call(LIST); answer = () => "ok";
    expect((await call(LIST)).data.httpStatus).toBe(503); expect(await call(RIGHTS)).toBe("ok");
  });
  it.each([[401, undefined], [403, undefined], [500, undefined]])("recusa %s sem prazo não cria espera", async status => {
    answer = () => failure(status); await call(LIST); answer = () => "ok"; expect(await call(LIST)).toBe("ok");
  });
  it("gravações e leituras fora da lista nunca são seguradas", async () => {
    answer = () => failure(429, 60); await call(LIST, "mutation"); await call("customers.list"); answer = () => "ok";
    expect(await call(LIST, "mutation")).toBe("ok"); expect(await call("customers.list")).toBe("ok");
  });
  it("trocar de sessão libera, e a recusa antiga que chega depois não segura a nova", async () => {
    let late!: (error: unknown) => void; answer = () => new Promise(done => { late = done; }); const pending = call(LIST);
    clearReadGates(); late(failure(429, 60)); await pending; answer = () => "ok"; expect(await call(LIST)).toBe("ok");
  });
});
