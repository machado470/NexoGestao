// Comparação offline de rampas completas em ordem A, B, B, A.
// Não publica entradas, identificadores, caminhos nem conteúdo das conversas.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const users = [10, 50, 100, 500, 1000];
const round = n => Math.round(n * 100) / 100;
function validate(run) {
  assert.equal(run.stopped, null, "Etapa interrompida");
  assert.deepEqual(run.config.STAGES, users);
  assert.equal(run.config.replicas, 2);
  assert.equal(run.config.STAGE_MS, 60000);
  assert.equal(run.config.THINK_MS, 20000);
  assert.equal(run.config.PROBE_USERS, 60);
  assert.equal(run.config.LOAD_START_MS, undefined, "Espalhamento de diagnóstico (LOAD_START_MS) não vale como critério");
  assert.ok(Number.isInteger(run.config.seed));
  assert.deepEqual(run.stages.map(s => s.stage), ["baseline", ...users.map(n => "luma_" + n), "recovery"]);
  for (const stage of run.stages) {
    assert.ok(stage.main.requests > 0 && stage.main.p95 > 0);
    assert.equal(stage.main.http[200], stage.main.requests, "Falha HTTP do painel");
    if (stage.stage === "baseline" || stage.stage === "recovery") continue;
    assert.equal(stage.stage, "luma_" + stage.lumaUsers);
    const { requests, status, http } = stage.luma;
    assert.ok(requests >= stage.lumaUsers);
    assert.equal(http[200], requests, "Falha HTTP da Luma");
    assert.equal((status.answered ?? 0) + (status.no_data ?? 0) + (status.unavailable ?? 0), requests,
      "Resultado inesperado ou cota comercial");
    assert.equal(status.unavailable ?? 0, stage.reasons.resource_protection ?? 0,
      "Indisponibilidade fora da proteção de recursos");
    assert.equal(stage.engine.failedSteps, 0);
    assert.equal(stage.engine.breakerOpen, 0);
    assert.ok(stage.luma.p95 > 0);
  }
}

function summarize(runs) {
  const recoveryRatios = runs.map(r => r.stages.at(-1).main.p95 / r.stages[0].main.p95);
  return {
    recoveryRatios: recoveryRatios.map(round),
    recoveryWithinTarget: recoveryRatios.every(n => n <= 1.5),
    stages: users.map((n, i) => {
      const stages = runs.map(r => r.stages[i+1]);
      const rates = stages.map(s => 100 * (s.luma.status.unavailable ?? 0) / s.luma.requests);
      return {
        users: n, unavailablePct: rates.map(round),
        worstPct: round(Math.max(...rates)),
        withinTarget: rates.every(rate => n <= 100 ? rate === 0 : rate < (n === 500 ? 5 : 10)),
        lumaP95: stages.map(s => s.luma.p95), mainP95: stages.map(s => s.main.p95),
      };
    }),
  };
}

export function compare(runs) {
  assert.equal(runs.length, 4, "Forneça quatro rampas na ordem A B B A");
  for (const run of runs) {
    validate(run);
    assert.deepEqual(run.config, runs[0].config, "Perfis diferentes");
  }
  return { reference: summarize([runs[0], runs[3]]), candidate: summarize([runs[1], runs[2]]) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runs = process.argv.slice(2).map(path => JSON.parse(readFileSync(path, "utf8")));
  console.log(JSON.stringify(compare(runs), null, 2));
}
