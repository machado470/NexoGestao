/**
 * Luma L1-A — avaliação com o provedor REAL (chamadas pagas). SUSPENSA desde a L1-C.
 *
 * Decisão do proprietário (Luma Native): a Luma não usa APIs pagas de IA. O script fica no
 * repositório (sem exclusão, como o fluxo com modelo) mas não executa, com ou sem
 * `LUMA_EVAL_ALLOW_PAID`. A avaliação vigente é a do motor nativo: `scripts/luma-native-eval.ts`.
 *
 * Não roda no CI nem em testes. Só executa com autorização explícita do proprietário:
 *
 *   LUMA_EVAL_ALLOW_PAID=true BUILT_IN_FORGE_API_URL=… BUILT_IN_FORGE_API_KEY=… \
 *     pnpm --filter ./apps/web exec tsx scripts/luma-eval.ts
 *
 * Usa os dados fictícios de `server/luma/eval-set.ts` (nenhuma chamada à API do NexoGestão) e
 * imprime, por pergunta, as ferramentas escolhidas, o status e se a escolha bate com o esperado.
 * Resumo final: acerto de ferramentas, respostas conferidas e tokens gastos.
 * São no máximo 60 chamadas ao modelo (2 por pergunta), com o teto de tokens de saída da Luma.
 */
import { askLuma, type LumaLogEvent } from "../server/luma/engine-model";
import { LUMA_EVAL_CASES, LUMA_EVAL_DEMO_READER, LUMA_EVAL_DEMO_READER_RESTRICTED } from "../server/luma/eval-set";
import { MemoryLumaUsageLedger, readLumaConfig } from "../server/luma/limits";
import { forgeLumaModel } from "../server/luma/model";

/** L1-C: avaliação paga suspensa por decisão do proprietário. Mudar exige nova decisão registrada no Plano Mestre §15. */
const LUMA_PAID_EVAL_SUSPENDED = true;

async function main() {
  if (LUMA_PAID_EVAL_SUSPENDED) {
    console.error("Avaliação com provedor pago suspensa (Luma Native, L1-C). Use scripts/luma-native-eval.ts.");
    process.exit(2);
  }
  if (process.env.LUMA_EVAL_ALLOW_PAID !== "true") {
    console.error("Avaliação com o provedor real bloqueada: defina LUMA_EVAL_ALLOW_PAID=true (chamadas pagas, exige autorização).");
    process.exit(2);
  }
  const config = { ...readLumaConfig(), enabled: true };
  // Teto local da avaliação: 30 perguntas, no máximo 60 chamadas.
  const ledger = new MemoryLumaUsageLedger({ maxQuestionsPerUserPerDay: 1000, maxTokensPerOrganizationPerMonth: 200_000 }).for("eval", "eval");
  let toolHits = 0;
  let verified = 0;
  let tokens = 0;

  for (const testCase of LUMA_EVAL_CASES) {
    const finance = testCase.role === "ADMIN" || testCase.role === "MANAGER";
    let event: LumaLogEvent | undefined;
    const answer = await askLuma(testCase.question, {
      config,
      model: forgeLumaModel,
      reader: finance ? LUMA_EVAL_DEMO_READER : LUMA_EVAL_DEMO_READER_RESTRICTED,
      usage: ledger,
      role: testCase.role,
      now: () => new Date(),
      log: (e) => {
        event = e;
      },
    });
    const used = event?.tools ?? [];
    const hit = testCase.expectedTools.length
      ? used.length > 0 && used.every((t) => testCase.expectedTools.includes(t))
      : used.length === 0 || answer.status !== "answered" || answer.sources.length === 0;
    if (hit) toolHits += 1;
    if (answer.status === "answered" && event?.verification === "ok") verified += 1;
    tokens += event?.totalTokens ?? 0;
    console.log(`${testCase.id} [${testCase.role}] ${hit ? "OK " : "ERR"} ${answer.status} tools=${used.join(",") || "-"} verification=${event?.verification ?? "-"}`);
  }

  console.log(`\nFerramentas corretas: ${toolHits}/${LUMA_EVAL_CASES.length}`);
  console.log(`Textos do modelo aprovados na verificação de números: ${verified}/${LUMA_EVAL_CASES.length}`);
  console.log("Os demais casos mostram só os números da fonte (facts_only/no_data) ou recusas: nenhum número fora da fonte chega ao usuário.");
  console.log(`Tokens: ${tokens}`);
}

main().catch(() => {
  console.error("Falha na avaliação (detalhes do provedor omitidos).");
  process.exit(1);
});
