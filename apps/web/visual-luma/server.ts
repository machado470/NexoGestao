/**
 * Captura visual da Luma L1-B — BFF de demonstração (branch temporária, fora da PR).
 *
 * Usa a rota REAL `createLumaRouter` (mesma `luma.status` e `luma.ask`, mesmo fluxo `askLuma`,
 * mesmas ferramentas e a mesma verificação de números). Só três peças são simuladas:
 * - modelo: determinístico, sem provedor e sem custo;
 * - leitor: dados fictícios do conjunto de avaliação (`LUMA_EVAL_DEMO_READER`);
 * - livro de uso: `MemoryLumaUsageLedger` (mesmas regras do livro da API).
 * O cenário vem do cookie `luma_demo`.
 */
import { createServer } from "node:http";
import { createHTTPHandler } from "@trpc/server/adapters/standalone";
import { router } from "../server/_core/trpc";
import { createLumaRouter } from "../server/routers/luma";
import type { LumaModel } from "../server/luma/engine";
import { LUMA_EVAL_DEMO_READER, LUMA_EVAL_DEMO_READER_RESTRICTED } from "../server/luma/eval-set";
import { MemoryLumaUsageLedger, type LumaUsageLedger } from "../server/luma/limits";

const cookies = (header: unknown) =>
  Object.fromEntries(
    String(header ?? "")
      .split(";")
      .map((part) => part.trim().split("="))
      .filter((pair) => pair.length === 2),
  ) as Record<string, string>;

const scenarioOf = (ctx: any) => cookies(ctx.req?.headers?.cookie).luma_demo ?? "on";
const runOf = (ctx: any) => cookies(ctx.req?.headers?.cookie).luma_run ?? "run";

const pick = (question: string) => {
  const q = question.toLowerCase();
  if (/receb|financ|cobran/.test(q)) return "recebimentos";
  if (/agenda|atendimento/.test(q)) return "agenda";
  if (/estoque|repor/.test(q)) return "estoque";
  if (/ordens|os\b|serviço/.test(q)) return "ordens_servico";
  return "resumo_painel";
};

const templates: Record<string, (f: any[]) => string> = {
  recebimentos: (f) =>
    `Nesta semana você recebeu ${f[0].valor} [f1], em ${f[1].valor} pagamentos [f2]. Ainda há ${f[2].valor} a receber [f3] e ${f[3].valor} cobranças vencidas [f4], que somam ${f[4].valor} [f5].`,
  agenda: (f) => `Hoje há ${f[0].valor} atendimentos na agenda [f1]: ${f[1].valor} confirmados [f2] e ${f[2].valor} ainda sem confirmação [f3].`,
  ordens_servico: (f) => `Você tem ${f[0].valor} ordens de serviço abertas [f1], ${f[1].valor} em andamento [f2] e ${f[2].valor} atrasadas [f3].`,
  estoque: (f) => `${f[0].valor} produtos estão em ruptura [f1] e ${f[1].valor} abaixo do mínimo [f2].`,
  resumo_painel: (f) => `Você tem ${f[0].valor} clientes cadastrados [f1] e ${f[1].valor} ordens de serviço abertas [f2].`,
};

/** Modelo simulado: escolhe a ferramenta pela pergunta e redige a partir dos fatos, citando cada um. */
function simulatedModel(scenario: string): LumaModel {
  return {
    async complete({ messages, tools }) {
      if (scenario === "pending") await new Promise(() => undefined);
      const user = messages.find((m) => m.role === "user")!.content;
      if (tools) return { text: "", toolCalls: [{ name: pick(user), arguments: JSON.stringify({ periodo: "hoje" }) }], totalTokens: 420 };
      const payload = JSON.parse(user);
      const tool = pick(payload.pergunta);
      return { text: templates[tool](payload.fatos), toolCalls: [], totalTokens: 380 };
    },
  };
}

const ledgers = new Map<string, MemoryLumaUsageLedger>();
function usageFor(scenario: string, run: string): LumaUsageLedger {
  if (scenario === "unavailable") {
    const down = async () => {
      throw new Error("503 Controle de uso da Luma indisponível.");
    };
    return { reserveQuestion: down, reserveTokens: down, settleTokens: async () => undefined };
  }
  const key = `${scenario}|${run}`;
  if (!ledgers.has(key)) {
    ledgers.set(key, new MemoryLumaUsageLedger({ maxQuestionsPerUserPerDay: scenario === "limit" ? 1 : 30, maxTokensPerOrganizationPerMonth: 200_000 }));
  }
  return ledgers.get(key)!.for("org-demo", "user-demo");
}

let current = "on";
const luma = createLumaRouter({
  model: { complete: (request) => simulatedModel(current).complete(request) },
  config: () => ({ enabled: current !== "off", maxOutputTokens: 600, timeoutMs: 20_000 }),
  reader: (ctx: any) => (ctx.user.role === "ADMIN" || ctx.user.role === "MANAGER" ? LUMA_EVAL_DEMO_READER : LUMA_EVAL_DEMO_READER_RESTRICTED),
  usage: (ctx: any) => usageFor(scenarioOf(ctx), runOf(ctx)),
  now: () => new Date(),
  log: (event) => console.log(JSON.stringify(event)),
});

const appRouter = router({ luma });

const handler = createHTTPHandler({
  router: appRouter,
  createContext: ({ req, res }) => {
    const scenario = scenarioOf({ req });
    current = scenario;
    const role = scenario === "staff" ? "STAFF" : "ADMIN";
    return { req, res, user: { token: "demo-token", validated: true, id: "user-demo", organizationId: "org-demo", role } } as any;
  },
});

createServer((req, res) => {
  const scenario = cookies(req.headers.cookie).luma_demo ?? "on";
  if (scenario === "offline" && req.url?.includes("luma.ask")) {
    res.statusCode = 502;
    res.end("Bad Gateway");
    return;
  }
  req.url = (req.url ?? "").replace(/^\/api\/trpc/, "") || "/";
  handler(req, res);
}).listen(3999, "127.0.0.1", () => console.log("luma visual BFF on :3999"));
