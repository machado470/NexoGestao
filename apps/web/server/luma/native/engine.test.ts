/**
 * Motor nativo (L1-C): fluxo, controle de consumo, concorrência, direitos comerciais (off, sombra e
 * enforce, simulados — nenhuma configuração de ambiente é alterada), fuso, prazo e verificação.
 */
import { describe, expect, it } from "vitest";
import { LUMA_EVAL_DEMO_READER } from "../eval-set";
import type { LumaReader } from "../tools";
import { nativeLumaBrain } from "./brain";
import type { LumaEntitlements } from "./commercial";
import { askLumaNative, lumaInFlight, LUMA_MESSAGES, type LumaNativeDeps, type LumaNativeLogEvent } from "./engine";
import { MemoryLumaNativeUsage, type LumaNativeUsage } from "./usage";

const NOW = new Date("2026-12-15T15:00:00Z");

type Counting = LumaReader & { calls: string[] };
function countingReader(overrides: Partial<LumaReader> = {}): Counting {
  const calls: string[] = [];
  const base: LumaReader = { ...LUMA_EVAL_DEMO_READER, organizationTimeZone: async () => "America/Sao_Paulo", ...overrides };
  return {
    calls,
    dashboardKpis: () => (calls.push("kpis"), base.dashboardKpis()),
    openBalances: () => (calls.push("balances"), base.openBalances()),
    appointmentsTotal: (q) => (calls.push(`appointments:${q.from}|${q.to}|${q.status ?? ""}`), base.appointmentsTotal(q)),
    restock: () => (calls.push("restock"), base.restock()),
    organizationTimeZone: () => (calls.push("tz"), (base.organizationTimeZone as () => Promise<string>)()),
  };
}

const allowAll: LumaEntitlements = { enforcement: { active: false, mode: "inactive" }, modules: [{ id: "gestao_servicos", allowed: true }, { id: "estoque_produtos", allowed: true }] };

function deps(overrides: Partial<LumaNativeDeps> = {}): LumaNativeDeps & { events: LumaNativeLogEvent[] } {
  const events: LumaNativeLogEvent[] = [];
  return {
    config: { enabled: true, timeoutMs: 2_000, maxInFlightPerProcess: 16 },
    reader: countingReader(),
    usage: new MemoryLumaNativeUsage(undefined, () => NOW).for("org-a", "user-a"),
    entitlements: async () => allowAll,
    role: "ADMIN",
    now: () => NOW,
    log: (e) => events.push(e),
    events,
    ...overrides,
  };
}

describe("motor nativo: fluxo", () => {
  it("responde com fatos verificados, fontes só dos fatos citados e leituras aproveitadas", async () => {
    const reader = countingReader();
    const d = deps({ reader });
    const { answer, trace } = await askLumaNative("quantas OS atrasadas e quanto tenho a receber", d);
    expect(answer.status).toBe("answered");
    expect(answer.text).toContain("6 ordens de serviço atrasadas [f1]");
    expect(answer.text).toContain("Valor a receber: R$ 42.100,00 [f2]");
    expect(answer.sources.flatMap((s) => s.facts.map((f) => f.id))).toEqual(["f1", "f2"]);
    // Só ordens precisa do painel. O saldo vem do Financeiro.
    expect(reader.calls.filter((c) => c === "kpis")).toHaveLength(1);
    expect(trace.readsUsed).toBeLessThanOrEqual(trace.readsReserved);
    expect(d.events[0]).toMatchObject({ engine: "native", outcome: "answered", plan: "answer", verification: "ok" });
  });

  it("desligado: não conta pergunta nem lê dados", async () => {
    const reader = countingReader();
    const { answer } = await askLumaNative("agenda", deps({ reader, config: { enabled: false, timeoutMs: 1000, maxInFlightPerProcess: 1 } }));
    expect(answer.status).toBe("disabled");
    expect(reader.calls).toEqual([]);
  });

  it("papel sem capacidades: indisponível", async () => {
    const { answer } = await askLumaNative("agenda", deps({ role: null }));
    expect(answer).toMatchObject({ status: "unavailable", text: LUMA_MESSAGES.noTools });
  });

  it("perguntas sem dados (saudação, ajuda, fora do escopo) contam como pergunta, mas não leem dados", async () => {
    for (const q of ["olá", "o que você faz?", "qual a senha do sistema?", "cancele a OS 12"]) {
      const reader = countingReader();
      const { answer } = await askLumaNative(q, deps({ reader }));
      expect(answer.sources).toEqual([]);
      expect(answer.text).not.toMatch(/\d/);
      expect(reader.calls).toEqual([]);
    }
  });

  it("período sem fonte: avisa e não mostra número de outro período", async () => {
    const reader = countingReader();
    const { answer } = await askLumaNative("quanto recebi no mês passado", deps({ reader }));
    expect(answer.status).toBe("no_data");
    expect(answer.text).toContain("a fonte só tem a semana atual");
    expect(answer.text).not.toMatch(/R\$/);
    expect(reader.calls).toEqual([]);
  });

  it("data numérica explícita (P2 do Codex na #1405): sem fonte para a data, nunca a agenda de hoje", async () => {
    const reader = countingReader();
    const { answer, trace } = await askLumaNative("agenda de 20/12", deps({ reader }));
    expect(trace.plan?.kind).toBe("unsupported_period");
    expect(answer.status).toBe("no_data");
    expect(answer.text).not.toMatch(/Agenda de hoje/);
    expect(reader.calls).toEqual([]);
  });

  it("intervalo sem fonte ('próximos 30 dias') e período negado: nunca a agenda de hoje (P2 do Codex na #1405)", async () => {
    const reader = countingReader();
    const range = await askLumaNative("agenda dos próximos 30 dias", deps({ reader }));
    expect(range.trace.plan?.kind).toBe("unsupported_period");
    expect(range.answer.text).toContain("esse intervalo de tempo");
    expect(reader.calls).toEqual([]);
    const negated = await askLumaNative("agenda de amanhã, não a de hoje", deps({ reader }));
    expect(negated.answer.sources[0].period).toContain("amanhã, 16/12");
    // Só exclui hoje, sem dizer qual: pede esclarecimento em vez de responder hoje.
    const onlyExcluded = await askLumaNative("agenda sem ser a de hoje", deps({ reader: countingReader() }));
    expect(onlyExcluded.trace.plan?.kind).toBe("clarify");
    expect(onlyExcluded.answer.sources).toEqual([]);
  });

  it("indicador de âncora negada sai do foco ('recebimentos sem pagamentos') (P2 do Codex na #1405)", async () => {
    const { answer } = await askLumaNative("recebimentos sem pagamentos", deps());
    expect(answer.status).toBe("answered");
    expect(answer.text).not.toMatch(/pagamentos recebidos/);
    expect(answer.text).toContain("Valor a receber");
  });

  it("filtro que a fonte não separa ('atendimentos cancelados'): avisa, não mostra o total sem filtro (P2 do Codex na #1405)", async () => {
    const reader = countingReader();
    const { answer, trace } = await askLumaNative("quantos atendimentos cancelados tenho hoje?", deps({ reader }));
    expect(trace.plan?.kind).toBe("unsupported_filter");
    expect(answer.status).toBe("no_data");
    expect(answer.text).toContain('Ainda não consigo separar agenda por "cancelado"');
    expect(answer.text).not.toMatch(/\d/);
    expect(reader.calls).toEqual([]);
    // Em pergunta composta, a outra parte responde e o filtro vira aviso.
    const mixed = await askLumaNative("ordens atrasadas e atendimentos cancelados", deps());
    expect(mixed.answer.text).toContain("ordens de serviço atrasadas");
    expect(mixed.answer.text).toContain('Ainda não consigo separar agenda por "cancelado"');
  });

  it("vários períodos para a mesma consulta ('agenda de hoje e amanhã'): pede esclarecimento, não descarta um (P2 do Codex na #1405)", async () => {
    const reader = countingReader();
    const { answer, trace } = await askLumaNative("agenda de hoje e amanhã", deps({ reader }));
    expect(trace.plan?.kind).toBe("clarify");
    expect(answer.text).toBe("Consigo mostrar agenda de um período por vez. Quer hoje ou amanhã?");
    expect(reader.calls).toEqual([]);
  });

  it("dia da semana e consulta excluída que se sobrepõe ao resumo (P2 do Codex na #1405)", async () => {
    const reader = countingReader();
    const weekday = await askLumaNative("agenda na segunda-feira", deps({ reader }));
    expect(weekday.trace.plan?.kind).toBe("unsupported_period");
    expect(weekday.answer.text).not.toMatch(/Agenda de hoje/);
    expect(reader.calls).toEqual([]);
    const summary = await askLumaNative("resumo sem ordens de serviço", deps());
    expect(summary.answer.text).toContain("1.248 clientes cadastrados");
    expect(summary.answer.text).not.toMatch(/ordens? de serviço/);
  });

  it("dado indisponível nunca vira zero", async () => {
    const reader = countingReader({ openBalances: async () => ({ ...(await LUMA_EVAL_DEMO_READER.openBalances()), pending: null }) });
    const { answer } = await askLumaNative("quanto tenho a receber", deps({ reader }));
    expect(answer.text).toContain("Valor a receber: não disponível.");
    expect(answer.text).not.toMatch(/R\$ 0,00/);
  });

  it("verificação recusada: devolve só os números da fonte (facts_only)", async () => {
    const brain = { ...nativeLumaBrain, compose: (...args: Parameters<typeof nativeLumaBrain.compose>) => ({ ...nativeLumaBrain.compose(...args), body: "• Você recebeu R$ 42.100,00 [f3]." }) };
    const { answer, trace } = await askLumaNative("recebimentos", deps({ brain }));
    expect(answer.status).toBe("facts_only");
    expect(answer.text.startsWith(LUMA_MESSAGES.unverified)).toBe(true);
    expect(trace.verification).toBe("claim_mismatch");
  });
});

describe("motor nativo: controle de consumo e concorrência", () => {
  it("leituras reservadas ANTES de ler; recusa = nenhuma leitura e pergunta encerrada", async () => {
    const reader = countingReader();
    const finished: string[] = [];
    const usage: LumaNativeUsage = {
      begin: async () => ({ ok: true, questionId: "q1" }),
      reads: async () => ({ ok: false, reason: "organization_daily_reads" }),
      finish: async (id) => void finished.push(id),
    };
    const { answer } = await askLumaNative("agenda de hoje", deps({ reader, usage }));
    expect(answer).toMatchObject({ status: "limit", text: LUMA_MESSAGES.readsLimit });
    expect(reader.calls).toEqual([]);
    expect(finished).toEqual(["q1"]);
  });

  it("livro fora do ar: indisponível, sem leitura (falha fechada)", async () => {
    const reader = countingReader();
    const usage: LumaNativeUsage = { begin: async () => Promise.reject(new Error("503")), reads: async () => ({ ok: true }), finish: async () => undefined };
    const { answer } = await askLumaNative("agenda", deps({ reader, usage }));
    expect(answer.status).toBe("unavailable");
    expect(reader.calls).toEqual([]);
  });

  it("uma pergunta por usuário de cada vez; a concessão é liberada ao terminar", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => NOW);
    const usage = ledger.for("org-a", "user-a");
    const first = await usage.begin();
    expect(first.ok).toBe(true);
    const { answer } = await askLumaNative("agenda", deps({ usage }));
    expect(answer).toMatchObject({ status: "limit", text: LUMA_MESSAGES.busyUser });
    if (first.ok) await usage.finish(first.questionId);
    expect((await askLumaNative("agenda", deps({ usage }))).answer.status).toBe("answered");
  });

  it("concorrência por empresa e limites diários (pergunta por usuário, pergunta por empresa, leituras)", async () => {
    const ledger = new MemoryLumaNativeUsage({ maxQuestionsPerUserPerDay: 2, maxQuestionsPerOrganizationPerDay: 3, maxReadsPerQuestion: 8, maxReadsPerOrganizationPerDay: 6, maxConcurrentPerOrganization: 2, leaseMs: 30_000 }, () => NOW);
    const a = ledger.for("org", "a");
    const b = ledger.for("org", "b");
    const c = ledger.for("org", "c");
    const qa = await a.begin();
    const qb = await b.begin();
    expect(await c.begin()).toEqual({ ok: false, reason: "busy_organization" });
    if (qa.ok) {
      expect(await a.reads(qa.questionId, 5)).toEqual({ ok: true });
      expect(await a.reads(qa.questionId, 4)).toEqual({ ok: false, reason: "question_reads" });
      expect(await a.reads(qa.questionId, 1)).toEqual({ ok: true });
      await a.finish(qa.questionId);
    }
    if (qb.ok) {
      expect(await b.reads(qb.questionId, 1)).toEqual({ ok: false, reason: "organization_daily_reads" });
      // Bilhete de outro usuário não serve.
      expect(await c.reads(qb.questionId, 1)).toEqual({ ok: false, reason: "question_invalid" });
      await b.finish(qb.questionId);
    }
    const qa2 = await a.begin();
    if (qa2.ok) await a.finish(qa2.questionId);
    expect(await a.begin()).toEqual({ ok: false, reason: "user_daily_limit" });
    expect(await c.begin()).toEqual({ ok: false, reason: "organization_daily_limit" });
  });

  it("limite por processo (CPU do BFF): acima do teto, indisponível sem contar pergunta", async () => {
    let release: () => void = () => undefined;
    const slow = countingReader({ restock: () => new Promise((resolve) => (release = () => resolve({ items: [] }))) });
    const config = { enabled: true, timeoutMs: 2_000, maxInFlightPerProcess: 1 };
    const pending = askLumaNative("estoque", deps({ reader: slow, config, usage: new MemoryLumaNativeUsage(undefined, () => NOW).for("o", "1") }));
    await new Promise((r) => setTimeout(r, 10));
    expect(lumaInFlight()).toBe(1);
    const begun: string[] = [];
    const usage: LumaNativeUsage = { begin: async () => (begun.push("x"), { ok: true, questionId: "q" }), reads: async () => ({ ok: true }), finish: async () => undefined };
    const { answer } = await askLumaNative("estoque", deps({ config, usage }));
    expect(answer.status).toBe("unavailable");
    expect(begun).toEqual([]);
    release();
    await pending;
    expect(lumaInFlight()).toBe(0);
  });

  it("prazo total: leitura lenta vira 'indisponível' dentro do prazo, e a pergunta é encerrada", async () => {
    const slow = countingReader({ restock: () => new Promise(() => undefined) });
    const finished: string[] = [];
    const usage: LumaNativeUsage = { begin: async () => ({ ok: true, questionId: "q" }), reads: async () => ({ ok: true }), finish: async (id) => void finished.push(id) };
    const started = Date.now();
    const { answer } = await askLumaNative("estoque", deps({ reader: slow, usage, config: { enabled: true, timeoutMs: 150, maxInFlightPerProcess: 4 } }));
    expect(Date.now() - started).toBeLessThanOrEqual(1_000);
    expect(answer.status).toBe("no_data");
    expect(answer.text).toContain("não consegui consultar os dados agora");
    expect(finished).toEqual(["q"]);
  });
});

describe("motor nativo: encerramento dentro do prazo (P2 do Codex na #1405)", () => {
  it("encerramento lento não atrasa a resposta além do prazo; a concessão expira no livro", async () => {
    let finished = false;
    const usage: LumaNativeUsage = {
      begin: async () => ({ ok: true, questionId: "q" }),
      reads: async () => ({ ok: true }),
      finish: () => new Promise((resolve) => setTimeout(() => ((finished = true), resolve()), 400)),
    };
    const started = Date.now();
    const { answer } = await askLumaNative("quantos clientes", deps({ usage, config: { enabled: true, timeoutMs: 80, maxInFlightPerProcess: 4 } }));
    expect(answer.status).toBe("answered");
    expect(Date.now() - started).toBeLessThan(300);
    expect(finished).toBe(false);
    await new Promise((r) => setTimeout(r, 450));
    expect(finished).toBe(true);
  });

  it("encerramento que falha não muda a resposta", async () => {
    const usage: LumaNativeUsage = { begin: async () => ({ ok: true, questionId: "q" }), reads: async () => ({ ok: true }), finish: async () => Promise.reject(new Error("503")) };
    const { answer } = await askLumaNative("quantos clientes", deps({ usage }));
    expect(answer.status).toBe("answered");
  });
});

describe("motor nativo: fuso da organização", () => {
  it("'hoje' e 'amanhã' no fuso da empresa (Manaus) e não no do servidor", async () => {
    const reader = countingReader({ organizationTimeZone: async () => "America/Manaus" });
    const { answer } = await askLumaNative("agenda de amanhã", deps({ reader }));
    expect(answer.sources[0].period).toBe("amanhã, 16/12, fuso America/Manaus");
    expect(reader.calls).toContain("appointments:2026-12-16T04:00:00.000Z|2026-12-17T03:59:59.999Z|");
  });

  it("de madrugada em UTC, 'hoje' ainda é o dia anterior em São Paulo", async () => {
    const reader = countingReader();
    const lateNight = new Date("2026-12-16T01:30:00Z");
    const { answer } = await askLumaNative("agenda de hoje", deps({ reader, now: () => lateNight, usage: new MemoryLumaNativeUsage(undefined, () => lateNight).for("o", "u") }));
    expect(answer.sources[0].period).toBe("hoje, 15/12, horário de Brasília");
  });

  it("fuso ilegível: a agenda fica indisponível (não supõe fuso); o resto responde", async () => {
    const reader = countingReader({ organizationTimeZone: async () => "Fuso/Invalido" });
    const { answer } = await askLumaNative("agenda de hoje e ordens atrasadas", deps({ reader }));
    expect(answer.status).toBe("answered");
    expect(answer.text).toContain("ordens de serviço atrasadas");
    expect(answer.text).toContain("Agenda: não consegui consultar os dados agora.");
    expect(reader.calls.some((c) => c.startsWith("appointments:"))).toBe(false);
  });
});

describe("motor nativo: direitos comerciais (estágios simulados, sem alterar ambiente)", () => {
  const notIncluded = (mode: "inactive" | "shadow" | "enforce"): LumaEntitlements => ({
    enforcement: { active: mode === "enforce", mode },
    modules: [{ id: "gestao_servicos", allowed: false }, { id: "estoque_produtos", allowed: false }],
  });

  it("off/inactive: nada é bloqueado; a recusa que haveria é registrada", async () => {
    const d = deps({ entitlements: async () => notIncluded("inactive") });
    const { answer } = await askLumaNative("estoque e ordens atrasadas", d);
    expect(answer.text).toContain("produtos em ruptura");
    expect(answer.text).toContain("ordens de serviço atrasadas");
    expect(d.events[0].commercial).toMatchObject({ mode: "inactive", blocked: [] });
    expect(d.events[0].commercial?.wouldBlock.sort()).toEqual(["estoque_produtos", "gestao_servicos"]);
  });

  it("sombra: igual a off para o usuário", async () => {
    const d = deps({ entitlements: async () => notIncluded("shadow") });
    const { answer } = await askLumaNative("estoque", d);
    expect(answer.text).toContain("produtos em ruptura");
    expect(d.events[0].commercial).toMatchObject({ mode: "shadow" });
  });

  it("enforce: capacidade de módulo não contratado nem é lida; fatos de módulo saem até de rota do Core", async () => {
    const reader = countingReader();
    const d = deps({ reader, entitlements: async () => notIncluded("enforce") });
    const { answer } = await askLumaNative("estoque e resumo do painel", d);
    expect(reader.calls).not.toContain("restock");
    expect(answer.text).toContain("Reposição de estoque: esse módulo não está incluído no plano da empresa.");
    expect(answer.text).toContain("1.248 clientes cadastrados");
    expect(answer.text).not.toMatch(/ordens de serviço abertas/);
    expect(answer.sources.flatMap((s) => s.facts.map((f) => f.label))).toEqual(["Clientes cadastrados"]);
  });

  it("direitos ilegíveis: falha fechada fora do Core", async () => {
    const reader = countingReader();
    const { answer } = await askLumaNative("estoque e quantos clientes", deps({ reader, entitlements: async () => Promise.reject(new Error("500")) }));
    expect(reader.calls).not.toContain("restock");
    expect(answer.text).toContain("1.248 clientes cadastrados");
    expect(answer.text).toContain("Reposição de estoque: não consegui consultar os dados agora.");
    // As ordens do painel não foram pedidas: nenhum aviso sobre elas.
    expect(answer.text).not.toContain("não pôde ser conferida");
  });

  it("direitos ilegíveis com indicador pedido: o aviso diz que não pôde ser conferido (não 'fora do plano')", async () => {
    const { answer } = await askLumaNative("resumo do painel", deps({ entitlements: async () => Promise.reject(new Error("500")) }));
    expect(answer.text).toContain("1.248 clientes cadastrados");
    expect(answer.text).toContain("Parte dos dados de resumo do painel não pôde ser conferida agora e ficou de fora.");
    expect(answer.text).not.toContain("plano da empresa");
  });

  it("capacidades só do Core não leem os direitos", async () => {
    let read = 0;
    await askLumaNative("quantos clientes temos", deps({ entitlements: async () => (read += 1, allowAll) }));
    expect(read).toBe(1); // resumo do painel também traz ordens (gestão de serviços)
  });
});

describe("Luma L1 — período, saldo e leituras", () => {
  it.each([undefined, null, NaN, Infinity, 1.25])("não apresenta o bruto quando o líquido é %s", async (net) => {
    const reader = countingReader({
      dashboardKpis: async () => ({ ...(await LUMA_EVAL_DEMO_READER.dashboardKpis()), netWeeklyRevenueInCents: net }),
    });
    const { answer } = await askLumaNative("Quanto recebi esta semana?", deps({ reader }));
    expect(answer.sources).toEqual([]);
    expect(answer.text).not.toContain("R$");
    expect(reader.calls).toEqual(["kpis"]);
  });

  it.each([[0, "R$ 0,00"], [-300, "R$ -3,00"], [450, "R$ 4,50"]] as const)("preserva o líquido em centavos (%s)", async (net, value) => {
    const reader = countingReader({
      dashboardKpis: async () => ({ ...(await LUMA_EVAL_DEMO_READER.dashboardKpis()), netWeeklyRevenueInCents: net }),
    });
    const { answer } = await askLumaNative("Quanto recebi?", deps({ reader }));
    expect(answer.sources[0].facts[0]).toMatchObject({ value });
  });

  it("distingue o caixa semanal do saldo em uma pergunta composta", async () => {
    const { answer } = await askLumaNative("Quanto já recebi nessa semana e quanto falta receber?", deps());
    expect(answer.sources.map((source) => source.period)).toEqual(["semana atual, desde domingo no fuso da empresa", "saldo atual"]);
  });

  it("enforce só com gestão de serviços permite o fluxo e bloqueia o agregado antes da leitura", async () => {
    const reader = countingReader();
    const d = deps({ reader, entitlements: async () => ({
      enforcement: { active: true, mode: "enforce" },
      modules: [{ id: "gestao_servicos", allowed: true }, { id: "financeiro", allowed: false }],
    }) });
    const denied = await askLumaNative("inadimplência", d);
    expect(d.events[0].commercial?.blocked).toEqual(["financeiro"]);
    expect(denied.answer.sources).toEqual([]);
    expect(reader.calls).toEqual([]);
    const mixed = await askLumaNative("recebimentos", d);
    expect(reader.calls).toEqual(["kpis"]);
    expect(mixed.answer.sources).toHaveLength(1);
    expect(mixed.answer.text).toContain("líquido de estornos");
    expect(mixed.answer.text).not.toContain("Valor a receber");
  });

  it("saldo atual não lê painel nem herda semana", async () => {
    const reader = countingReader();
    const { answer } = await askLumaNative("Quanto tenho a receber?", deps({ reader }));
    expect(reader.calls).toEqual(["balances"]);
    expect(answer.sources[0].period).toBe("saldo atual");
    expect(answer.text).not.toContain("semana");
  });

  it.each(["agenda depois de amanhã", "agenda daqui a três dias", "agenda no final de semana", "inadimplência nesta semana", "quanto recebi agora", "quanto recebi no mês passado"])("não substitui o período de %s", async (question) => {
    const reader = countingReader();
    const { answer } = await askLumaNative(question, deps({ reader }));
    expect(answer.sources).toEqual([]);
    expect(reader.calls).toEqual([]);
  });

  it("consulta apenas a situação solicitada da agenda", async () => {
    const reader = countingReader();
    await askLumaNative("Quantos agendamentos confirmados hoje?", deps({ reader }));
    expect(reader.calls).toEqual(["tz", expect.stringMatching(/\|CONFIRMED$/)]);
  });
});

describe("admissão e prazos sob carga", () => {
  it("devolve a concessão tardia sem ler ou gravar contexto", async () => {
    const returned: unknown[][] = [];
    let grant!: (value: { ok: true; questionId: string }) => void;
    const usage: LumaNativeUsage = {
      begin: () => new Promise(resolve => { grant = resolve; }),
      reads: async () => { throw new Error("leitura inesperada"); },
      finish: async (...args) => { returned.push(args); },
    };
    const config = { enabled: true, timeoutMs: 50, maxInFlightPerProcess: 1 };
    const result = await askLumaNative("estoque", deps({ config, usage }));
    expect(result.answer.status).toBe("unavailable");
    grant({ ok: true, questionId: "late" });
    await Promise.resolve();
    expect(returned).toEqual([["late"]]);
    expect(lumaInFlight()).toBe(0);
  });
});

describe("motor nativo: P2.4, concessão tardia", () => {
  it("concessão do begin que chega depois do prazo é devolvida e nada é lido", async () => {
    const reader = countingReader();
    const finished: string[] = [];
    let grant: (value: Awaited<ReturnType<LumaNativeUsage["begin"]>>) => void = () => undefined;
    const usage: LumaNativeUsage = {
      begin: () => new Promise((resolve) => { grant = resolve; }),
      reads: async () => ({ ok: true }),
      finish: async (questionId) => { finished.push(questionId); },
    };
    const { answer } = await askLumaNative("agenda de hoje", deps({ reader, usage, config: { enabled: true, timeoutMs: 30, maxInFlightPerProcess: 16 } }));
    expect(answer.status).toBe("unavailable");
    grant({ ok: true, questionId: "late-1" });
    await new Promise((r) => setTimeout(r, 0));
    expect(finished).toEqual(["late-1"]);
    expect(reader.calls).toEqual([]);
  });
});

describe("motor nativo: P2.5, reserva composta e pressão da API", () => {
  /** Livro em memória que devolve as leituras de controle na reserva, como a API com include. */
  function compositeUsage(extra: { entitlements?: LumaEntitlements | null; timeZone?: string | null }) {
    const base = new MemoryLumaNativeUsage(undefined, () => NOW).for("org-a", "user-a");
    const seen: Array<{ count: number; include?: string[] }> = [];
    const usage: LumaNativeUsage = {
      begin: () => base.begin(),
      reads: async (questionId, count, include) => {
        seen.push({ count, include });
        const granted = await base.reads(questionId, count);
        if (!granted.ok) return granted;
        return { ok: true,
          ...(include?.includes("entitlements") && extra.entitlements !== undefined ? { entitlements: extra.entitlements as never } : {}),
          ...(include?.includes("timeZone") && extra.timeZone !== undefined ? { timeZone: extra.timeZone } : {}) };
      },
      finish: (questionId, context) => base.finish(questionId, context),
    };
    return { usage, seen };
  }

  it("usa direitos e fuso da reserva sem chamá-los de novo; contagem de leituras idêntica", async () => {
    const plain = await askLumaNative("estoque e agenda de hoje", deps({ reader: countingReader() }));
    const reader = countingReader();
    let entitlementCalls = 0;
    const { usage, seen } = compositeUsage({ entitlements: allowAll, timeZone: "America/Sao_Paulo" });
    const composed = await askLumaNative("estoque e agenda de hoje", deps({ reader, usage, entitlements: async () => (entitlementCalls++, allowAll) }));
    expect(entitlementCalls).toBe(0);
    expect(reader.calls).not.toContain("tz");
    expect(seen[0].include).toEqual(["entitlements", "timeZone"]);
    expect(seen[0].count).toBe(plain.trace.readsReserved);
    expect(composed.trace.readsUsed).toBe(plain.trace.readsUsed);
    expect(composed.answer.text).toBe(plain.answer.text);
  });

  it("direitos que falharam na reserva: falha fechada fora do Core, como antes", async () => {
    const reader = countingReader();
    const { usage } = compositeUsage({ entitlements: null });
    const { answer } = await askLumaNative("estoque e quantos clientes", deps({ reader, usage, entitlements: async () => allowAll }));
    expect(reader.calls).not.toContain("restock");
    expect(answer.text).toContain("Reposição de estoque: não consegui consultar os dados agora.");
  });

  it("API anterior (sem campos na reserva): volta às leituras separadas", async () => {
    const reader = countingReader();
    let entitlementCalls = 0;
    const { usage } = compositeUsage({});
    await askLumaNative("estoque e agenda de hoje", deps({ reader, usage, entitlements: async () => (entitlementCalls++, allowAll) }));
    expect(entitlementCalls).toBe(1);
    expect(reader.calls).toContain("tz");
  });

  it("begin recusado por pressão da API: indisponível por proteção, sem ler nem encerrar nada", async () => {
    const reader = countingReader();
    let finished = 0;
    const usage: LumaNativeUsage = {
      begin: async () => ({ ok: false, reason: "api_pressure" }),
      reads: async () => ({ ok: true }),
      finish: async () => { finished++; },
    };
    const { answer } = await askLumaNative("agenda de hoje", deps({ reader, usage }));
    expect(answer).toMatchObject({ status: "unavailable", reason: "resource_protection" });
    expect(reader.calls).toEqual([]);
    expect(finished).toBe(0);
  });
});

