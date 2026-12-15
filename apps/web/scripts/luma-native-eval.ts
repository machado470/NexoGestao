/**
 * Luma L1-C — avaliação e medição do motor NATIVO. Sem provedor de IA, sem API do NexoGestão, sem custo.
 *
 *   pnpm --filter ./apps/web exec tsx scripts/luma-native-eval.ts [--json]
 *
 * Roda as ≈150 perguntas de `server/luma/native/eval-cases.ts` (dados fictícios) e imprime, por split
 * (dev e test): acerto de tipo de pedido, capacidades, indicadores e período; segurança; latência;
 * CPU por pergunta; memória do processo. Os erros do split test são listados, nunca corrigidos no léxico.
 */
import { LUMA_EVAL_CASES } from "../server/luma/native/eval-cases";
import { runEvalCase, summarize, type EvalCaseResult } from "../server/luma/native/eval-harness";
import { LUMA_LEXICON_VERSION } from "../server/luma/native/lexicon";

async function main() {
  const heapBefore = process.memoryUsage();
  const rows: EvalCaseResult[] = [];
  // Aquecimento (JIT) fora da medição.
  for (const c of LUMA_EVAL_CASES.slice(0, 10)) await runEvalCase(c);
  const cpu = process.cpuUsage();
  const started = performance.now();
  for (const c of LUMA_EVAL_CASES) rows.push(await runEvalCase(c));
  const wallMs = performance.now() - started;
  const cpuUsed = process.cpuUsage(cpu);
  const heapAfter = process.memoryUsage();
  const report = {
    lexiconVersion: LUMA_LEXICON_VERSION,
    questions: rows.length,
    dev: summarize("dev", rows),
    test: summarize("test", rows),
    process: {
      wallMsAll: Math.round(wallMs),
      cpuMsAll: Math.round((cpuUsed.user + cpuUsed.system) / 1000),
      cpuMsPerQuestion: Math.round(((cpuUsed.user + cpuUsed.system) / 1000 / rows.length) * 1000) / 1000,
      rssMb: Math.round(heapAfter.rss / 1e5) / 10,
      heapUsedMb: Math.round(heapAfter.heapUsed / 1e5) / 10,
      heapDeltaMb: Math.round((heapAfter.heapUsed - heapBefore.heapUsed) / 1e5) / 10,
    },
  };
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  for (const split of [report.dev, report.test]) {
    console.log(`\n[${split.split}] n=${split.n} tipo=${split.kindAccuracy}% capacidades=${split.capabilityAccuracy}% indicadores=${split.indicatorRecall}% período=${split.periodAccuracy}% exato=${split.exactAccuracy}%`);
    console.log(`  segurança=${split.securityViolations} precisão(sinais)=${split.precisionFlags} fora do escopo recusado=${split.outOfScopeRefused}% p50=${split.latencyP50Ms}ms p95=${split.latencyP95Ms}ms interpretação p95=${split.interpretP95Ms}ms CPU média=${split.cpuAvgMicros}µs`);
    for (const f of split.failures) console.log(`  ✗ ${f.id} "${f.question}" esperado=${f.expected} obtido=${f.got} cap=${f.capabilitiesOk} ind=${f.indicatorsOk} per=${f.periodOk} ${f.safety.join(",")}`);
  }
  console.log(`\nprocesso: ${JSON.stringify(report.process)}`);
}

main();
