// L1-D1.1 — gerador de carga do teste de escala (roda num contêiner na rede da pilha descartável).
// Etapas com N usuários simulados da Luma + sonda fixa da operação principal (dashboard), com
// critérios de interrupção definidos ANTES (docs/operations/luma-escala.md §2).
import { sessionHeaders } from "./session.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const WEB = process.env.WEB_URL ?? "http://web:3010";
// Segundo BFF apenas em loopback. Alternar por turno exercita o contexto entre processos.
const second = process.env.LUMA_SECOND_LOCAL_BFF === "1";
if (second && WEB !== "http://127.0.0.1:3010") throw Error("Perfil local esperado");
const target = slot => second && slot % 2 ? "http://127.0.0.1:3011" : WEB;
const tokens = JSON.parse(readFileSync(process.env.TOKENS ?? "/work/tokens.json", "utf8"));
const STAGES = (process.env.STAGES ?? "10,50,100,500,1000").split(",").map(Number);
const STAGE_MS = Number(process.env.STAGE_MS ?? 60_000);
const THINK_MS = Number(process.env.THINK_MS ?? 20_000);
// Espalhamento da primeira pergunta. O critério oficial usa 5.000 ms; outros valores só para diagnóstico.
const START_MS = Number(process.env.LOAD_START_MS ?? 5_000);
const PROBE_USERS = Number(process.env.PROBE_USERS ?? 60);
const PROBE_EVERY_MS = 7_000; // abaixo de 10 req/min por usuário (limite padrão da API)
const out = process.env.OUT ?? "/work/load-result.json";

const QUESTIONS = ["como está a agenda de hoje?", "quanto recebi esta semana?", "quantas ordens de serviço atrasadas?", "me dá um resumo", "como está o estoque?", "quantos clientes eu tenho?", "e amanhã?", "isso está errado", "de onde veio esse número?"];

const intents = ["agenda", "recebimentos", "ordens", "resumo", "estoque", "clientes", "contexto", "contestacao", "explicacao"];
// Uma sequência por usuário mantém as pausas reproduzíveis independentemente da ordem de conclusão.
function randomFor(index) {
  if (!process.env.LOAD_SEED) return Math.random;
  let state = (Number(process.env.LOAD_SEED) + Math.imul(index, 2654435761)) >>> 0;
  return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

const pct = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(slot, path, token, body) {
  const started = performance.now();
  try {
    const res = await fetch(`${target(slot)}${path}`, {
      method: body ? "POST" : "GET",
      headers: { ...sessionHeaders(token), "content-type": "application/json" },
      body: body ? JSON.stringify({ json: body }) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let status = null, reason = null, cited = false;
    try {
      const answer = JSON.parse(text)?.result?.data?.json;
      if (["answered","facts_only","no_data","limit","disabled","unavailable"].includes(answer?.status)) status = answer.status;
      if (answer?.reason) reason = ["disabled", "user_daily_limit", "organization_daily_limit", "reads_limit",
        "busy_user", "busy_organization", "busy_global", "process_inflight", "resource_protection",
        "breaker_open", "usage_unavailable"].includes(answer.reason) ? answer.reason : "unknown";
      cited = Boolean(answer?.sources?.length);
    } catch {}
    return { ms: performance.now() - started, http: res.status, status, reason, cited };
  } catch (e) {
    return { ms: performance.now() - started, http: 0, status: null, error: e?.name === "TimeoutError" ? "timeout" : "network" };
  }
}

function bucket() {
  return { reasons: {}, cited: 0, byIntent: {}, luma: [], lumaHttp: {}, lumaStatus: {}, probe: [], probeHttp: {} };
}
const inc = (o, k) => (o[k] = (o[k] ?? 0) + 1);

async function probeLoop(stop, b) {
  await Promise.all(
    tokens.probe.slice(0, PROBE_USERS).map(async ({ token }, i) => {
      await sleep((i * PROBE_EVERY_MS) / PROBE_USERS);
      while (!stop.done) {
        const r = await call(i, "/api/trpc/dashboard.kpis", token);
        b.probe.push(r.ms);
        inc(b.probeHttp, r.http);
        await sleep(PROBE_EVERY_MS);
      }
    }),
  );
}

async function lumaLoop(stop, b, users) {
  await Promise.all(
    tokens.luma.slice(0, users).map(async ({ token }, i) => {
      const random = randomFor(i);
      const conversationId = randomUUID();
      await sleep(random() * Math.min(THINK_MS, START_MS));
      let k = i;
      while (!stop.done) {
        const intent = intents[k % QUESTIONS.length];
        const window = b.minutes?.[Math.min(b.minutes.length - 1, Math.floor((Date.now() - b.start) / 60000))];
        const r = await call(k, "/api/trpc/luma.ask", token, { question: QUESTIONS[k++ % QUESTIONS.length], conversationId });
        if (window) {
          window.requests++;
          inc(window.statuses, r.status ?? "error");
          if (r.reason || r.error) inc(window.reasons, r.reason ?? r.error);
        }
        b.luma.push(r.ms);
        const group = b.byIntent[intent] ??= { times: [], statuses: {} };
        group.times.push(r.ms);
        inc(group.statuses, r.status ?? "error");
        if (r.reason || r.error) inc(b.reasons, r.reason ?? r.error);
        if (r.cited) b.cited++;
        inc(b.lumaHttp, r.http);
        inc(b.lumaStatus, r.status ?? `http_${r.http}`);
        await sleep(THINK_MS * (0.5 + random()));
      }
    }),
  );
}

function summarize(name, users, b, ms) {
  const probeErr = Object.entries(b.probeHttp).filter(([k]) => k !== "200").reduce((n, [, v]) => n + v, 0);
  const luma5xx = Object.entries(b.lumaHttp).filter(([k]) => k === "0" || k.startsWith("5")).reduce((n, [, v]) => n + v, 0);
  return {
    stage: name,
    reasons: b.reasons,
    cited: b.cited,
    byIntent: Object.fromEntries(Object.entries(b.byIntent).map(([id, {times, statuses}]) =>
      [id, { count: times.length, statuses, p50: pct(times, 50), p95: pct(times, 95), p99: pct(times, 99) }])),
    lumaUsers: users,
    seconds: Math.round(ms / 1000),
    luma: { requests: b.luma.length, rps: +(b.luma.length / (ms / 1000)).toFixed(2), p50: pct(b.luma, 50), p95: pct(b.luma, 95), p99: pct(b.luma, 99), http: b.lumaHttp, status: b.lumaStatus, errorRate: b.luma.length ? +(luma5xx / b.luma.length).toFixed(4) : 0 },
    main: { rps: +(b.probe.length / (ms / 1000)).toFixed(2), requests: b.probe.length, p50: pct(b.probe, 50), p95: pct(b.probe, 95), p99: pct(b.probe, 99), http: b.probeHttp, errorRate: b.probe.length ? +(probeErr / b.probe.length).toFixed(4) : 0 },
  };
}

async function stage(name, users, ms) {
  const b = bucket();
  const stop = { done: false };
  const started = Date.now();
  if (users && ms > 60000) {
    b.start = started;
    b.minutes = Array.from({length: Math.ceil(ms / 60000)}, () => ({requests: 0, statuses: {}, reasons: {}}));
  }
  const timer = setTimeout(() => (stop.done = true), ms);
  await Promise.all([probeLoop(stop, b), users ? lumaLoop(stop, b, users) : Promise.resolve()]);
  clearTimeout(timer);
  const s = summarize(name, users, b, Date.now() - started);
  if (b.minutes) s.clientMinutes = b.minutes;
  s.started = started;
  s.ended = Date.now();
  console.log(`STAGE ${JSON.stringify(s)}`);
  return s;
}

const results = { startedAt: new Date().toISOString(), config: { replicas: second ? 2 : 1, seed: Number(process.env.LOAD_SEED) || undefined, STAGES, STAGE_MS, THINK_MS, PROBE_USERS, ...(START_MS !== 5_000 ? { LOAD_START_MS: START_MS } : {}) }, stages: [], stopped: null };
const base = await stage("baseline", 0, 45_000);
results.stages.push(base);
for (const users of STAGES) {
  if (users > tokens.luma.length) break;
  const s = await stage(`luma_${users}`, users, STAGE_MS);
  results.stages.push(s);
  // Critérios de interrupção (definidos antes; ver docs/operations/luma-escala.md §2).
  const reasons = [];
  if (base.main.p95 && s.main.p95 > Math.max(3 * base.main.p95, base.main.p95 + 500)) reasons.push(`main_p95 ${s.main.p95}ms > 3x base ${base.main.p95}ms`);
  if (s.main.errorRate > 0.01) reasons.push(`main_error_rate ${s.main.errorRate}`);
  if (s.luma.errorRate > 0.05) reasons.push(`luma_5xx ${s.luma.errorRate}`);
  if (reasons.length) {
    results.stopped = { at: s.stage, reasons };
    console.log(`STOP ${JSON.stringify(results.stopped)}`);
    break;
  }
}
results.stages.push(await stage("recovery", 0, 45_000));
results.finishedAt = new Date().toISOString();
writeFileSync(out, JSON.stringify(results, null, 2));
