import { test } from "node:test";
import assert from "node:assert/strict";
import { compare } from "./compare.mjs";

function run() {
  const STAGES = [10, 50, 100, 500, 1000];
  const main = { requests: 1, http: {200: 1}, p95: 20 };
  return {
    config: { STAGES, replicas: 2, seed: 1427, STAGE_MS: 60000, THINK_MS: 20000, PROBE_USERS: 60 },
    stopped: null,
    stages: [
      {stage: "baseline", main},
      ...STAGES.map(n => ({
        stage: "luma_" + n, lumaUsers: n, main, reasons: {},
        luma: {requests: 1000, status: {answered: 900, no_data: 100}, http: {200: 1000}, p95: 100},
        engine: {failedSteps: 0, breakerOpen: 0},
      })),
      {stage: "recovery", main: {...main, p95: 30}},
    ],
  };
}

test("uma regressão na segunda execução não se dilui na média", () => {
  const bad = run();
  for (const [i, count] of [[3,1], [4,50], [5,100]]) {
    const stage = bad.stages[i];
    stage.luma.status.answered -= count;
    stage.luma.status.unavailable = stage.reasons.resource_protection = count;
  }
  bad.stages.at(-1).main.p95++;
  const {candidate, reference} = compare([run(),run(),bad,run()]);
  assert.deepEqual(candidate.stages.map(s => s.withinTarget), [true,true,false,false,false]);
  assert.deepEqual(candidate.stages.at(-1).unavailablePct, [0,10]);
  assert.equal(candidate.recoveryWithinTarget, false);
  assert.equal(reference.recoveryWithinTarget, true);
});

test("recusa dados interrompidos, incompletos, perfis diferentes e erros mascarados", () => {
  for (const mutate of [
    r => r.stopped = {at: "luma_500"},
    r => r.stages.splice(4,1),
    r => r.config.seed++,
    r => r.stages[4].luma.http[200]--,
    r => r.stages[4].luma.status.answered--,
    r => r.stages[4].reasons.resource_protection = 1,
    r => r.stages[4].engine.failedSteps++,
  ]) {
    const bad = run();
    mutate(bad);
    assert.throws(() => compare([run(),run(),bad,run()]));
  }
});
