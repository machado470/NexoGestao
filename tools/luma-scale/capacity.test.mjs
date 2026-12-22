import assert from "node:assert/strict";
import { test } from "node:test";
import { capacity } from "./capacity.mjs";

const run = (unav, main = 100, loop = 40) => ({
  config: { STAGES: [100, 200, 300] }, stopped: null,
  stages: [100, 200, 300].map((n, i) => ({ stage: `luma_${n}`, seconds: 60, lumaUsers: n, peaks: { globalSlots: 5 + i },
    reasons: { resource_protection: unav[i] },
    luma: { requests: 300, errorRate: 0, http: { 200: 300 }, status: { answered: 300 - unav[i], unavailable: unav[i] } },
    main: { p95: main, requests: 50, http: { 200: 50 } }, api: { loopP99PeakMs: loop } })),
});

test("capacidade = maior patamar cumprido em todas as rodadas", () => {
  const r = capacity([run([0, 0, 5]), run([0, 0, 0]), run([0, 1, 0]), run([0, 0, 40])]);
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

test("resposta 429 da Luma ou 500 do painel não certifica capacidade", () => {
  const bad = run([0, 0, 0]);
  bad.stages[1].luma.http = { 200: 200, 429: 100 };
  const r1 = capacity([bad, run([0, 0, 0]), run([0, 0, 0]), run([0, 0, 0])]);
  assert.equal(r1.reference.noRefusalUsers, 100);
  assert.equal(r1.reference.under10PctUsers, 100);
  const panel = run([0, 0, 0]);
  panel.stages[0].main.http = { 200: 40, 500: 10 };
  const r2 = capacity([run([0, 0, 0]), panel, run([0, 0, 0]), run([0, 0, 0])]);
  assert.equal(r2.candidate.noRefusalUsers, 0);
});

test("recusa por limite existente (busy_organization) conta como recusa", () => {
  const limited = run([0, 0, 0]);
  limited.stages[0].luma.status = { answered: 299, limit: 1 };
  const r = capacity([run([0, 0, 0]), limited, run([0, 0, 0]), run([0, 0, 0])]);
  assert.equal(r.candidate.noRefusalUsers, 0);
  assert.equal(r.candidate.under10PctUsers, 300);
});
