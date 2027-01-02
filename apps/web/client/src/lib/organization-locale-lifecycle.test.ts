import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { applySavedLocale, confirmedLocale, confirmTimezone, discardOtherLocales, organizationLocaleKey, readLocale, reprojectDraft, untilNextDay } from "./organization-locale-state";

const SP = { timezone: "America/Sao_Paulo", currency: "BRL" }, TOKYO = { timezone: "Asia/Tokyo", currency: "USD" };
const refusal = (httpStatus: number) => Object.assign(new Error("recusa"), { data: { httpStatus } });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const view = (client: QueryClient, scope: string, fetcher: () => Promise<typeof SP>) => {
  const observer = new QueryObserver(client, { queryKey: organizationLocaleKey(scope), queryFn: () => readLocale(client, scope, fetcher), retry: false });
  const stop = observer.subscribe(() => undefined);
  return { stop, state: () => confirmedLocale(observer.getCurrentResult()), again: () => observer.refetch() };
};

describe("gravação de fuso e moeda", () => {
  it("só altera a sessão que gravou", async () => {
    const client = new QueryClient(); client.setQueryData(organizationLocaleKey("ana:a:1"), SP); client.setQueryData(organizationLocaleKey("bia:b:1"), SP);
    await applySavedLocale(client, { saved: "ana:a:1", current: "ana:a:1" }, TOKYO);
    expect(client.getQueryData(organizationLocaleKey("ana:a:1"))).toEqual(TOKYO); expect(client.getQueryData(organizationLocaleKey("bia:b:1"))).toEqual(SP); client.clear();
  });
  it.each(["bia:b:1", "ana:a:2", undefined])("resposta que chega depois da troca para %s é descartada", async current => {
    const client = new QueryClient(); if (current) client.setQueryData(organizationLocaleKey(current), SP);
    expect(await applySavedLocale(client, { saved: "ana:a:1", current }, TOKYO)).toBe(false);
    expect(client.getQueryData(organizationLocaleKey("ana:a:1"))).toBeUndefined(); if (current) expect(client.getQueryData(organizationLocaleKey(current))).toEqual(SP); client.clear();
  });
  it("leitura antiga que chega depois da gravação não desfaz o valor novo", async () => {
    const client = new QueryClient(), late = deferred<typeof SP>(); let answer = async () => SP;
    const screen = view(client, "ana:a:1", () => answer()); await screen.again();
    answer = () => late.promise; void screen.again(); answer = async () => TOKYO;
    await applySavedLocale(client, { saved: "ana:a:1", current: "ana:a:1" }, TOKYO);
    late.resolve(SP); await late.promise; await new Promise(done => setTimeout(done, 5));
    expect(screen.state()).toEqual({ ...TOKYO, ready: true, stale: false }); screen.stop(); client.clear();
  });
});

describe("ciclo de vida do valor confirmado", () => {
  it.each([[401, 429], [401, 503], [403, 429], [403, 503]])("depois de %s, uma falha %s não traz o valor de volta", async (denied, transient) => {
    const client = new QueryClient(); let answer: () => Promise<typeof SP> = async () => SP;
    const screen = view(client, "ana:a:1", () => answer()); await screen.again(); expect(screen.state().ready).toBe(true);
    answer = async () => { throw refusal(denied); }; await screen.again(); expect(client.getQueryData(organizationLocaleKey("ana:a:1"))).toBeUndefined();
    answer = async () => { throw refusal(transient); }; await screen.again(); expect(screen.state()).toEqual({ ready: false, stale: false }); screen.stop(); client.clear();
  });
  it("trocar de sessão apaga o valor e a leitura em andamento dos outros escopos", async () => {
    const client = new QueryClient(), late = deferred<typeof SP>();
    client.setQueryData(organizationLocaleKey("ana:a:1"), SP);
    void client.fetchQuery({ queryKey: organizationLocaleKey("ana:b:1"), queryFn: () => late.promise }).catch(() => undefined);
    client.setQueryData(organizationLocaleKey("ana:a:2"), TOKYO); discardOtherLocales(client, "ana:a:2");
    late.resolve(SP); await late.promise; await new Promise(done => setTimeout(done, 5));
    expect(client.getQueryData(organizationLocaleKey("ana:a:1"))).toBeUndefined(); expect(client.getQueryData(organizationLocaleKey("ana:b:1"))).toBeUndefined();
    expect(client.getQueryData(organizationLocaleKey("ana:a:2"))).toEqual(TOKYO);
    discardOtherLocales(client, undefined); expect(client.getQueryData(organizationLocaleKey("ana:a:2"))).toBeUndefined(); client.clear();
  });
});

describe("reconfirmar antes de gravar datas", () => {
  const ask = (client: QueryClient, fetcher: () => Promise<typeof SP>, over = {}) => confirmTimezone(client, { scope: "ana:a:1", isCurrent: () => true, fetcher, draft: SP.timezone, shown: SP.timezone, ...over });
  it("fuso igual libera e usa leitura nova, não o valor guardado", async () => {
    const client = new QueryClient(); client.setQueryData(organizationLocaleKey("ana:a:1"), SP); const fetcher = vi.fn(async () => SP);
    await expect(ask(client, fetcher)).resolves.toBe(SP.timezone); expect(fetcher).toHaveBeenCalledTimes(1); client.clear();
  });
  it("fuso alterado bloqueia, mostra o novo e pede conferência", async () => {
    const client = new QueryClient(); client.setQueryData(organizationLocaleKey("ana:a:1"), SP);
    await expect(ask(client, async () => TOKYO)).rejects.toThrow("Asia/Tokyo"); expect(client.getQueryData(organizationLocaleKey("ana:a:1"))).toEqual(TOKYO); client.clear();
  });
  it("rascunho começado em outro fuso pede conferência mesmo que a tela já mostre o novo", async () => {
    const client = new QueryClient(); await expect(ask(client, async () => TOKYO, { shown: TOKYO.timezone })).rejects.toThrow("mudou"); client.clear();
  });
  it.each([429, 503])("falha %s bloqueia a gravação sem apagar o que é exibido", async status => {
    const client = new QueryClient(); client.setQueryData(organizationLocaleKey("ana:a:1"), SP);
    await expect(ask(client, async () => { throw refusal(status); })).rejects.toThrow("Nada foi salvo"); expect(client.getQueryData(organizationLocaleKey("ana:a:1"))).toEqual(SP); client.clear();
  });
  it("sessão trocada durante a conferência ou ausente bloqueia", async () => {
    const client = new QueryClient(); await expect(ask(client, async () => SP, { isCurrent: () => false })).rejects.toThrow("Nada foi salvo");
    await expect(ask(client, async () => SP, { scope: undefined })).rejects.toThrow("Nada foi salvo"); client.clear();
  });
});

describe("rascunho e virada do dia", () => {
  const old = { date: "2027-01-05", time: "09:00", notes: "" }, projected = { date: "2027-01-05", time: "21:00", notes: "" };
  it("horário não editado acompanha o fuso novo; observação digitada fica", () => expect(reprojectDraft({ ...old, notes: "portão" }, old, projected)).toEqual({ ...projected, notes: "portão" }));
  it("horário digitado não muda", () => expect(reprojectDraft({ ...old, time: "10:30" }, old, projected)).toEqual({ ...old, time: "10:30" }));
  it("espera até a meia-noite da empresa, não a do aparelho", () => {
    expect(untilNextDay("America/Sao_Paulo", new Date("2027-01-02T02:59:00Z"))).toBe(60_000);
    expect(untilNextDay("Asia/Tokyo", new Date("2027-01-02T02:59:00Z"))).toBe((12 * 60 + 1) * 60_000);
  });
});
