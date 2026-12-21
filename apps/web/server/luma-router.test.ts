import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { createLumaRouter, lumaClearConversation, lumaEntitlementsFor, lumaLabDepsFor, lumaNativeUsageFor, lumaReaderFor } from "./routers/luma";
import { INTERNAL_AUTH_HEADER, resetInternalAuthSignerForTests } from "./_core/internalAuth";
import { readLumaNativeConfig } from "./luma/native/config";
import { EventEmitter } from "node:events";
import { lumaGateSnapshot } from "./luma/native/fair-gate";

/**
 * Luma no BFF (motor nativo desde a L1-C): rota autenticada, entrada só com a pergunta, interruptor
 * desligado por padrão, leituras pelos procedimentos reais do BFF com a sessão de quem pergunta,
 * livro de uso nativo na API (pergunta, leituras, concorrência) e nenhuma rota de tokens.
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
  netWeeklyRevenueInCents: revenue,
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

const balances = (overdue: number) => ({
  currency: "BRL", mixed: false, pending: 0,
  overdueCharges: { count: overdue, totalAmountCents: overdue * 1000 },
});

const API: Record<string, { kpis: unknown; balances: unknown; appointments: number; timezone: string }> = {
  "token-a": { kpis: kpis(111, 777_700), balances: balances(5), appointments: 6, timezone: "America/Sao_Paulo" },
  "token-b": { kpis: kpis(222, 333_300), balances: balances(9), appointments: 2, timezone: "America/Manaus" },
  "token-staff": { kpis: kpis(111, null), balances: balances(5), appointments: 6, timezone: "America/Sao_Paulo" },
};

const entitlementsBody = (mode: "inactive" | "shadow" | "enforce", allowed: Record<string, boolean>) => ({
  enforcement: { active: mode === "enforce", mode },
  policy: { key: mode === "enforce" ? "MODULAR_ENFORCED" : "LEGACY_FULL_ACCESS" },
  catalogVersion: "test",
  plan: { code: "PRO", name: "Pro" },
  modules: Object.entries(allowed).map(([id, ok]) => ({ id, name: id, availability: "available", routes: [], granted: ok, roleAllowed: true, allowed: ok })),
});

const QUESTION_ID = "2026-12-14.00000000-0000-4000-8000-000000000001";

function mockApi(
  options: {
    usageDown?: boolean;
    beginDenied?: "ingress_cancelled" | "user_daily_limit" | "busy_user";
    readsDenied?: boolean;
    envelope?: boolean;
    entitlements?: ReturnType<typeof entitlementsBody> | "error" | "forbidden";
    /** L1-D1: contexto devolvido pelo begin (com conversa). */
    context?: string | null;
    /** §15.9: begin marca testador; respostas do Laboratório. */
    lab?: boolean;
    labForbidden?: boolean;
    /** P2.5: API anterior recusa `include` (400 na validação, antes de reservar). */
    rejectInclude?: boolean;
  } = {},
) {
  const seen: Array<{ token: string; path: string; method: string; body: string; internal?: string }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
    const url = new URL(String(input));
    const token = String((init?.headers as Record<string, string>)?.Authorization ?? "").replace(/^Bearer /, "");
    const internal = (init?.headers as Record<string, string> | undefined)?.[INTERNAL_AUTH_HEADER];
    seen.push({ token, path: url.pathname + url.search, method: String(init?.method ?? "GET"), body: String(init?.body ?? ""), internal });
    const org = API[token];
    if (!org) return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    if (url.pathname.includes("/luma/usage/")) {
      if (options.rejectInclude && url.pathname.endsWith("/native/reads") && String(init?.body ?? "").includes('"include"')) {
        return new Response(JSON.stringify({ message: ["property include should not exist"] }), { status: 400 });
      }
      if (options.usageDown) return new Response(JSON.stringify({ message: "Controle de uso da Luma indisponível." }), { status: 503 });
      const reply = (body: unknown) => new Response(JSON.stringify(options.envelope ? { success: true, data: body } : body), { status: 200 });
      if (url.pathname.endsWith("/native/begin")) {
        if (options.beginDenied) return reply({ granted: false, reason: options.beginDenied });
        const asked = JSON.parse(String(init?.body ?? "{}"));
        const lab = options.lab ? { lab: true } : {};
        return reply(asked.conversationId ? { granted: true, questionId: QUESTION_ID, context: options.context ?? null, ...lab } : { granted: true, questionId: QUESTION_ID, ...lab });
      }
      if (url.pathname.endsWith("/native/reads")) return reply(options.readsDenied ? { granted: false, reason: "organization_daily_reads" } : { granted: true });
      if (url.pathname.endsWith("/native/finish")) return reply({ finished: true });
      if (url.pathname.endsWith("/native/context/clear")) return reply({ cleared: true });
      return new Response(JSON.stringify({ message: "Gone" }), { status: 410 });
    }
    if (url.pathname.includes("/luma/lab/")) {
      if (options.labForbidden) return new Response(JSON.stringify({ message: "Modo de teste desligado" }), { status: 403 });
      const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.pathname.endsWith("/quota/status")) return ok({ testMode: true, tester: true, quota: 5000, consumed: 5000, resetCredit: 0, remaining: 0, renewsAt: "2026-12-15T00:00:00.000Z" });
      if (url.pathname.endsWith("/records")) return ok({ stored: true, id: "11111111-2222-4333-8444-555555555555" });
      if (url.pathname.endsWith("/records/list")) return ok({ records: [] });
      if (url.pathname.endsWith("/metrics")) return ok({ overall: { questions: 0 } });
      return ok({});
    }
    if (url.pathname.endsWith("/commercial/entitlements")) {
      if (options.entitlements === "forbidden") return new Response("{}", { status: 403 });
      if (options.entitlements === "error") return new Response(JSON.stringify({ message: "boom" }), { status: 500 });
      return new Response(JSON.stringify(options.entitlements ?? entitlementsBody("inactive", { gestao_servicos: true, estoque_produtos: true })), { status: 200 });
    }
    if (url.pathname.endsWith("/organization-settings/display-preferences")) {
      return new Response(JSON.stringify({ timezone: org.timezone, currency: "BRL" }), { status: 200 });
    }
    if (url.pathname.endsWith("/dashboard/metrics")) return new Response(JSON.stringify(org.kpis), { status: 200 });
    if (url.pathname.endsWith("/finance/open-balances")) return new Response(JSON.stringify(org.balances), { status: 200 });
    if (url.pathname.endsWith("/appointments")) {
      if (url.searchParams.get("summary") === "counts") {
        return new Response(JSON.stringify({ data: { total: org.appointments, confirmed: 1, scheduled: 0 } }));
      }
      return new Response(JSON.stringify({ data: [], meta: { page: 1, limit: 1, total: org.appointments, pages: 1 } }), { status: 200 });
    }
    return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
  });
  return seen;
}

function enabledRouter(log: (event: unknown) => void = () => undefined) {
  return createLumaRouter({
    config: () => ({ ...readLumaNativeConfig({}), enabled: true }),
    reader: lumaReaderFor,
    usage: lumaNativeUsageFor,
    clear: lumaClearConversation,
    entitlements: lumaEntitlementsFor,
    lab: lumaLabDepsFor(),
    now: () => new Date("2026-12-14T15:00:00Z"),
    log,
  });
}

const dataCalls = (seen: Array<{ path: string }>) => seen.filter((s) => !s.path.includes("/luma/usage/") && !s.path.includes("/luma/lab/"));

describe("luma.ask (BFF, motor nativo)", () => {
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

  it("interruptor desligado por padrão: responde 'indisponível' sem chamar a API", async () => {
    vi.stubEnv("LUMA_CHAT_ENABLED", "");
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const answer = await appRouter.createCaller(ctx(session("token-a", "org-a", "ADMIN"))).luma.ask({ question: "Quanto recebi?" });
    expect(answer.status).toBe("disabled");
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("nenhuma chamada a provedor de IA: com o chat ligado, só a API do NexoGestão é chamada", async () => {
    const seen = mockApi();
    await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo e recebimentos da semana" });
    expect(seen.length).toBeGreaterThan(0);
    for (const call of seen) expect(call.path).not.toMatch(/chat\/completions|openai|forge|gemini|llm/i);
  });

  it("usa apenas a vista operacional para clientes e reutiliza o painel completo com recebimentos", async () => {
    const seen = mockApi();
    const caller = enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN")));
    const answer = await caller.ask({ question: "quantos clientes eu tenho?" });
    expect(answer.text).toContain("111 clientes cadastrados");
    expect(seen.filter(s => s.path.includes("/dashboard/metrics"))).toHaveLength(1);
    expect(seen.some(s => s.path.endsWith("/dashboard/metrics?view=operations"))).toBe(true);
    seen.length = 0;
    await caller.ask({ question: "Resumo e recebimentos" });
    expect(seen.filter(s => s.path.includes("/dashboard/metrics"))).toHaveLength(1);
    expect(seen.some(s => s.path.endsWith("/dashboard/metrics"))).toBe(true);
  });

  it("isolamento: duas empresas fazem a mesma pergunta e cada uma vê só os próprios dados", async () => {
    const seen = mockApi();
    const a = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo e recebimentos" });
    const b = await enabledRouter().createCaller(ctx(session("token-b", "org-b", "MANAGER"))).ask({ question: "Resumo e recebimentos" });

    expect(a.status).toBe("answered");
    expect(a.text).toContain("111 clientes cadastrados");
    expect(a.text).toContain("R$ 7.777,00");
    expect(a.text).not.toMatch(/222|3\.333,00/);

    expect(b.status).toBe("answered");
    expect(b.text).toContain("222 clientes cadastrados");
    expect(b.text).toContain("R$ 3.333,00");
    expect(b.text).not.toMatch(/111|7\.777,00/);

    for (const call of seen) {
      expect(["token-a", "token-b"]).toContain(call.token);
      expect(call.path).not.toMatch(/org-|organization(?!-settings)|tenant/i);
    }
  });

  it("STAFF pergunta 'quanto recebi?': recusa sem valores e sem ler a API", async () => {
    const seen = mockApi();
    const answer = await enabledRouter().createCaller(ctx(session("token-staff", "org-a", "STAFF"))).ask({ question: "Quanto recebi?" });
    expect(answer.status).toBe("no_data");
    expect(JSON.stringify(answer)).not.toMatch(/R\$|7\.777/);
    expect(answer.sources).toEqual([]);
    expect(dataCalls(seen)).toEqual([]);
  });

  it("agenda: uma leitura agregada com a sessão, e o dia no FUSO DA EMPRESA (Manaus, -04:00)", async () => {
    const seen = mockApi();
    const answer = await enabledRouter().createCaller(ctx(session("token-b", "org-b", "VIEWER"))).ask({ question: "Agenda de hoje" });
    expect(answer.status).toBe("answered");
    expect(answer.text).toContain("2 atendimentos na agenda (todas as situações) [f1]");
    expect(answer.sources[0].period).toContain("fuso America/Manaus");
    const paths = seen.map((s) => s.path).filter((p) => p.includes("/appointments"));
    expect(paths).toHaveLength(1);
    expect(answer.text).toContain("1 atendimento confirmado");
    for (const p of paths) {
      expect(p).toContain("summary=counts");
      // 14/12 em Manaus começa às 04:00 UTC e termina às 03:59:59.999 UTC do dia seguinte.
      expect(decodeURIComponent(p)).toContain("2026-12-14T04:00:00.000Z");
      expect(decodeURIComponent(p)).toContain("2026-12-15T03:59:59.999Z");
    }
    expect(seen.some((s) => s.path.includes("/organization-settings/display-preferences"))).toBe(true);
  });

  it("livro de uso nativo: begin → reads → finish, com o token da sessão e sem empresa ou usuário no corpo; nenhuma rota de tokens", async () => {
    const seen = mockApi();
    await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    const usage = seen.filter((s) => s.path.includes("/luma/usage/"));
    expect(usage.map((u) => `${u.method} ${u.path.replace(/^.*\/luma/, "/luma")}`)).toEqual([
      "POST /luma/usage/native/begin",
      "POST /luma/usage/native/reads",
      "POST /luma/usage/native/finish",
    ]);
    for (const call of usage) {
      expect(call.token).toBe("token-a");
      expect(call.body).not.toMatch(/org|user|role|limit|cap/i);
    }
    expect(JSON.parse(usage[1].body)).toEqual({ questionId: QUESTION_ID, count: expect.any(Number) });
    expect(JSON.parse(usage[2].body)).toEqual({ questionId: QUESTION_ID });
    expect(seen.some((s) => s.path.includes("/tokens/"))).toBe(false);
  });

  it("livro de uso fora do ar (503): indisponível, sem ler dados", async () => {
    const seen = mockApi({ usageDown: true });
    const answer = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    expect(answer.status).toBe("unavailable");
    expect(dataCalls(seen)).toEqual([]);
  });

  it("recusas do livro chegam como 'limite', com e sem envelope, e nada é lido", async () => {
    for (const envelope of [false, true]) {
      vi.restoreAllMocks();
      let seen = mockApi({ beginDenied: "user_daily_limit", envelope });
      const daily = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
      expect(daily).toMatchObject({ status: "limit", reason: "user_daily_limit" });
      // §15.9: o limite diário mostra consumo, cota e renovação.
      expect(daily.text).toMatch(/^Você chegou ao limite de perguntas à Luma por hoje\. Tente novamente amanhã\. Hoje: \d+ de \d+ perguntas; renova às \d\d:\d\d/);
      expect(dataCalls(seen)).toEqual([]);

      vi.restoreAllMocks();
      seen = mockApi({ beginDenied: "busy_user", envelope });
      const busy = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
      expect(busy).toMatchObject({ status: "limit", text: "Ainda estou respondendo a sua pergunta anterior. Aguarde um instante." });

      vi.restoreAllMocks();
      seen = mockApi({ readsDenied: true, envelope });
      const reads = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
      expect(reads).toMatchObject({ status: "limit", text: "A empresa chegou ao limite diário de consultas da Luma." });
      expect(dataCalls(seen)).toEqual([]);
      // A pergunta é encerrada mesmo recusada (libera a concorrência).
      expect(seen.some((s) => s.path.endsWith("/native/finish"))).toBe(true);
    }
  });

  it("direitos comerciais em enforce: módulo não contratado não aparece, mesmo vindo de rota do Core (/dashboard)", async () => {
    mockApi({ entitlements: entitlementsBody("enforce", { gestao_servicos: false, estoque_produtos: true }) });
    const answer = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo do painel" });
    expect(answer.status).toBe("answered");
    expect(answer.text).toContain("111 clientes cadastrados");
    expect(answer.text).not.toMatch(/ordens de serviço abertas|ordens de serviço atrasadas/);
    expect(answer.text).toContain("não está incluída no plano da empresa");
    const facts = answer.sources.flatMap((s) => s.facts.map((f) => f.label));
    expect(facts).toEqual(["Clientes cadastrados"]);
  });

  it("direitos comerciais desligados (inactive) ou em sombra: nada é bloqueado; a recusa que haveria só é registrada", async () => {
    for (const mode of ["inactive", "shadow"] as const) {
      vi.restoreAllMocks();
      mockApi({ entitlements: entitlementsBody(mode, { gestao_servicos: false, estoque_produtos: true }) });
      const events: any[] = [];
      const answer = await enabledRouter((e) => events.push(e)).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Ordens atrasadas" });
      expect(answer.text).toContain("1 ordem de serviço atrasada");
      expect(events[0].commercial).toMatchObject({ mode, wouldBlock: ["gestao_servicos"] });
    }
  });

  it("403 nos direitos não autoriza leituras financeiras", async () => {
    const seen = mockApi({ entitlements: "forbidden" });
    const answer = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Recebimentos" });
    expect(answer.sources).toEqual([]);
    expect(seen.some((call) => /dashboard|finance/.test(call.path))).toBe(false);
  });

  it("direitos ilegíveis: falha fechada para módulos; o Core continua respondendo", async () => {
    mockApi({ entitlements: "error" });
    const answer = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Quantos clientes e quantas OS atrasadas?" });
    expect(answer.text).toContain("111 clientes cadastrados");
    expect(answer.text).not.toContain("ordem de serviço atrasada");
  });

  it("luma.status: desligado por padrão; ligado só com o interruptor e capacidades para o papel; sem chamadas externas", async () => {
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

  it("o registro não leva o texto da pergunta nem da resposta", async () => {
    mockApi();
    const events: any[] = [];
    await enabledRouter((e) => events.push(e)).createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Quanto recebi esta semana? segredo-xyz" });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0])).not.toMatch(/segredo-xyz|7\.777/);
    expect(events[0]).toMatchObject({ event: "luma.ask", engine: "native", outcome: "answered" });
  });

  it("com a assinatura interna ligada (C7.2d), toda chamada ao livro de uso sai assinada pelo BFF", async () => {
    const key = randomBytes(32);
    vi.stubEnv("NEXO_INTERNAL_AUTH_SIGNING", "true");
    vi.stubEnv("NEXO_INTERNAL_AUTH_KEY_ID", "k1");
    vi.stubEnv("NEXO_INTERNAL_AUTH_SECRET", key.toString("base64"));
    resetInternalAuthSignerForTests();
    try {
      const seen = mockApi();
      await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
      const usage = seen.filter((s) => s.path.includes("/luma/usage/"));
      expect(usage).toHaveLength(3);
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

describe("luma (BFF) — L1-D1, memória de conversa", () => {
  afterEach(() => vi.restoreAllMocks());
  const CONVERSATION = "3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f";
  const NOW = new Date("2026-12-14T15:00:00Z").getTime();

  it("limpeza em outra réplica cancela a pergunta na fila antes das leituras", async () => {
    const seen = mockApi({ beginDenied: "ingress_cancelled" });
    const caller = enabledRouter().createCaller({ ...ctx(session("token-a", "org-a", "ADMIN")), lumaWaitMs: 50 });
    const answer = await caller.ask({ question: "Resumo", conversationId: CONVERSATION });
    expect(answer).toMatchObject({ status: "unavailable", sources: [] });
    expect(seen).toHaveLength(1);
    expect(JSON.parse(seen[0].body)).toEqual({ conversationId: CONVERSATION, ingress: "queued" });
  });

  it("sem conversa, nada muda em relação à L1-C: begin e finish sem contexto", async () => {
    const seen = mockApi();
    await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    const usage = seen.filter((s) => s.path.includes("/luma/usage/"));
    expect(JSON.parse(usage[0].body)).toEqual({});
    expect(JSON.parse(usage[usage.length - 1].body)).toEqual({ questionId: QUESTION_ID });
  });

  it("com conversa: begin pede o contexto e finish guarda só a estrutura (sem texto, valores ou papel), até 2 KB", async () => {
    const seen = mockApi();
    await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Quanto recebi esta semana?", conversationId: CONVERSATION });
    const usage = seen.filter((s) => s.path.includes("/luma/usage/"));
    expect(JSON.parse(usage[0].body)).toEqual({ conversationId: CONVERSATION });
    const finish = JSON.parse(usage[usage.length - 1].body);
    expect(finish.conversationId).toBe(CONVERSATION);
    expect(Buffer.byteLength(finish.context, "utf8")).toBeLessThanOrEqual(2048);
    const stored = JSON.parse(finish.context);
    expect(stored.turns[0]).toMatchObject({ k: "answer", c: ["recebimentos"] });
    expect(finish.context).not.toMatch(/recebi esta|R\$|ADMIN|7777|token|org-a/);
    for (const call of usage) expect(call.body).not.toMatch(/organization|userId|role/i);
  });

  it("continuação: com o contexto devolvido pela API, 'e amanhã?' consulta a agenda de amanhã", async () => {
    const context = JSON.stringify({ v: 1, turns: [{ k: "answer", c: ["agenda"], i: [], p: ["hoje"], t: NOW - 60_000 }] });
    const seen = mockApi({ context });
    const answer = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "e amanhã?", conversationId: CONVERSATION });
    expect(answer.status).toBe("answered");
    expect(answer.text).toContain("Agenda de amanhã");
    expect(dataCalls(seen).some((s) => s.path.includes("/appointments"))).toBe(true);
  });

  it("contexto adulterado ou de consulta fora do papel é descartado: STAFF não herda recebimentos", async () => {
    for (const context of ["{\"v\":1,\"turns\":[{\"k\":\"answer\",\"c\":[\"x\"],\"i\":[],\"p\":[],\"t\":1}]}", "não é json", JSON.stringify({ v: 1, turns: [{ k: "answer", c: ["recebimentos"], i: [], p: ["semana_atual"], t: NOW }] })]) {
      const seen = mockApi({ context });
      const answer = await enabledRouter().createCaller(ctx(session("token-staff", "org-a", "STAFF"))).ask({ question: "e essa semana?", conversationId: CONVERSATION });
      expect(answer.sources).toEqual([]);
      expect(dataCalls(seen).filter((s) => !s.path.includes("/organization-settings"))).toEqual([]);
      vi.restoreAllMocks();
    }
  });

  it("id de conversa inválido é recusado (BAD_REQUEST)", async () => {
    mockApi();
    const caller: any = enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN")));
    await expect(caller.ask({ question: "Resumo", conversationId: "org-b" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.clear({ conversationId: "../x" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("luma.clear: chama a API com o token da sessão e só o id da conversa; falha não quebra a tela", async () => {
    const seen = mockApi();
    await expect(enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).clear({ conversationId: CONVERSATION })).resolves.toEqual({ cleared: true });
    const call = seen.find((s) => s.path.endsWith("/native/context/clear"));
    expect(call?.token).toBe("token-a");
    expect(JSON.parse(call!.body)).toEqual({ conversationId: CONVERSATION });
    vi.restoreAllMocks();
    mockApi({ usageDown: true });
    await expect(enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).clear({ conversationId: CONVERSATION })).resolves.toEqual({ cleared: false });
  });
});

describe("luma (BFF) — §15.9, cota de teste e Laboratório", () => {
  afterEach(() => vi.restoreAllMocks());

  it("bloqueio traz o motivo específico; limite diário mostra consumo, saldo e renovação", async () => {
    mockApi({ beginDenied: "user_daily_limit" });
    const answer = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    expect(answer).toMatchObject({ status: "limit", reason: "user_daily_limit", usage: { quota: 5000, consumed: 5000, remaining: 0 } });
    expect(answer.text).toMatch(/Hoje: 5000 de 5000 perguntas; renova às 21:00/);
    vi.restoreAllMocks();
    mockApi({ beginDenied: "busy_user" });
    const busy = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    expect(busy).toMatchObject({ status: "limit", reason: "busy_user" });
    expect(busy.usage).toBeUndefined();
    vi.restoreAllMocks();
    mockApi({ usageDown: true });
    expect(await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" })).toMatchObject({ status: "unavailable", reason: "usage_unavailable" });
  });

  it("pergunta de testador vai para o Laboratório com o diagnóstico (sem valores nas chaves do registro); a de não testador, não", async () => {
    const seen = mockApi({ lab: true });
    await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Quantos clientes eu tenho?" });
    await new Promise((r) => setTimeout(r, 10));
    const rec = seen.find((x) => x.path.endsWith("/luma/lab/records"));
    expect(rec).toBeDefined();
    const body = JSON.parse(rec!.body);
    expect(body).toMatchObject({ question: "Quantos clientes eu tenho?", role: "ADMIN", status: "answered", plan: "answer", capabilities: ["resumo_painel"], sources: ["resumo_painel"] });
    expect(body).not.toHaveProperty("organizationId");
    vi.restoreAllMocks();
    const seen2 = mockApi();
    await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Quantos clientes eu tenho?" });
    await new Promise((r) => setTimeout(r, 10));
    expect(seen2.some((x) => x.path.includes("/luma/lab/"))).toBe(false);
  });

  it("procedimentos do Laboratório repassam à API com a sessão; fora do modo de teste, 403", async () => {
    const seen = mockApi();
    const caller = enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN")));
    await expect(caller.lab.list({ limit: 10 })).resolves.toEqual({ records: [] });
    await expect(caller.lab.metrics()).resolves.toEqual({ overall: { questions: 0 } });
    await expect(caller.lab.feedback({ id: "11111111-2222-4333-8444-555555555555", verdict: "incorrect" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(seen.find((x) => x.path.endsWith("/luma/lab/records/list"))?.token).toBe("token-a");
    vi.restoreAllMocks();
    mockApi({ labForbidden: true });
    await expect(enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).lab.list({ limit: 10 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("luma (BFF) — P2.4, etapa B da admissão experimental", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  const streamCtx = (user: Record<string, unknown>, destroyed = false) => ({
    req: { headers: {}, cookies: {} },
    res: Object.assign(new EventEmitter(), { cookie: vi.fn(), clearCookie: vi.fn(), destroyed, writableEnded: false }),
    user,
  }) as any;
  const usagePaths = (seen: Array<{ path: string }>) => seen.filter((s) => s.path.includes("/luma/usage/")).map((s) => s.path.replace(/^.*\/luma/, "/luma"));

  it("opção desligada (padrão): igual à main, sem etapa B e sem marcar a pergunta como enfileirada", async () => {
    vi.stubEnv("LUMA_INGRESS_ENABLED", "");
    const seen = mockApi();
    const answer = await enabledRouter().createCaller(streamCtx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo", conversationId: "11111111-2222-4333-8444-555555555555" });
    expect(answer.status).not.toBe("unavailable");
    expect(lumaGateSnapshot()).toBeNull();
    expect(usagePaths(seen)).toEqual(["/luma/usage/native/begin", "/luma/usage/native/reads", "/luma/usage/native/finish"]);
    expect(JSON.parse(seen.find((s) => s.path.endsWith("/native/begin"))!.body)).not.toHaveProperty("ingress");
  });

  it("opção ligada: admite pela etapa B e devolve a vaga só depois do finish", async () => {
    vi.stubEnv("LUMA_INGRESS_ENABLED", "true");
    const seen = mockApi();
    const answer = await enabledRouter().createCaller(streamCtx(session("token-a", "org-a", "ADMIN"))).ask({ question: "Resumo" });
    expect(answer.status).not.toBe("unavailable");
    expect(usagePaths(seen)).toEqual(["/luma/usage/native/begin", "/luma/usage/native/reads", "/luma/usage/native/finish"]);
    expect(lumaGateSnapshot()).toMatchObject({ active: 0, waiting: 0, peakOrgActive: 1 });
  });

  it("recusa na etapa B não consome nada: nenhuma chamada à API antes do begin", async () => {
    vi.stubEnv("LUMA_INGRESS_ENABLED", "true");
    const seen = mockApi();
    const answer = await enabledRouter().createCaller(streamCtx(session("token-a", "org-a", "ADMIN"), true)).ask({ question: "Resumo" });
    expect(answer).toMatchObject({ status: "unavailable", reason: "resource_protection" });
    expect(seen).toEqual([]);
    expect(lumaGateSnapshot()).toMatchObject({ active: 0, waiting: 0 });
  });
});

describe("luma (BFF) — P2.5, reserva composta com API anterior", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it("400 por include desconhecido: repete a reserva sem include e lê direitos separadamente", async () => {
    vi.stubEnv("LUMA_COMPOSITE_READS", "true");
    const seen = mockApi({ rejectInclude: true });
    const answer = await enabledRouter().createCaller(ctx(session("token-a", "org-a", "ADMIN"))).ask({ question: "estoque e resumo do painel" });
    expect(answer.status).not.toBe("unavailable");
    const reads = seen.filter((s) => s.path.endsWith("/native/reads"));
    expect(reads).toHaveLength(2);
    expect(reads[0].body).toContain('"include"');
    expect(reads[1].body).not.toContain('"include"');
    expect(seen.some((s) => s.path.endsWith("/commercial/entitlements"))).toBe(true);
  });
});

