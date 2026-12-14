import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { createLumaRouter, lumaReaderFor, lumaUsageLedgerFor } from "./routers/luma";
import { INTERNAL_AUTH_HEADER, resetInternalAuthSignerForTests } from "./_core/internalAuth";
import { readLumaConfig } from "./luma/limits";
import type { LumaModel } from "./luma/engine";

/**
 * Luma L1-A no BFF: rota autenticada, entrada só com a pergunta, interruptor desligado por padrão
 * e leituras pelos procedimentos reais do BFF com a sessão de quem pergunta.
 */
function ctx(user: Record<string, unknown> | null) {
  return {
    req: { headers: {}, cookies: {} },
    res: { cookie: vi.fn(), clearCookie: vi.fn() },
    user,
  } as any;
}

const session = (token: string, organizationId: string, role: string) => ({ token, validated: true, id: `user-${token}`, organizationId, role });

const kpis = (customers: number, revenue: number | null) => ({
  totalCustomers: customers,
  createdCustomers: 0,
  totalServiceOrders: 0,
  openServiceOrders: 4,
  overdueServiceOrders: 1,
  weeklyRevenueInCents: revenue,
  paymentsReceivedCount: revenue === null ? null : 3,
  comparison: { revenueReceivedPct: null, completedServiceOrdersPct: null, overdueChargesPct: null, failedMessagesPct: null },
  pendingPaymentsInCents: revenue === null ? null : 0,
  inProgressOrders: 2,
  completedOrders: 9,
  completedServices: 0,
  chargesGenerated: revenue === null ? null : 0,
  delayedOrders: 0,
  riskTickets: 0,
  totalRevenueInCents: revenue === null ? null : 0,
  paidRevenueInCents: revenue === null ? null : 0,
  pendingRevenueInCents: revenue === null ? null : 0,
  governance: { score: null, level: null, lastUpdated: null, source: "NO_DATA", availability: "NO_DATA", reason: null, factors: [] },
  whatsappSignals: { failedMessages: 0, customersNoResponse: 0, ignoredCharges: null },
  ...(revenue === null ? { financialDataRestricted: true } : { financialAuthority: { source: "LEDGER", currency: "BRL", reconciled: true, otherCurrencies: [] } }),
});

const alerts = (overdue: number) => ({
  operationalQueue: [],
  overdueOrders: { count: 0, items: [] },
  overdueCharges: { count: overdue, totalAmountCents: overdue * 1000, items: [] },
  todayServices: { count: 0, items: [] },
  customersWithPending: { count: 0, items: [] },
  doneOrdersWithoutCharge: { count: 0, totalAmountCents: 0, items: [] },
});

/** API simulada: cada token só enxerga a própria empresa (como a API real, que escopa pela sessão). */
const API: Record<string, { kpis: unknown; alerts: unknown; appointments: number }> = {
  "token-a": { kpis: kpis(111, 777_700), alerts: alerts(5), appointments: 6 },
  "token-b": { kpis: kpis(222, 333_300), alerts: alerts(9), appointments: 2 },
  "token-staff": { kpis: kpis(111, null), alerts: alerts(5), appointments: 6 },
};

function mockApi(options: { usageDown?: boolean; questionDenied?: boolean; tokensDenied?: boolean; envelope?: boolean } = {}) {
  const seen: Array<{ token: string; path: string; method: string; body: string; internal?: string }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
    const url = new URL(String(input));
    const token = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace(/^Bearer /, "");
    const internal = (init?.headers as Record<string, string> | undefined)?.[INTERNAL_AUTH_HEADER];
    seen.push({ token, path: url.pathname + url.search, method: String(init?.method ?? "GET"), body: String(init?.body ?? ""), internal });
    const org = API[token];
    if (!org) return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    if (url.pathname.includes("/luma/usage/")) {
      if (options.usageDown) return new Response(JSON.stringify({ message: "Controle de uso da Luma indisponível." }), { status: 503 });
      const reply = (body: unknown) => new Response(JSON.stringify(options.envelope ? { success: true, data: body } : body), { status: 200 });
      if (url.pathname.endsWith("/question")) {
        return reply(options.questionDenied ? { granted: false, reason: "user_daily_limit" } : { granted: true, questionId: "2026-12-14.00000000-0000-4000-8000-000000000001" });
      }
      if (url.pathname.endsWith("/tokens/reserve")) {
        return reply(options.tokensDenied ? { granted: false, reason: "organization_monthly_limit" } : { granted: true, reservationId: "2026-12.00000000-0000-4000-8000-000000000000" });
      }
      if (url.pathname.endsWith("/tokens/settle")) return new Response(JSON.stringify({ settled: true }), { status: 200 });
    }
    if (url.pathname.endsWith("/dashboard/metrics")) return new Response(JSON.stringify(org.kpis), { status: 200 });
    if (url.pathname.endsWith("/dashboard/alerts")) return new Response(JSON.stringify(org.alerts), { status: 200 });
    if (url.pathname.endsWith("/appointments")) {
      return new Response(JSON.stringify({ data: [], meta: { page: 1, limit: 1, total: org.appointments, pages: 1 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
  });
  return seen;
}

/** Modelo simulado que pede as ferramentas dadas e repete os fatos com citação. */
function echoModel(tools: string[]): LumaModel & { calls: number } {
  const model = {
    calls: 0,
    async complete({ messages }: any) {
      model.calls += 1;
      if (model.calls % 2 === 1) return { text: "", toolCalls: tools.map((name) => ({ name, arguments: "{}" })), totalTokens: 10 };
      const { fatos } = JSON.parse(messages.find((m: any) => m.role === "user").content);
      return { text: fatos.map((f: any) => `${f.descricao}: ${f.valor} [${f.id}].`).join(" "), toolCalls: [], totalTokens: 10 };
    },
  };
  return model;
}

function enabledRouter(model: LumaModel) {
  return createLumaRouter({
    model,
    config: () => ({ ...readLumaConfig({}), enabled: true }),
    reader: lumaReaderFor,
    usage: lumaUsageLedgerFor,
    now: () => new Date("2026-12-14T15:00:00Z"),
    log: () => undefined,
  });
}

describe("luma.ask (BFF)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("exige sessão validada", async () => {
    await expect(appRouter.createCaller(ctx(null)).luma.ask({ question: "Oi" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("aceita só a pergunta: empresa, papel ou usuário vindos do navegador são recusados", async () => {
    const caller: any = appRouter.createCaller(ctx(session("token-a", "org-a", "ADMIN")));
    for (const extra of [{ organizationId: "org-b" }, { role: "ADMIN" }, { userId: "x" }, { tools: ["recebimentos"] }]) {
      await expect(caller.luma.ask({ question: "Quanto recebi?", ...extra })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(caller.luma.ask({ question: "x".repeat(501) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.luma.ask({ question: "   " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("interruptor desligado por padrão: responde 'indisponível' sem chamar a API nem o provedor", async () => {
    vi.stubEnv("LUMA_CHAT_ENABLED", "");
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const answer = await appRouter.createCaller(ctx(session("token-a", "org-a", "ADMIN"))).luma.ask({ question: "Quanto recebi?" });
    expect(answer.status).toBe("disabled");
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("isolamento: duas empresas fazem a mesma pergunta e cada uma vê só os próprios dados", async () => {
    const seen = mockApi();
    const a = await enabledRouter(echoModel(["resumo_painel", "recebimentos"])).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo e recebimentos" });
    const b = await enabledRouter(echoModel(["resumo_painel", "recebimentos"])).createCaller(ctx(session("token-b", "org-b", "MANAGER"))).ask({ question: "Resumo e recebimentos" });

    expect(a.status).toBe("answered");
    expect(a.text).toContain("Clientes cadastrados: 111");
    expect(a.text).toContain("R$ 7.777,00");
    expect(a.text).not.toMatch(/222|3\.333,00/);

    expect(b.status).toBe("answered");
    expect(b.text).toContain("Clientes cadastrados: 222");
    expect(b.text).toContain("R$ 3.333,00");
    expect(b.text).not.toMatch(/111|7\.777,00/);

    // Cada leitura saiu com o token da própria sessão, sem empresa no caminho.
    expect(seen.length).toBeGreaterThan(0);
    for (const call of seen) {
      expect(["token-a", "token-b"]).toContain(call.token);
      expect(call.path).not.toMatch(/org-|organization|tenant/i);
    }
  });

  it("STAFF pergunta 'quanto recebi?': não recebe valores, nem pela resposta nem pelas fontes", async () => {
    mockApi();
    const answer = await enabledRouter(echoModel(["recebimentos", "resumo_painel"])).createCaller(ctx(session("token-staff", "org-a", "STAFF"))).ask({ question: "Quanto recebi?" });
    expect(JSON.stringify(answer)).not.toMatch(/R\$|7\.777|recebimentos/);
    expect(answer.sources.map((s) => s.tool)).toEqual(["resumo_painel"]);
  });

  it("agenda: lê o total pela rota paginada com a sessão, limit 1, sem dados de clientes", async () => {
    const seen = mockApi();
    const answer = await enabledRouter(echoModel(["agenda"])).createCaller(ctx(session("token-b", "org-b", "VIEWER"))).ask({ question: "Agenda de hoje" });
    expect(answer.status).toBe("answered");
    expect(answer.text).toContain("Atendimentos na agenda (todas as situações): 2 [f1]");
    const paths = seen.map((s) => s.path).filter((p) => p.includes("/appointments"));
    expect(paths).toHaveLength(3);
    for (const p of paths) expect(p).toContain("limit=1");
  });

  it("livro de uso na API: chamado com o token da sessão, sem empresa ou usuário no corpo", async () => {
    const seen = mockApi();
    await enabledRouter(echoModel(["resumo_painel"])).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    const usage = seen.filter((s) => s.path.includes("/luma/usage/"));
    expect(usage.map((u) => `${u.method} ${u.path.replace(/^.*\/luma/, "/luma")}`)).toEqual([
      "POST /luma/usage/question",
      "POST /luma/usage/tokens/reserve",
      "POST /luma/usage/tokens/settle",
      "POST /luma/usage/tokens/reserve",
      "POST /luma/usage/tokens/settle",
    ]);
    for (const call of usage) {
      expect(call.token).toBe("token-a");
      expect(call.body).not.toMatch(/org|user|role|limit|cap/i);
    }
    // As duas reservas e os dois acertos levam o bilhete da pergunta.
    for (const call of usage.filter((u) => u.path.endsWith("/tokens/reserve"))) {
      expect(JSON.parse(call.body)).toEqual({ questionId: "2026-12-14.00000000-0000-4000-8000-000000000001", estimate: expect.any(Number) });
    }
    for (const call of usage.filter((u) => u.path.endsWith("/tokens/settle"))) {
      expect(JSON.parse(call.body)).toEqual({
        questionId: "2026-12-14.00000000-0000-4000-8000-000000000001",
        reservationId: "2026-12.00000000-0000-4000-8000-000000000000",
        actualTokens: expect.any(Number),
      });
    }
  });

  it("livro de uso fora do ar (503): indisponível, sem chamar o modelo", async () => {
    mockApi({ usageDown: true });
    const model = echoModel(["resumo_painel"]);
    const answer = await enabledRouter(model).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    expect(answer.status).toBe("unavailable");
    expect(model.calls).toBe(0);
  });

  it("luma.status: desligado por padrão; ligado só com o interruptor e ferramentas para o papel; sem chamadas externas", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    vi.stubEnv("LUMA_CHAT_ENABLED", "");
    await expect(appRouter.createCaller(ctx(session("token-a", "org-a", "ADMIN"))).luma.status()).resolves.toEqual({ enabled: false, maxQuestionLength: 500 });
    vi.stubEnv("LUMA_CHAT_ENABLED", "true");
    await expect(appRouter.createCaller(ctx(session("token-a", "org-a", "VIEWER"))).luma.status()).resolves.toEqual({ enabled: true, maxQuestionLength: 500 });
    await expect(appRouter.createCaller(ctx(session("token-a", "org-a", "CONTRACTOR"))).luma.status()).resolves.toEqual({ enabled: false, maxQuestionLength: 500 });
    await expect(appRouter.createCaller(ctx(null)).luma.status()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    vi.unstubAllEnvs();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("recusa de limite da API chega como 'limite', com e sem envelope (P2 do Codex na #1402)", async () => {
    for (const envelope of [false, true]) {
      vi.restoreAllMocks();
      mockApi({ questionDenied: true, envelope });
      const model = echoModel(["resumo_painel"]);
      const daily = await enabledRouter(model).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
      expect(daily).toMatchObject({ status: "limit", text: "Você chegou ao limite de perguntas à Luma por hoje. Tente novamente amanhã." });

      vi.restoreAllMocks();
      mockApi({ tokensDenied: true, envelope });
      const monthly = await enabledRouter(model).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
      expect(monthly).toMatchObject({ status: "limit", text: "A empresa chegou ao limite mensal de uso da Luma." });
      expect(model.calls).toBe(0);
    }
  });

  it("com a assinatura interna ligada (C7.2d), toda chamada ao livro de uso sai assinada pelo BFF", async () => {
    const key = randomBytes(32);
    vi.stubEnv("NEXO_INTERNAL_AUTH_SIGNING", "true");
    vi.stubEnv("NEXO_INTERNAL_AUTH_KEY_ID", "k1");
    vi.stubEnv("NEXO_INTERNAL_AUTH_SECRET", key.toString("base64"));
    resetInternalAuthSignerForTests();
    try {
      const seen = mockApi();
      await enabledRouter(echoModel(["resumo_painel"])).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
      const usage = seen.filter((s) => s.path.includes("/luma/usage/"));
      expect(usage).toHaveLength(5);
      for (const call of usage) {
        const [v, kid, ts, nonce, sig] = String(call.internal).split(".");
        expect([v, kid]).toEqual(["v1", "k1"]);
        const canonical = ["NEXO-INTERNAL-AUTH", "v1", kid, ts, nonce, call.method, call.path, createHash("sha256").update(call.body).digest("hex")].join("\n");
        expect(createHmac("sha256", key).update(canonical).digest("base64url")).toBe(sig);
      }
    } finally {
      vi.unstubAllEnvs();
      resetInternalAuthSignerForTests();
    }
  });
});
