import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { confirmedLocale, organizationLocaleKey } from "./organization-locale-state";

const SP = { timezone: "America/Sao_Paulo", currency: "BRL" }, TOKYO = { timezone: "Asia/Tokyo", currency: "USD" };
const refusal = (httpStatus: number) => Object.assign(new Error("recusa"), { data: { httpStatus } });
const deferred = <T,>() => { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const read = (client: QueryClient, scope: string, queryFn: () => Promise<typeof SP>) => {
  const observer = new QueryObserver(client, { queryKey: organizationLocaleKey(scope), queryFn, retry: false });
  const stop = observer.subscribe(() => undefined);
  return { stop, state: () => confirmedLocale(observer.getCurrentResult()), again: () => observer.refetch() };
};

describe("fuso confirmado da empresa", () => {
  it.each([429, 503])("falha %s na releitura mantém o último confirmado e avisa que está desatualizado", async status => {
    let answer: () => Promise<typeof SP> = async () => SP; const client = new QueryClient();
    const view = read(client, "ana:a", () => answer()); await view.again();
    expect(view.state()).toEqual({ ...SP, ready: true, stale: false });
    answer = async () => { throw refusal(status); }; await view.again();
    expect(view.state()).toEqual({ ...SP, ready: true, stale: true });
    answer = async () => TOKYO; await view.again();
    expect(view.state()).toEqual({ ...TOKYO, ready: true, stale: false }); view.stop(); client.clear();
  });
  it.each([401, 403])("resposta %s apaga o valor", async status => {
    let answer: () => Promise<typeof SP> = async () => SP; const client = new QueryClient();
    const view = read(client, "ana:a", () => answer()); await view.again();
    answer = async () => { throw refusal(status); }; await view.again();
    expect(view.state()).toEqual({ ready: false, stale: false }); view.stop(); client.clear();
  });
  it("primeira leitura com falha não inventa fuso", async () => {
    const client = new QueryClient(); const view = read(client, "ana:a", async () => { throw refusal(429); }); await view.again();
    expect(view.state()).toEqual({ ready: false, stale: false }); view.stop(); client.clear();
  });
  it("resposta atrasada de outra conta ou empresa nunca aparece", async () => {
    const client = new QueryClient(); const late = deferred<typeof SP>();
    const first = read(client, "ana:a", () => late.promise);
    const second = read(client, "ana:b", async () => TOKYO); await second.again();
    first.stop(); late.resolve(SP); await late.promise; await Promise.resolve();
    expect(second.state()).toEqual({ ...TOKYO, ready: true, stale: false }); second.stop(); client.clear();
  });
  it("saída limpa: nova entrada começa sem valor, mesmo com resposta antiga chegando depois", async () => {
    const client = new QueryClient(); const late = deferred<typeof SP>();
    const old = read(client, "ana:a", () => late.promise); old.stop(); client.clear();
    const pending = deferred<typeof SP>(); const fresh = read(client, "ana:a", () => pending.promise);
    late.resolve(TOKYO); await late.promise; await Promise.resolve();
    expect(fresh.state()).toEqual({ ready: false, stale: false }); fresh.stop(); client.clear();
  });
});
