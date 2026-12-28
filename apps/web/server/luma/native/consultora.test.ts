/**
 * §15.9 — evolução da Consultora (L1): orientação operacional, comparação explícita de períodos,
 * pedidos de previsão e a distinção entre zero, sem dados, sem permissão e indisponível.
 * Exemplos fora do conjunto de avaliação (`eval-cases.ts`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { askLumaNative } from "./engine";
import { EVAL_NOW, evalReaderFor } from "./eval-harness";
import { LUMA_GUIDE_TOPICS, guideTopicFor, isHowTo } from "./guide";
import { interpretQuestion } from "./interpret";
import { LUMA_PLAN_READ_BUDGET, planQuestion, readsFor } from "./plan";
import { parseContext, serializeContext, turnFromPlan } from "./context";
import { readLumaNativeConfig } from "./config";
import { MemoryLumaNativeUsage } from "./usage";

const plan = (q: string, role: "ADMIN" | "STAFF" = "ADMIN") => planQuestion(interpretQuestion(q), role);
let n = 0;
async function ask(q: string, role: "ADMIN" | "STAFF" = "ADMIN") {
  n += 1;
  return askLumaNative(q, {
    config: { ...readLumaNativeConfig({}), enabled: true },
    reader: evalReaderFor(role),
    usage: new MemoryLumaNativeUsage(undefined, () => EVAL_NOW).for("org-consultora", `u${n}`),
    entitlements: async () => ({ enforcement: { active: false, mode: "inactive" }, modules: [] }) as never,
    role,
    now: () => EVAL_NOW,
    log: () => undefined,
  });
}

describe("orientação operacional (telas que já existem)", () => {
  it("'como/onde + verbo' com tópico vira orientação; 'como está' continua consulta", () => {
    expect(plan("como cadastro um cliente?")).toMatchObject({ kind: "guide", guide: "clientes" });
    expect(plan("onde vejo o estoque")).toMatchObject({ kind: "guide", guide: "estoque" });
    expect(plan("me ajuda a criar uma ordem de serviço")).toMatchObject({ kind: "guide", guide: "ordens_servico" });
    expect(plan("como faço para emitir uma cobrança")).toMatchObject({ kind: "guide", guide: "financeiro" });
    expect(plan("como crio uma OS?")).toMatchObject({ kind: "guide", guide: "ordens_servico" });
    expect(plan("onde vejo os clientes")).toMatchObject({ kind: "guide", guide: "clientes" });
    expect(plan("como está a agenda de hoje?").kind).toBe("answer");
    expect(plan("como estão as cobranças?").kind).toBe("answer");
    expect(isHowTo("quantos clientes eu tenho")).toBe(false);
  });

  it("pedido de ação sem tópico conhecido continua recusa de ação; assunto interno continua fora do escopo", () => {
    expect(plan("crie um relatório")).toMatchObject({ kind: "out_of_scope", outOfScope: "action" });
    expect(plan("como vejo a senha do banco de dados?")).toMatchObject({ kind: "out_of_scope", outOfScope: "internal" });
    expect(guideTopicFor("como faço um bolo")).toBeNull();
  });

  it("a resposta aponta menu, rota e botão, não lê dados e diz que não executa", async () => {
    const { answer, trace } = await ask("como cadastro um cliente?");
    expect(answer.status).toBe("answered");
    expect(answer.text).toContain("Operação → Clientes (/customers)");
    expect(answer.text).toContain('"Novo cliente"');
    expect(answer.text).toMatch(/não faço essa ação/);
    expect(answer.sources).toEqual([]);
    expect(trace.readsUsed).toBe(0);
  });

  it("o botão citado é o da operação pedida; sem botão para ela, só a tela (P2 do Codex na #1408)", async () => {
    const cancel = await ask("como cancelo um agendamento?");
    expect(cancel.answer.text).toContain('"Cancelar agendamento"');
    expect(cancel.answer.text).not.toContain("Novo agendamento");
    expect((await ask("como remarco um agendamento")).answer.text).toContain('"Editar / Remarcar"');
    expect((await ask("onde vejo os agendamentos")).answer.text).not.toMatch(/Na tela, use/);
    const del = await ask("como excluo um cliente?");
    expect(del.answer.text).toContain("Operação → Clientes");
    expect(del.answer.text).not.toContain("Novo cliente");
  });

  it("cada tópico aponta rota e botão que existem no código do cliente (a orientação não fica velha)", () => {
    const client = join(__dirname, "../../../client/src");
    const app = readFileSync(join(client, "App.tsx"), "utf8");
    // O menu é formado pelos itens diretos e pelas áreas com abas internas.
    const menu = ["components/MainLayout.tsx", "lib/navigation-areas.ts"].map((file) => readFileSync(join(client, file), "utf8")).join("\n");
    for (const topic of LUMA_GUIDE_TOPICS) {
      expect(app.includes(`path="${topic.route}"`)).toBe(true);
      expect(menu.includes(`"${topic.route}"`)).toBe(true);
      const sources = topic.sources.map((s) => readFileSync(join(client, s), "utf8")).join("\n");
      for (const action of [...topic.actions, ...Object.values(topic.operations ?? {}).flat()]) expect(sources.includes(action)).toBe(true);
    }
  });
});

describe("comparação explícita de períodos", () => {
  it("com 'compare/vs/diferença entre' e dois períodos que a fonte tem: duas leituras lado a lado", async () => {
    expect(plan("compare a agenda de hoje com amanhã").steps.map((s) => s.period)).toEqual(["hoje", "amanha"]);
    expect(plan("agenda hoje vs amanhã").compared).toBe(true);
    const { answer, trace } = await ask("qual a diferença entre a agenda de hoje e de amanhã");
    expect(answer.status).toBe("answered");
    expect(answer.text).toMatch(/Agenda de hoje:[\s\S]*Agenda de amanhã:/);
    expect(trace.verification).toBe("ok");
    // Uma fonte por período: os números de amanhã não ficam sob o período de hoje.
    expect(answer.sources).toHaveLength(2);
    expect(new Set(answer.sources.map((src) => src.period)).size).toBe(2);
    const ids = answer.sources.map((src) => src.facts.map((f) => f.id));
    expect(ids[0].some((id) => ids[1].includes(id))).toBe(false);
  });

  it("a comparação vira contexto válido (ida e volta), para a pergunta seguinte não perder a referência", () => {
    const q = "compare a agenda de hoje com amanhã";
    const turn = turnFromPlan(plan(q), interpretQuestion(q), EVAL_NOW.getTime());
    expect(turn).toMatchObject({ c: ["agenda"], p: ["hoje"] });
    const parsed = parseContext(serializeContext({ v: 1, turns: [turn!] }), EVAL_NOW.getTime());
    expect(parsed?.turns).toHaveLength(1);
  });

  it("comparação respeita o orçamento de leituras por pergunta (P2 do Codex na #1408)", async () => {
    for (const q of ["compare a agenda de hoje com amanhã e mostre o estoque", "estoque e agenda de hoje vs amanhã", "compare a agenda de hoje com amanhã, o estoque e as cobranças"]) {
      const p = plan(q);
      expect(readsFor(p.steps)).toBeLessThanOrEqual(LUMA_PLAN_READ_BUDGET);
      const { answer } = await ask(q);
      expect(answer.status).not.toBe("limit");
    }
  });

  it("sem palavra de comparação, dois períodos continuam pedindo esclarecimento (L1-D1 preservado)", () => {
    expect(plan("agenda de hoje e amanhã").kind).toBe("clarify");
  });

  it("período sem fonte não é trocado por outro", () => {
    expect(plan("ordens de serviço de hoje comparado com ontem").kind).toBe("clarify");
    expect(plan("cobranças vencidas comparado com o mês passado").kind).toBe("unsupported_period");
  });
});

describe("previsão e o que não existe", () => {
  it("'prever/projetar' é previsão (fora do escopo), não consulta", () => {
    expect(plan("pode prever meu faturamento")).toMatchObject({ kind: "out_of_scope", outOfScope: "projection" });
    expect(plan("projete as cobranças do mês")).toMatchObject({ kind: "out_of_scope", outOfScope: "projection" });
  });

  it("distingue sem permissão (recusa sem números) de consulta com resposta", async () => {
    const refused = await ask("quanto recebi esta semana?", "STAFF");
    expect(refused.answer.status).toBe("no_data");
    expect(refused.answer.sources).toEqual([]);
    expect(refused.answer.text).not.toMatch(/\d/);
  });
});
