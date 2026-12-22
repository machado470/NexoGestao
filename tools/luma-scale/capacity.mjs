// P2.6 — capacidade operacional a partir de quatro rodadas A B B A do perfil `capacity`.
// Não altera os critérios oficiais: aplica os MESMOS por patamar e diz até onde cada lado os cumpre
// em TODAS as rodadas. Distingue usuários cadastrados, usuários simultâneos, perguntas simultâneas
// (pico de vagas globais) e vazão por minuto.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const pct = (part, total) => (total ? Math.round((part / total) * 10000) / 100 : 0);

/**
 * Mesmas validações do comparador oficial, por patamar: resposta HTTP não-200 (Luma ou painel) ou
 * resultado fora de respondida/sem dados/indisponível/limite invalida o patamar. Recusa por limite
 * existente (ex.: `busy_organization`) conta como recusa, não como sucesso.
 */
export function stageRows(run, registered) {
  assert.equal(run.stopped ?? null, null, "Etapa interrompida");
  const panelOk = (s) => s.main?.requests > 0 && s.main.http?.[200] === s.main.requests;
  return run.stages.filter((s) => /^luma_\d+$/.test(s.stage)).map((s) => {
    const minutes = (s.seconds || 60) / 60;
    const requests = s.luma?.requests ?? 0;
    const st = s.luma?.status ?? {};
    const served = (st.answered ?? 0) + (st.no_data ?? 0);
    const refused = (st.unavailable ?? 0) + (st.limit ?? 0);
    const valid = panelOk(s) && requests >= (s.lumaUsers ?? 0) && s.luma?.http?.[200] === requests
      && served + refused === requests && (st.unavailable ?? 0) === (s.reasons?.resource_protection ?? 0);
    return {
      users: Number(s.stage.slice(5)),
      registeredUsers: registered,
      simultaneousUsers: s.lumaUsers ?? Number(s.stage.slice(5)),
      questionsInFlightPeak: s.peaks?.globalSlots ?? null,
      questionsPerMinute: Math.round(requests / minutes),
      servedPerMinute: Math.round(served / minutes),
      unavailablePct: pct(refused, requests),
      limitRefusals: st.limit ?? 0,
      valid,
      mainP95: s.main?.p95 ?? null,
      apiLoopP99PeakMs: s.api?.loopP99PeakMs ?? null,
    };
  });
}

/** Maior patamar em que TODAS as rodadas cumprem o predicado nele e em todos os anteriores. */
function highest(rowsByRun, ok) {
  const users = rowsByRun[0].map((r) => r.users);
  let best = 0;
  for (const [i, n] of users.entries()) {
    if (!rowsByRun.every((rows) => ok(rows[i], i))) break;
    best = n;
  }
  return best;
}

export function capacity(runs, registered = 1000) {
  assert.equal(runs.length, 4, "Forneça quatro rodadas na ordem A B B A");
  for (const run of runs) assert.deepEqual(run.config, runs[0].config, "Perfis diferentes");
  const rows = runs.map((r) => stageRows(r, registered));
  const ref = [rows[0], rows[3]];
  const cand = [rows[1], rows[2]];
  const refMain = rows[0].map((r, i) => (r.mainP95 + rows[3][i].mainP95) / 2);
  const noRefusal = (r) => r.valid && r.unavailablePct === 0 && (r.apiLoopP99PeakMs ?? 0) <= 100;
  const under10 = (r) => r.valid && r.unavailablePct < 10;
  const mainOk = (r, i) => r.mainP95 <= refMain[i] * 1.2;
  return {
    stages: rows[0].map((r) => r.users),
    reference: { noRefusalUsers: highest(ref, noRefusal), under10PctUsers: highest(ref, under10), rows: ref },
    candidate: {
      noRefusalUsers: highest(cand, (r, i) => noRefusal(r) && mainOk(r, i)),
      under10PctUsers: highest(cand, (r, i) => under10(r) && mainOk(r, i)),
      rows: cand,
    },
    note: "Capacidade = maior patamar cumprido em todas as rodadas; candidata também precisa do painel até a referência +20%.",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runs = process.argv.slice(2).map((path) => JSON.parse(readFileSync(path, "utf8")));
  console.log(JSON.stringify(capacity(runs, Number(process.env.USERS) || 1000), null, 2));
}
