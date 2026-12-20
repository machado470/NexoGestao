import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";

// MOD-06a: leitura dos direitos comerciais efetivos pelo BFF.
const context = { req: { headers: { cookie: "nexo_token=trusted" }, cookies: { nexo_token: "trusted" } }, res: { cookie: vi.fn(), clearCookie: vi.fn() }, user: { token: "trusted", validated: true, organizationId: "20000000-0000-4000-8000-000000000001" } } as any;
const payload = {
  enforcement: { active: false, mode: "inactive" },
  policy: { key: "LEGACY_FULL_ACCESS", migrationKey: "MOD-02b/2026-12-07" },
  subscription: { admission: { allowed: true } },
  plan: { code: "FREE", name: "Free", capabilities: { advanced_automation: false }, limits: { message_sends: 300 } },
  catalogVersion: "2026-12-07.modular-v2",
  modules: [{ id: "financeiro", name: "Financeiro", availability: "available", routes: ["/finance"], granted: true, roleAllowed: true, allowed: true }],
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
afterEach(() => vi.restoreAllMocks());

describe("billing.entitlements (MOD-06a)", () => {
  it("lê /commercial/entitlements da sessão e devolve só o que a navegação usa", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: payload }));
    const result = await appRouter.createCaller(context).billing.entitlements();
    expect(vi.mocked(fetch).mock.calls[0][0]).toContain("/commercial/entitlements");
    expect(String(vi.mocked(fetch).mock.calls[0][0])).not.toMatch(/orgId=/);
    expect(result).toEqual({
      enforcement: { active: false, mode: "inactive" },
      policy: { key: "LEGACY_FULL_ACCESS" },
      catalogVersion: "2026-12-07.modular-v2",
      plan: { code: "FREE", name: "Free" },
      modules: payload.modules,
    });
  });

  it("não repassa campos inesperados (projeção ou composição interna)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: { ...payload, projectedLosses: ["financeiro"], modules: [{ ...payload.modules[0], projected: { granted: false } }] } }));
    const result = await appRouter.createCaller(context).billing.entitlements();
    expect(JSON.stringify(result)).not.toMatch(/projected/);
  });

  it("papel sem leitura (403 da API, como CONTRACTOR) recebe null: a navegação segue só o RBAC", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ message: "Forbidden" }, 403));
    await expect(appRouter.createCaller(context).billing.entitlements()).resolves.toBeNull();
  });

  it("outras falhas não viram dados: o cliente trata como indisponível", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ message: "boom" }, 500));
    await expect(appRouter.createCaller(context).billing.entitlements()).rejects.toBeTruthy();
    vi.mocked(fetch).mockResolvedValue(json({ ok: true, data: { ...payload, modules: [{ id: "x" }] } }));
    await expect(appRouter.createCaller(context).billing.entitlements()).rejects.toBeTruthy();
  });

  it("exige sessão", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    await expect(appRouter.createCaller({ ...context, user: null }).billing.entitlements()).rejects.toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  // Lote L (I-3): estado comercial da organização, de ponta a ponta.
  it("repassa o modo da organização; só enforce liga a tela", async () => {
    const cases = [
      [{ active: true, mode: "enforce" }, { active: true, mode: "enforce" }],
      [{ active: false, mode: "shadow" }, { active: false, mode: "shadow" }],
      [{ active: false, mode: "inactive" }, { active: false, mode: "inactive" }],
      // Incoerente: nunca liga fora de enforce.
      [{ active: true, mode: "shadow" }, { active: false, mode: "shadow" }],
      [{ active: true, mode: "inactive" }, { active: false, mode: "inactive" }],
    ] as const;
    for (const [enforcement, expected] of cases) {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: { ...payload, enforcement } }));
      expect((await appRouter.createCaller(context).billing.entitlements())?.enforcement).toEqual(expected);
      vi.restoreAllMocks();
    }
  });

  it("rollback da API (sem mode): vale inactive, como antes da I-3", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: { ...payload, enforcement: { active: false } } }));
    expect((await appRouter.createCaller(context).billing.entitlements())?.enforcement).toEqual({ active: false, mode: "inactive" });
  });

  it("modo desconhecido não vira dado: o cliente trata como indisponível (falha aberta)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ ok: true, data: { ...payload, enforcement: { active: true, mode: "block_all" } } }));
    await expect(appRouter.createCaller(context).billing.entitlements()).rejects.toBeTruthy();
  });
});
