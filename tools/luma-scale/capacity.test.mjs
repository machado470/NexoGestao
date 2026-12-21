import assert from "node:assert/strict";
import { test } from "node:test";
import { capacity } from "./capacity.mjs";

const run = (unav, main = 100, loop = 40) => ({
  config: { STAGES: [100, 200, 300] },
  stages: [100, 200, 300].map((n, i) => ({ stage: `luma_${n}`, seconds: 60, lumaUsers: n, peaks: { globalSlots: 5 + i },
    luma: { requests: 100, errorRate: 0, status: { answered: 100 - unav[i], unavailable: unav[i] } }, main: { p95: main }, api: { loopP99PeakMs: loop } })),
});

test("capacidade = maior patamar cumprido em todas as rodadas", () => {
  const r = capacity([run([0, 0, 5]), run([0, 0, 0]), run([0, 1, 0]), run([0, 0, 20])]);
  assert.equal(r.reference.noRefusalUsers, 200);
  assert.equal(r.reference.under10PctUsers, 200);
  assert.equal(r.candidate.noRefusalUsers, 100);
  assert.equal(r.candidate.under10PctUsers, 300);
  assert.equal(r.candidate.rows[0][1].questionsInFlightPeak, 6);
});

test("candidata reprova se o painel passar da referência +20%", () => {
  const r = capacity([run([0, 0, 0]), run([0, 0, 0], 130), run([0, 0, 0]), run([0, 0, 0])]);
  assert.equal(r.candidate.noRefusalUsers, 0);
});

test("loop da API acima de 100 ms não conta como sem recusas", () => {
  const r = capacity([run([0, 0, 0], 100, 150), run([0, 0, 0]), run([0, 0, 0]), run([0, 0, 0], 100, 150)]);
  assert.equal(r.reference.noRefusalUsers, 0);
});
