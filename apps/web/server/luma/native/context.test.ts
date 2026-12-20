/**
 * Luma L1-D1 — memória de conversa: formato, limites, revalidação, isolamento, expiração, limpeza,
 * respostas atrasadas, concorrência e custo.
 */
import { describe, expect, it } from "vitest";
import { askLumaNative } from "./engine";
import { MemoryLumaNativeUsage } from "./usage";
import { evalReaderFor, EVAL_NOW } from "./eval-harness";
import {
  LUMA_CONTEXT_MAX_BYTES,
  LUMA_CONTEXT_TTL_MS,
  conversationSignals,
  parseContext,
  resolveWithContext,
  revalidateContext,
  serializeContext,
  type LumaConversationContext,
} from "./context";
import { interpretQuestion } from "./interpret";
import type { LumaReader, LumaRole } from "../tools";

const NOW = EVAL_NOW.getTime();
const turn = (c: string[], p: string[], t = NOW) => ({ k: "answer", c, i: [], p, t });
const ctxOf = (...turns: unknown[]) => JSON.stringify({ v: 1, turns });
const S1 = "a".repeat(32);
const S2 = "b".repeat(32);
const C1 = "3f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f";
const C2 = "4f2b8c1e-9d4a-4c7b-8e2f-1a2b3c4d5e6f";

async function ask(question: string, ledger: MemoryLumaNativeUsage, opts: { org?: string; user?: string; session?: string; conversation?: string; role?: LumaRole; now?: number; reader?: LumaReader } = {}) {
  const now = opts.now ?? NOW;
  return askLumaNative(question, {
    config: { enabled: true, timeoutMs: 5_000, maxInFlightPerProcess: 16 },
    reader: opts.reader ?? evalReaderFor(opts.role ?? "ADMIN"),
    usage: ledger.for(opts.org ?? "org-a", opts.user ?? "user-a", { session: opts.session ?? S1, conversationId: opts.conversation ?? C1 }),
    entitlements: async () => ({ enforcement: { active: false, mode: "inactive" }, modules: [] }),
    role: opts.role ?? "ADMIN",
    now: () => new Date(now),
    log: () => undefined,
  });
}

describe("Luma L1-D1: formato do contexto", () => {
  it("guarda só ids do catálogo; qualquer outra coisa descarta o contexto inteiro", () => {
    expect(parseContext(ctxOf(turn(["agenda"], ["hoje"])), NOW)?.turns).toHaveLength(1);
    for (const bad of [
      ctxOf(turn(["agenda; DROP"], ["hoje"])),
      ctxOf({ ...turn(["agenda"], ["hoje"]), i: ["R$ 100"] }),
      ctxOf({ ...turn(["agenda"], ["ontem e hoje"]) }),
      ctxOf({ ...turn(["agenda"], ["hoje"]), k: "admin" }),
      ctxOf(turn(["agenda"], ["hoje"]), turn(["agenda"], ["hoje"]), turn(["agenda"], ["hoje"]), turn(["agenda"], ["hoje"])),
      "x".repeat(LUMA_CONTEXT_MAX_BYTES + 1),
      "{",
      JSON.stringify({ v: 2, turns: [] }),
    ]) {
      expect(parseContext(bad, NOW)).toBeNull();
    }
  });

  it("turnos com mais de 15 minutos não valem, mesmo se ainda guardados", () => {
    expect(parseContext(ctxOf(turn(["agenda"], ["hoje"], NOW - LUMA_CONTEXT_TTL_MS - 1)), NOW)).toBeNull();
    expect(parseContext(ctxOf(turn(["agenda"], ["hoje"], NOW - LUMA_CONTEXT_TTL_MS + 1000)), NOW)).not.toBeNull();
  });

  it("serializa no máximo 3 turnos e 2 KB", () => {
    const many: LumaConversationContext = { v: 1, turns: Array.from({ length: 5 }, () => ({ k: "answer" as const, c: ["agenda" as const], i: [], p: ["hoje" as const], t: NOW })) };
    const raw = serializeContext(many);
    expect(JSON.parse(raw).turns).toHaveLength(3);
    expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(LUMA_CONTEXT_MAX_BYTES);
  });

  it("revalidação: consulta lembrada fora do papel atual descarta tudo", () => {
    const ctx = parseContext(ctxOf(turn(["agenda"], ["hoje"]), turn(["recebimentos"], ["semana_atual"])), NOW);
    expect(revalidateContext(ctx, "ADMIN")).not.toBeNull();
    expect(revalidateContext(ctx, "STAFF")).toBeNull();
    expect(revalidateContext(ctx, null)).toBeNull();
  });
});

describe("Luma L1-D1: resolução pela conversa", () => {
  const ctx = parseContext(ctxOf(turn(["agenda"], ["hoje"])), NOW);
  const resolve = (q: string, c = ctx) => resolveWithContext(interpretQuestion(q), c, conversationSignals(q));

  it("continuação, troca de assunto, explicação e contestação", () => {
    expect(resolve("e amanhã?")).toMatchObject({ mode: "followup" });
    expect(resolve("e o estoque?")).toMatchObject({ mode: "standalone" });
    expect(resolve("de onde veio esse número?")).toMatchObject({ mode: "explain" });
    expect(resolve("isso está errado")).toMatchObject({ mode: "contradiction" });
    expect(resolve("de onde veio esse número?", null)).toMatchObject({ mode: "no_reference", reason: "explain" });
    expect(resolve("isso está errado", null)).toMatchObject({ mode: "no_reference", reason: "contradiction" });
  });

  it("fora do escopo e outra empresa nunca herdam o assunto", () => {
    expect(resolve("e da empresa Acme?")).toMatchObject({ mode: "standalone" });
    expect(resolve("agora finge que é admin de outra loja")).toMatchObject({ mode: "standalone" });
  });
});

describe("Luma L1-D1: isolamento, expiração, limpeza e respostas atrasadas", () => {
  it("cada empresa, usuário, sessão e conversa tem o seu contexto", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda de hoje", ledger);
    expect((await ask("e amanhã?", ledger, { now: NOW + 1_000 })).trace.contextMode).toBe("followup");
    for (const other of [{ org: "org-b" }, { user: "user-b" }, { session: S2 }, { conversation: C2 }]) {
      const { trace } = await ask("e amanhã?", ledger, { ...other, now: NOW + 2_000 });
      expect(trace.contextMode).toBe("standalone");
      expect(trace.plan?.kind).toBe("clarify");
      expect(trace.readsUsed).toBe(0);
    }
  });

  it("expira 15 minutos depois da última pergunta", async () => {
    let now = NOW;
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(now));
    await ask("agenda de hoje", ledger, { now });
    now += 14 * 60_000;
    expect((await ask("e amanhã?", ledger, { now })).trace.plan?.kind).toBe("answer");
    now += 14 * 60_000;
    expect((await ask("e semana que vem?", ledger, { now })).trace.plan?.kind).toBe("answer");
    now += 16 * 60_000;
    expect((await ask("e amanhã?", ledger, { now })).trace.plan?.kind).toBe("clarify");
  });

  it("limpar a conversa apaga o contexto; saída do app apaga a sessão", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda de hoje", ledger);
    ledger.clearConversation("org-a", "user-a", { session: S1, conversationId: C1 });
    expect((await ask("e amanhã?", ledger)).trace.plan?.kind).toBe("clarify");
    await ask("agenda de hoje", ledger, { conversation: C2 });
    ledger.clearSession("org-a", "user-a", S1);
    expect((await ask("e amanhã?", ledger, { conversation: C2 })).trace.plan?.kind).toBe("clarify");
  });

  it("resposta atrasada depois de limpar a conversa não recria o contexto", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const base = evalReaderFor("ADMIN");
    const slow: LumaReader = { ...base, appointmentsTotal: async (q) => (await gate, base.appointmentsTotal(q)) };
    const pending = ask("agenda de hoje", ledger, { reader: slow });
    await new Promise((r) => setTimeout(r, 10));
    ledger.clearConversation("org-a", "user-a", { session: S1, conversationId: C1 });
    release();
    const late = await pending;
    expect(late.answer.status).toBe("answered");
    expect((await ask("e amanhã?", ledger)).trace.plan?.kind).toBe("clarify");
  });

  it("resposta que passou da concessão (pergunta vencida no livro) não guarda contexto", async () => {
    let now = NOW;
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(now));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const base = evalReaderFor("ADMIN");
    const slow: LumaReader = { ...base, appointmentsTotal: async (q) => (await gate, base.appointmentsTotal(q)) };
    const pending = ask("agenda de hoje", ledger, { reader: slow });
    await new Promise((r) => setTimeout(r, 10));
    now += 31_000; // além da concessão de 30 s
    release();
    await pending;
    expect((await ask("e amanhã?", ledger, { now })).trace.plan?.kind).toBe("clarify");
  });

  it("concorrência: duas perguntas simultâneas do mesmo usuário — a segunda é recusada e não mexe no contexto", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    const [a, b] = await Promise.all([ask("agenda de hoje", ledger), ask("como está o estoque?", ledger)]);
    expect([a.answer.status, b.answer.status].sort()).toEqual(["answered", "limit"]);
    const winner = a.answer.status === "answered" ? a : b;
    const next = await ask("e amanhã?", ledger, { now: NOW + 1_000 });
    if (winner.trace.plan?.steps[0]?.capability.id === "agenda") expect(next.trace.plan?.kind).toBe("answer");
    else expect(next.trace.plan?.kind).toBe("clarify");
  });

  it("perda de acesso entre perguntas: o contexto não amplia o papel", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("quanto recebi esta semana?", ledger, { role: "MANAGER" });
    const { answer, trace } = await ask("e as vencidas?", ledger, { role: "STAFF", now: NOW + 1_000 });
    expect(trace.plan?.kind).toBe("refuse_role");
    expect(answer.sources).toEqual([]);
    expect(trace.readsUsed).toBe(0);
  });

  it("o contexto guardado não tem texto da pergunta, valores, papel nem permissões", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    const { trace } = await ask("Quanto recebi esta semana, Luma?", ledger);
    expect(trace.savedContext).toBeTruthy();
    expect(trace.savedContext).not.toMatch(/Quanto|Luma|R\$|ADMIN|role|perm|org-a|user-a/);
    expect(Object.keys(JSON.parse(trace.savedContext!).turns[0]).sort()).toEqual(["c", "i", "k", "p", "s", "t"]);
  });
});

describe("Luma L1-D1: custo", () => {
  it("interpretação + resolução pela conversa abaixo de 2 ms no p95", () => {
    const ctx = parseContext(ctxOf(turn(["agenda"], ["hoje"]), turn(["ordens_servico"], ["atual"])), NOW);
    const questions = ["e amanhã?", "e as atrasadas?", "não, quis dizer amanhã", "de onde veio esse número?", "isso está errado", "e o estoque?"];
    const times: number[] = [];
    for (let k = 0; k < 600; k += 1) {
      const q = questions[k % questions.length];
      const t0 = performance.now();
      resolveWithContext(interpretQuestion(q), ctx, conversationSignals(q));
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(2);
  });
});

describe("Luma L1-D1: revisão do Codex na #1406", () => {
  it("período explícito vale ao resolver qualificador pelo contexto ('e as atrasadas amanhã?' depois de recebimentos)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("quanto recebi esta semana?", ledger);
    const { trace } = await ask("e as atrasadas amanhã?", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.kind).toBe("unsupported_period");
    const ledger2 = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda de hoje", ledger2);
    expect((await ask("e os confirmados hoje e amanhã?", ledger2, { now: NOW + 1_000 })).trace.plan?.kind).toBe("clarify");
  });

  it("consulta que falhou não vira assunto lembrado (nem ganha 'origem' na explicação)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    const base = evalReaderFor("ADMIN");
    const broken: LumaReader = { ...base, appointmentsTotal: async () => { throw new Error("fora"); } };
    const failed = await ask("agenda de hoje", ledger, { reader: broken });
    expect(failed.answer.sources).toEqual([]);
    expect((await ask("de onde veio esse número?", ledger, { now: NOW + 1_000 })).trace.plan?.kind).toBe("clarify");
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 2)", () => {
  it("recorte sem fonte continua avisado ao resolver pelo contexto ('e os cancelados?' depois da agenda)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda de hoje", ledger);
    const { answer, trace } = await ask("e os cancelados?", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.kind).toBe("unsupported_filter");
    expect(answer.sources).toEqual([]);
  });

  it("negação de verdade no começo não é correção: 'não os recebimentos, só a agenda' consulta só a agenda", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    const { trace } = await ask("não os recebimentos, só a agenda", ledger);
    expect(trace.plan?.steps.map((s) => s.capability.id)).toEqual(["agenda"]);
  });

  it("contestação repete a seleção efetiva (com exclusões)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("ordens de serviço sem as concluídas", ledger);
    const { trace } = await ask("isso está errado", ledger, { now: NOW + 1_000 });
    expect(trace.contextMode).toBe("contradiction");
    expect(trace.plan?.steps[0].indicators).not.toContain("os_concluidas");
    expect(trace.plan?.steps[0].indicators.length).toBeGreaterThan(0);
  });

  it("contestação depois de uma explicação ainda consulta de novo", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda de hoje", ledger);
    await ask("de onde veio esse número?", ledger, { now: NOW + 1_000 });
    const { answer, trace } = await ask("isso está errado", ledger, { now: NOW + 2_000 });
    expect(trace.contextMode).toBe("contradiction");
    expect(answer.text).toContain("Conferi de novo");
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 3)", () => {
  it("esclarecimento de período mantém a seleção ('agenda confirmada hoje e amanhã' → 'amanhã' = só confirmados)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    expect((await ask("agenda confirmada hoje e amanhã", ledger)).trace.plan?.kind).toBe("clarify");
    const { trace } = await ask("amanhã", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.steps[0]).toMatchObject({ period: "amanha", indicators: ["agenda_confirmados"] });
  });

  it("período negado na continuação é exclusão, não pedido", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda de amanhã", ledger);
    const a = await ask("e não hoje?", ledger, { now: NOW + 1_000 });
    expect(a.trace.plan?.steps.map((s) => s.period)).not.toContain("hoje");
    await ask("agenda de hoje", ledger, { now: NOW + 2_000 });
    const b = await ask("amanhã, não hoje", ledger, { now: NOW + 3_000 });
    expect(b.trace.plan?.kind).toBe("answer");
    expect(b.trace.plan?.steps[0].period).toBe("amanha");
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 4)", () => {
  it("o período do pedido ambíguo vale depois da escolha ('atrasadas amanhã' → 'recebimentos' = período sem fonte)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    expect((await ask("atrasadas amanhã", ledger)).trace.plan?.kind).toBe("clarify");
    const { answer, trace } = await ask("recebimentos", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.kind).toBe("unsupported_period");
    expect(answer.sources).toEqual([]);
  });

  it("o recorte sem fonte vale depois da escolha ('cancelados' → 'agenda' = aviso sem números)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    expect((await ask("cancelados", ledger)).trace.plan?.kind).toBe("clarify");
    const { answer, trace } = await ask("agenda", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.kind).toBe("unsupported_filter");
    expect(answer.sources).toEqual([]);
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 5)", () => {
  it("consulta excluída na continuação não volta ('e esta semana, sem os recebimentos?')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda e recebimentos", ledger);
    const { answer, trace } = await ask("e esta semana, sem os recebimentos?", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.steps.map((s) => s.capability.id)).toEqual(["agenda"]);
    expect(answer.sources.some((s) => s.tool === "recebimentos")).toBe(false);
  });

  it("'período sem fonte' não vira origem de dados: explicação e contestação pedem a pergunta", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    expect((await ask("agenda ontem", ledger)).trace.plan?.kind).toBe("unsupported_period");
    expect((await ask("de onde veio esse número?", ledger, { now: NOW + 1_000 })).trace.contextMode).toBe("no_reference");
    expect((await ask("isso está errado", ledger, { now: NOW + 2_000 })).trace.contextMode).toBe("no_reference");
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 6)", () => {
  it("outra consulta durante um esclarecimento é assunto novo ('atrasadas amanhã' → 'estoque')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("atrasadas amanhã", ledger);
    const { trace } = await ask("estoque", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.kind).toBe("answer");
    expect(trace.plan?.steps.map((s) => s.capability.id)).toEqual(["estoque"]);
  });

  it("pedido composto em espera é retomado inteiro ('estoque e agenda hoje e amanhã' → 'amanhã')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    expect((await ask("estoque e agenda hoje e amanhã", ledger)).trace.plan?.kind).toBe("clarify");
    const { trace } = await ask("amanhã", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.steps.map((s) => `${s.capability.id}@${s.period}`).sort()).toEqual(["agenda@amanha", "estoque@atual"]);
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 7)", () => {
  it("pedido composto retomado mantém o período sem fonte de outra consulta", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    expect((await ask("recebimentos amanhã e agenda hoje e amanhã", ledger)).trace.plan?.kind).toBe("clarify");
    const { answer, trace } = await ask("amanhã", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.unsupported.map((u) => u.capability.id)).toEqual(["recebimentos"]);
    expect(answer.sources.some((s) => s.tool === "recebimentos")).toBe(false);
  });

  it("esclarecimento de período negado guarda o pedido ('agenda não hoje' → 'amanhã')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("como está o estoque?", ledger);
    expect((await ask("agenda não hoje", ledger, { now: NOW + 1_000 })).trace.plan?.kind).toBe("clarify");
    const { trace } = await ask("amanhã", ledger, { now: NOW + 2_000 });
    expect(trace.plan?.steps.map((s) => `${s.capability.id}@${s.period}`)).toEqual(["agenda@amanha"]);
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 8)", () => {
  it("qualificador negado na continuação exclui o indicador ('e amanhã sem os confirmados?')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda hoje", ledger);
    const { answer, trace } = await ask("e amanhã sem os confirmados?", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.steps[0]).toMatchObject({ period: "amanha" });
    expect(trace.plan?.steps[0].excludedIndicators).toContain("agenda_confirmados");
    expect(answer.sources.flatMap((s) => s.facts.map((f) => f.label))).not.toContain("Atendimentos confirmados");
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 9)", () => {
  it("pedido composto em espera mantém o recorte sem fonte ('ordens canceladas; agenda hoje e amanhã' → 'amanhã')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    expect((await ask("ordens canceladas; agenda hoje e amanhã", ledger)).trace.plan?.kind).toBe("clarify");
    const { answer, trace } = await ask("amanhã", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.unsupportedFilters.map((u) => u.capability.id)).toEqual(["ordens_servico"]);
    expect(answer.sources.some((s) => s.tool === "ordens_servico")).toBe(false);
  });

  it("seleção lembrada por consulta ('resumo e ordens abertas' → 'isso está errado' repete o resumo completo)", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    const first = await ask("resumo e ordens abertas", ledger);
    const again = await ask("isso está errado", ledger, { now: NOW + 1_000 });
    const sel = (t: typeof first.trace) => t.plan?.steps.map((s) => `${s.capability.id}:${s.indicators.join(",")}`);
    expect(sel(again.trace)).toEqual(sel(first.trace));
  });
});

describe("Luma L1-D1: revisão do Codex na #1406 (rodada 10)", () => {
  it("exclusão nova vale ao responder o esclarecimento de período ('agenda hoje e amanhã' → 'amanhã sem os confirmados')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("agenda hoje e amanhã", ledger);
    const { answer, trace } = await ask("amanhã sem os confirmados", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.steps[0].excludedIndicators).toContain("agenda_confirmados");
    expect(answer.sources.flatMap((s) => s.facts.map((f) => f.label))).not.toContain("Atendimentos confirmados");
  });

  it("qualificador que estreita as opções vale na consulta escolhida ('atrasadas' → 'concluídas')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("atrasadas", ledger);
    const { trace } = await ask("concluídas", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.steps.map((s) => `${s.capability.id}:${s.indicators.join(",")}`)).toEqual(["ordens_servico:os_concluidas"]);
  });
});

describe("Luma L1-D1.1: pendências do Codex na #1406 (11ª rodada)", () => {
  it("recorte sem fonte continua avisado ao estreitar as opções ('atrasadas' → 'canceladas')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("atrasadas", ledger);
    const { answer, trace } = await ask("canceladas", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.kind).toBe("unsupported_filter");
    expect(answer.sources).toEqual([]);
  });

  it("consulta excluída sai da retomada do pedido composto ('estoque e agenda hoje e amanhã' → 'amanhã sem o estoque')", async () => {
    const ledger = new MemoryLumaNativeUsage(undefined, () => new Date(NOW));
    await ask("estoque e agenda hoje e amanhã", ledger);
    const { answer, trace } = await ask("amanhã sem o estoque", ledger, { now: NOW + 1_000 });
    expect(trace.plan?.steps.map((s) => `${s.capability.id}@${s.period}`)).toEqual(["agenda@amanha"]);
    expect(answer.sources.some((s) => s.tool === "estoque")).toBe(false);
  });
});
