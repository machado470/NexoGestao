import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContext, fetchNexoMe } from "./_core/context";
import { adminProcedure, financeReaderProcedure, router } from "./_core/trpc";
import { appRouter } from "./routers";
import { sessionViewOf } from "./_core/sessionView";

function makeReq(token = "token-1") {
  return {
    headers: { cookie: `nexo_token=${token}`, "x-session-view": sessionViewOf(token) },
    cookies: { nexo_token: token },
  } as any;
}

function makeRes() {
  return {
    cookie: vi.fn(),
    clearCookie: vi.fn(),
  } as any;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("BFF validated session", () => {
  it("login/session bootstrap válido mantém usuário validado", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ user: { id: "u1", email: "admin@nexo.local", role: "ADMIN", organizationId: "org1" } }), { status: 200 }),
    );

    const ctx = await createContext({ req: makeReq(), res: makeRes() } as any);

    expect(ctx.user).toEqual(expect.objectContaining({
      token: "token-1",
      validated: true,
      id: "u1",
      organizationId: "org1",
    }));
  });

  it("/me com 401 não cria sessão token-only", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: "unauthorized" }), { status: 401 }),
    );

    const ctx = await createContext({ req: makeReq(), res: makeRes() } as any);

    expect(ctx.user).toBeNull();
  });

  it("/me indisponível não marca authenticated", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(Object.assign(new Error("fetch failed"), { code: "ECONNREFUSED" }));

    const ctx = await createContext({ req: makeReq(), res: makeRes() } as any);

    expect(ctx.user).toBeNull();
  });

  it("falha de conexão e cooldown não autorizam, não duplicam /me nem afetam outra sessão", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(Object.assign(new Error("fetch failed"), { code: "ECONNREFUSED" }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ user: { id: "other", organizationId: "org-b" } })));
    const read = vi.fn(() => "private");
    const guarded = router({ admin: adminProcedure.query(read), finance: financeReaderProcedure.query(read) });
    for (let i = 0; i < 2; i++) {
      const ctx = await createContext({ req: makeReq("offline"), res: makeRes() } as any);
      expect(ctx.user).toBeNull();
      const caller = guarded.createCaller(ctx);
      await expect(caller.admin()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      await expect(caller.finance()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
      await expect(appRouter.createCaller(ctx).luma.ask({ question: "Agenda" })).resolves.toMatchObject({
        status: "unavailable", sources: [],
      });
    }
    expect(read).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const other = await createContext({ req: makeReq("online"), res: makeRes() } as any);
    expect(other.user).toMatchObject({ id: "other", organizationId: "org-b", validated: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("payload inválido em /me não concede acesso nem vira sessão expirada", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("not JSON"));
    const ctx = await createContext({ req: makeReq("malformed"), res: makeRes() } as any);
    expect(ctx.user).toBeNull();
    await expect(appRouter.createCaller(ctx).session.me()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  });

  it("protectedProcedure bloqueia token presente sem sessão validada", async () => {
    const caller = appRouter.createCaller({
      req: makeReq(),
      res: makeRes(),
      user: null,
    } as any);

    await expect(caller.nexo.me()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("logout limpa cookies de sessão", async () => {
    const res = makeRes();
    const caller = appRouter.createCaller({
      req: makeReq(),
      res,
      user: null,
    } as any);

    await expect(caller.session.logout()).resolves.toEqual({ success: true });
    expect(res.clearCookie).toHaveBeenCalledWith("nexo_token", expect.any(Object));
    expect(res.clearCookie).toHaveBeenCalledWith("token", expect.any(Object));
    expect(res.clearCookie).toHaveBeenCalledWith("auth_token", expect.any(Object));
  });

  it("establishSession retorna falha explícita e remove cookie quando /me falha", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: "backend unavailable" }), { status: 503 }),
    );
    const res = makeRes();
    const caller = appRouter.createCaller({
      req: makeReq(),
      res,
      user: null,
    } as any);

    await expect(caller.nexo.auth.establishSession({ token: "token-1" })).resolves.toEqual({
      success: false,
      validated: false,
      validationStatus: "failed",
      me: null,
    });
    expect(res.clearCookie).toHaveBeenCalledWith("nexo_token", expect.any(Object));
  });
});


describe("onboarding routing in validated sessions", () => {
  beforeEach(() => vi.restoreAllMocks());
  it.each([true, false])("preserves the official onboarding flag %s", async requiresOnboarding => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: { data: {
      user: { id: "onboarding-user", role: "ADMIN", orgId: "onboarding-org" },
      requiresOnboarding,
    } } }), { status: 200 }));
    expect(await fetchNexoMe(makeReq(`onboarding-${requiresOnboarding}`))).toMatchObject({
      validated: true, requiresOnboarding,
      redirect: requiresOnboarding ? "/onboarding" : "/executive-dashboard",
    });
  });
});

describe("validação de sessão isolada da Luma", () => {
  const ask = { ...makeReq("same"), method: "POST", originalUrl: "/api/trpc/luma.ask?batch=1" };
  it("não mistura perfil completo e mínimo do mesmo token em requisições simultâneas", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
      const minimal = String(input).endsWith("/me?view=luma");
      const user = { id: "u", orgId: "o", role: "STAFF", ...(!minimal && { name: "Teste" }) };
      return Response.json({ data: { user } });
    });
    try {
      const [minimal, full] = await Promise.all([
        fetchNexoMe(ask), fetchNexoMe({ ...ask, originalUrl: "/api/trpc/luma.ask,auth.me?batch=1" }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(minimal).toMatchObject({ id: "u", organizationId: "o", role: "STAFF", validated: true });
      expect(minimal?.name).toBeUndefined();
      expect(full?.name).toBe("Teste");
    } finally {
      fetchMock.mockRestore();
    }
  });
  it.each([401, 503, 200])("não cria identidade com sessão inválida, indisponível ou incompleta (%s)", async status => {
    const mocked = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ user: { id: "u" } }, { status }));
    try {
      const ctx = await createContext({ req: ask, res: makeRes() } as any);
      expect(ctx.user).toBeNull();
      expect(ctx.sessionCheck).toBe(status === 401 ? "resolved" : "unavailable");
    } finally {
      mocked.mockRestore();
    }
  });
});

describe("entrada limitada da Luma", () => {
  it("recusa excesso sem autorizar e valida a sessão após a espera, sem atrasar o painel", async () => {
    vi.stubEnv("LUMA_CHAT_ENABLED", "true");
    vi.stubEnv("LUMA_INGRESS_ENABLED", "true");
    const ask = (token: string) => {
      const req = { ...makeReq(token), method: "POST", originalUrl: "/api/trpc/luma.ask" };
      req.headers["content-length"] = "120";
      return req;
    };
    const held = Array.from({length: 6}, () => new EventEmitter());
    const extra = new EventEmitter();
    // P2.4: a vaga da etapa A cobre só a validação da sessão. As seis primeiras validações ficam presas.
    const gates: Array<() => void> = [];
    let calls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      calls += 1;
      if (calls <= 6) await new Promise<void>(resolve => gates.push(resolve));
      return Response.json({ user: { id: "u", orgId: "o", role: "VIEWER" } });
    });
    const heldCtx = held.map((res, i) => createContext({ req: ask("held-" + i), res } as any));
    try {
      while (gates.length < 6) await new Promise(r => setTimeout(r, 1));
      const pending = createContext({ req: ask("wait"), res: extra } as any);
      const ctx = await createContext({ req: ask("wait"), res: new EventEmitter() } as any);
      expect(ctx.user).toBeNull();
      await expect(appRouter.createCaller(ctx).luma.ask({question: "agenda"}))
        .resolves.toMatchObject({ status: "unavailable", reason: "resource_protection", sources: [] });
      expect(fetchMock).toHaveBeenCalledTimes(6);
      const panel = await createContext({ req: makeReq("panel"), res: makeRes() } as any);
      expect(panel.user?.validated).toBe(true);
      fetchMock.mockResolvedValueOnce(Response.json({}, {status: 401}));
      // Fim da validação, sem fim da resposta: a vaga volta e a espera valida a própria sessão.
      gates[0]();
      expect((await heldCtx[0]).user?.validated).toBe(true);
      expect((await pending).user).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(8);
    } finally {
      for (const release of gates) release();
      await Promise.all(heldCtx);
      for (const res of [...held, extra]) res.emit("close");
      fetchMock.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
