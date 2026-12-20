import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";

// MOD-07b: BFF da administração do catálogo comercial. O BFF não decide acesso: repassa a
// sessão e a API (PlatformAdminGuard) responde. Saídas estritas; entradas validadas antes da API.
const context = { req: { headers: { cookie: "nexo_token=trusted" }, cookies: { nexo_token: "trusted" } }, res: { cookie: vi.fn(), clearCookie: vi.fn() }, user: { token: "trusted", validated: true, organizationId: "20000000-0000-4000-8000-000000000001" } } as any;
const HASH = "a".repeat(64);
const summary = {
  version: "2026-12-07.modular-v2",
  status: "PUBLISHED",
  contentHash: HASH,
  effectiveFrom: "2026-12-07T12:00:00.000Z",
  effectiveUntil: null,
  publishedAt: "2026-12-07T12:00:00.000Z",
  retiredAt: null,
  notes: "Semente",
  createdAt: "2026-12-07T11:00:00.000Z",
  integrity: { ok: true },
};
const proposal = { ...summary, version: "2027-01-01.modular-v3", status: "PROPOSAL", contentHash: "b".repeat(64), effectiveFrom: null, publishedAt: null, integrity: { ok: false, error: "hash divergente" } };
const overview = {
  current: { version: summary.version, status: "published", source: "database", effectiveFrom: summary.effectiveFrom, versionId: "internal-id" },
  publishingEnabled: false,
  versions: [proposal, summary],
};
const definition = {
  version: summary.version, currency: "BRL", billingInterval: "month", trialDays: 14,
  core: { id: "core", name: "Nexo Core", description: "x", priceCents: 9900, includedUsers: 3, includes: ["/customers"] },
  modules: [{ id: "financeiro", name: "Financeiro", description: "x", priceCents: 4900, availability: "available", requires: [], includes: ["/finance"] }],
  addons: [{ id: "usuario_adicional", name: "Usuário adicional", unit: "usuário", billing: "recurring", priceCents: 1900, availability: "available" }],
  planComposition: [{ plan: "PRO", modules: ["financeiro"], validated: false }],
  users: { min: 1, max: 50 },
};
const detail = {
  ...summary,
  definition,
  priceRevisions: [{ itemKind: "CORE", itemKey: "core", amountCents: 9900, source: "CATALOG_VERSION", recordedAt: summary.createdAt }],
  comparedWith: { version: summary.version, status: "published", source: "database" },
  priceChanges: [],
};
const decided = { version: proposal.version, status: "PUBLISHED", effectiveFrom: "2027-01-01T03:00:00.000Z", effectiveUntil: null, publishedAt: "2026-12-08T15:00:00.000Z", retiredAt: null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const caller = (ctx = context) => appRouter.createCaller(ctx).commercialCatalogAdmin;
const url = (i = 0) => String(vi.mocked(fetch).mock.calls[i][0]);
const init = (i = 0) => vi.mocked(fetch).mock.calls[i][1] as RequestInit;
afterEach(() => vi.restoreAllMocks());

describe("commercialCatalogAdmin (MOD-07b)", () => {
  it("overview lê /admin/commercial/catalog com a sessão, sem orgId, e não repassa campos internos", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: overview }));
    const result = await caller().overview();
    expect(url()).toMatch(/\/admin\/commercial\/catalog$/);
    expect(url()).not.toMatch(/orgId=/);
    expect(init().method).toBe("GET");
    expect(result.publishingEnabled).toBe(false);
    expect(result.versions.map(v => v.version)).toEqual([proposal.version, summary.version]);
    expect(result.versions[0].integrity).toEqual({ ok: false, error: "hash divergente" });
    expect(JSON.stringify(result)).not.toMatch(/internal-id/);
  });

  it("detalhe da versão: só preços e disponibilidade da definição (sem composição D5 nem rotas)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: detail }));
    const result = await caller().version({ version: summary.version });
    expect(url()).toContain(`/admin/commercial/catalog/versions/${encodeURIComponent(summary.version)}`);
    expect(result.definition?.core.priceCents).toBe(9900);
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/planComposition|includes|requires|description/);
  });

  it("definição ilegível (integridade falhou) vira null em vez de quebrar a tela", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: { ...detail, definition: { broken: true }, priceChanges: null, integrity: { ok: false, error: "x" } } }));
    const result = await caller().version({ version: summary.version });
    expect(result.definition).toBeNull();
    expect(result.priceChanges).toBeNull();
  });

  it("histórico de preço por item", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: [{ amountCents: 9900, source: "CATALOG_VERSION", recordedAt: summary.createdAt, catalogVersion: { version: summary.version, status: "PUBLISHED", effectiveFrom: summary.effectiveFrom } }] }));
    const result = await caller().priceHistory({ itemKind: "MODULE", itemKey: "financeiro" });
    expect(url()).toContain("/admin/commercial/catalog/price-history/MODULE/financeiro");
    expect(result).toHaveLength(1);
  });

  it("publicar envia só hash, motivo normalizado e vigência; nunca orgId", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: decided }));
    await caller().publish({ version: proposal.version, contentHash: proposal.contentHash, reason: "  Nova versão   revisada pelo produto ", effectiveFrom: "2027-01-01T03:00:00.000Z" });
    expect(url()).toContain(`/versions/${encodeURIComponent(proposal.version)}/publish`);
    expect(init().method).toBe("POST");
    expect(JSON.parse(String(init().body))).toEqual({ contentHash: proposal.contentHash, reason: "Nova versão revisada pelo produto", effectiveFrom: "2027-01-01T03:00:00.000Z" });
  });

  it("retirar envia só hash e motivo", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: { ...decided, status: "RETIRED" } }));
    await caller().retire({ version: proposal.version, contentHash: proposal.contentHash, reason: "Proposta substituída" });
    expect(url()).toContain("/retire");
    expect(JSON.parse(String(init().body))).toEqual({ contentHash: proposal.contentHash, reason: "Proposta substituída" });
  });

  it("entradas inválidas são recusadas antes da API (motivo curto, hash, versão com caminho, data)", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const base = { version: proposal.version, contentHash: HASH, reason: "Motivo suficiente" };
    await expect(caller().retire({ ...base, reason: "   curto   " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().retire({ ...base, contentHash: "abc" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().retire({ ...base, version: "../../billing" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().version({ version: "x/../y" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().publish({ ...base, effectiveFrom: "amanhã" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().retire({ ...base, reason: "x".repeat(501) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().priceHistory({ itemKind: "MODULE", itemKey: "../x" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("autorização é da API: ADMIN de organização (403) recebe FORBIDDEN em leitura e decisão", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ statusCode: 403, message: "Acesso restrito à administração da plataforma" }, 403));
    await expect(caller().overview()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().version({ version: summary.version })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().priceHistory({ itemKind: "CORE", itemKey: "core" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller().retire({ version: proposal.version, contentHash: HASH, reason: "Motivo suficiente" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("publicação desativada (403), hash divergente (409) e vigência recusada (400) chegam com a mensagem da API", async () => {
    const input = { version: proposal.version, contentHash: HASH, reason: "Motivo suficiente", effectiveFrom: "2027-01-01T03:00:00.000Z" };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json({ message: "Publicação do catálogo comercial desativada neste ambiente." }, 403));
    await expect(caller().publish(input)).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("desativada") });
    vi.mocked(fetch).mockResolvedValueOnce(json({ message: "hash divergente" }, 409));
    await expect(caller().publish(input)).rejects.toMatchObject({ code: "CONFLICT" });
    vi.mocked(fetch).mockResolvedValueOnce(json({ message: "A vigência não pode começar no passado." }, 400));
    await expect(caller().publish(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("payload fora do contrato vira erro, não dados", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: { ...overview, publishingEnabled: "yes" } }));
    await expect(caller().overview()).rejects.toBeTruthy();
  });

  it("exige sessão: sem usuário não chama a API", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    await expect(caller({ ...context, user: null }).overview()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller({ ...context, user: null }).publish({ version: proposal.version, contentHash: HASH, reason: "Motivo suficiente", effectiveFrom: "2027-01-01T03:00:00.000Z" })).rejects.toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
