// Agregação offline dos resultados locais. Não copiar linhas de log, IDs ou texto livre.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
const read = name => readFileSync(join(process.argv[2], name), "utf8");
const result = JSON.parse(read("result.json"));
const round = n => Math.round(n * 100) / 100;
const average = values => values.length ? round(values.reduce((a,b) => a+b, 0) / values.length) : null;
const pct = (values, p) => values.length ? [...values].sort((a,b) => a-b)[Math.min(values.length-1, Math.floor(p*values.length))] : null;
const percentiles = values => ({ p50: pct(values,.5), p95: pct(values,.95), p99: pct(values,.99) });
const bffs = result.config.replicas === 2 ? ["web", "web2"] : ["web"];
const sessionTiming = existsSync(join(process.argv[2], "api.metrics.sessions"));
const sources = ["api", ...bffs, "db"];
if (sessionTiming) sources.push("api.metrics.sessions");
const samples = Object.fromEntries(sources.map(key =>
  [key, read(key.endsWith(".sessions") ? key : key + ".metrics").trim().split("\n").map(line => line.split(" ").map(Number))]));
const events = [];
const ingress = [];
const gate = [];
const invalid = [];
for (const bff of bffs) for (const match of read(bff + ".log").matchAll(/^\[([\dT.:Z-]+)\] .*?luma\.(?:ask|ingress)\n(\{[\s\S]*?^\})/gm)) {
  const event = JSON.parse(match[2]);
  // P2.4: etapa A (antes do /me) e B (fila justa antes do begin). Registros antigos não têm etapa: A.
  if (["accepted", "expired", "duplicate", "full", "cancelled", "estimated"].includes(event.decision)) {
    ingress.push({ at: Date.parse(match[1]), decision: event.decision, waitMs: event.waitMs, bff, stage: event.stage ?? "A" });
  }
  if (event.decision === "released") gate.push({ at: Date.parse(match[1]), holdMs: event.holdMs, limit: event.limit, peakOrgActive: event.peakOrgActive, bff });
  if (event.decision === "invalid_credential") invalid.push({ at: Date.parse(match[1]), bff });
  if (event.event === "luma.ask") events.push({ at: Date.parse(match[1]), ...event, bff });
}
const tools = ["agenda","recebimentos","resumo_painel","ordens_servico","estoque"];
for (const stage of result.stages) {
  const inside = t => t >= stage.started && t < stage.ended;
  const series = (key, col) => samples[key].filter(row => inside(row[0])).map(row => row[col]);
  const peak = (key, col) => Math.max(...series(key,col));
  if (sessionTiming) {
    const times = series("api.metrics.sessions", 1);
    stage.persistedSessionMs = { count: times.length, mean: average(times), ...percentiles(times) };
  }
  for (const key of ["api", ...bffs]) {
    stage[key] = { cpuMeanPct: average(series(key,1)), cpuPeakPct: peak(key,1),
      rssPeakMiB: peak(key,2), loopP99PeakMs: peak(key,3), loopMaxMs: peak(key,4) };
  }
  stage.peaks = { pgConnections: peak("db",1), pgActive: peak("db",2), redisKiB: peak("db",3),
    globalSlots: peak("db",4), redisKeys: peak("db",5) };
  const rows = events.filter(e => inside(e.at));
  const waiting = ingress.filter(e => inside(e.at));
  // Tempos de conclusão, sem correlacionar usuários, sessões ou conteúdo.
  // O primeiro intervalo inclui a chegada inicial e a drenagem da fila de até 3 s.
  if (stage.lumaUsers) {
    stage.startup = [0, 10000].map(offset => {
      const from = stage.started + offset;
      const until = from + 10000;
      const within = t => t >= from && t < until;
      const sessions = (samples["api.metrics.sessions"] ?? []).filter(([t]) => within(t)).map(([,ms]) => ms);
      const completed = rows.filter(e => within(e.at));
      const decisions = waiting.filter(e => within(e.at));
      return {
        fromMs: offset, untilMs: offset + 10000,
        sessions: { count: sessions.length, ...percentiles(sessions) },
        engine: { completed: completed.length, refused: completed.filter(e => e.admission).length,
          ...percentiles(completed.map(e => e.latencyMs)) },
        waitedMs: percentiles(decisions.filter(e => e.decision === "accepted").map(e => e.waitMs)),
        ingress: Object.fromEntries(bffs.map(bff => [bff, Object.fromEntries(
          ["accepted", "full", "expired", "duplicate", "cancelled", "estimated"].map(decision =>
            [decision, decisions.filter(e => e.bff === bff && e.decision === decision).length]))])),
      };
    });
  }
  const rejected = waiting.filter(e => e.decision !== "accepted");
  const held = gate.filter(e => inside(e.at));
  // Por etapa e por minuto (o primeiro minuto concentra a chegada inicial).
  stage.ingressByStage = Object.fromEntries(["A", "B"].map(name => {
    const list = waiting.filter(e => e.stage === name);
    const minutes = [];
    for (const e of list) {
      const m = Math.floor((e.at - stage.started) / 60000);
      minutes[m] ??= { accepted: 0, refused: 0 };
      minutes[m][e.decision === "accepted" ? "accepted" : "refused"]++;
    }
    return [name, { decisions: Object.fromEntries(["accepted", "full", "expired", "duplicate", "cancelled", "estimated"].map(d =>
      [d, list.filter(e => e.decision === d).length])), minutes: Array.from(minutes, m => m ?? { accepted: 0, refused: 0 }) }];
  }));
  stage.gate = { meanHoldMs: held.length ? Math.round(held.reduce((a, e) => a + e.holdMs, 0) / held.length) : null,
    peakLimit: Math.max(0, ...held.map(e => e.limit ?? 0)), peakOrgActive: Math.max(0, ...held.map(e => e.peakOrgActive ?? 0)),
    invalidCredential: invalid.filter(e => inside(e.at)).length };
  stage.ingress = {
    admittedAfterWait: waiting.length - rejected.length,
    waitMs: percentiles(waiting.filter(e => e.decision === "accepted").map(e => e.waitMs)),
    refused: rejected.length,
    reasons: Object.fromEntries(["expired", "duplicate", "full", "cancelled", "estimated"].map(key =>
      [key, rejected.filter(e => e.decision === key).length])),
  };
  for (const bff of bffs) {
    const handled = rows.filter(e => e.bff === bff);
    const early = rejected.filter(e => e.bff === bff).length;
    stage[bff].questions = handled.length + early;
    stage[bff].refused = handled.filter(e => e.admission).length + early;
  }
  if (rows.length + rejected.length !== stage.luma.requests) throw Error("Quantidade de eventos divergente em " + stage.stage);
  stage.engine = {
    meanReads: average(rows.map(e => e.readsUsed)),
    initial5s: rows.filter(e => e.at - e.latencyMs < stage.started + 5000).length,
    refusedInitial5s: rows.filter(e => e.admission && e.at - e.latencyMs < stage.started + 5000).length,
    unavailablePct: stage.luma.requests ? round(100 * (stage.luma.status.unavailable ?? 0) / stage.luma.requests) : null,
    verified: rows.filter(e => e.verification === "ok").length,
    failedSteps: rows.reduce((sum,e) => sum + e.failures.length, 0),
    commercialBlocks: rows.filter(e => e.commercial?.blocked?.length).length,
    breakerOpen: rows.filter(e => e.breaker === "open").length,
    queued: rows.filter(e => e.queueMs !== undefined).length,
    queueMs: percentiles(rows.filter(e => e.queueMs !== undefined).map(e => e.queueMs)),
    byCapability: {},
  };
  // Comparar também o primeiro minuto, sem diluir a rajada em uma execução longa.
  if (stage.lumaUsers && result.config.STAGE_MS > 60000) {
    const minutes = Math.ceil(result.config.STAGE_MS / 60000);
    stage.engine.minutes = Array.from({length: minutes}, (_, i) => {
      const minute = rows.filter(e => Math.min(minutes - 1, Math.max(0,
        Math.floor((e.at - e.latencyMs - stage.started) / 60000))) === i);
      return { minute: i+1, count: minute.length, refused: minute.filter(e => e.admission).length,
        unavailable: minute.filter(e => e.outcome === "unavailable").length,
        limits: minute.filter(e => e.outcome === "limit").length, ...percentiles(minute.map(e => e.latencyMs)) };
    });
  }
  for (const id of tools) {
    const group = rows.filter(e => e.capabilities.includes(id));
    if (group.length) stage.engine.byCapability[id] = { count: group.length,
      meanReads: average(group.map(e => e.readsUsed)), ...percentiles(group.map(e => e.latencyMs)) };
  }
  for (const reason of ["heap","process_inflight","pending_reads","breaker_open","event_loop"]) {
    const count = rows.filter(e => e.admission === reason).length;
    if (count) (stage.engine.admission ??= {})[reason] = count;
  }
}
// Não exportar caminhos arbitrários, parâmetros de busca, dados do corpo ou cabeçalhos.
if (sessionTiming) {
  const routes = new Map(["GET /v1/me", "GET /v1/me?view=luma", "GET /v1/commercial/entitlements",
    "GET /v1/dashboard/metrics", "GET /v1/dashboard/metrics?view=operations", "GET /v1/appointments",
    "GET /v1/organization-settings/display-preferences", "POST /v1/luma/usage/native/begin",
    "POST /v1/luma/usage/native/reads", "POST /v1/luma/usage/native/finish", "POST /v1/luma/usage/native/batch",
    "GET /v1/finance/open-balances", "GET /v1/commerce/restock"].map(path => [path, []]));
  for (const line of read("api.log").split("\n")) {
    if (!line.startsWith('{"event":"http_request"')) continue;
    const { route, latencyMs } = JSON.parse(line);
    const key = route?.startsWith("GET /v1/appointments?") ? "GET /v1/appointments" : route;
    if (Number.isFinite(latencyMs)) routes.get(key)?.push(latencyMs);
  }
  result.routesMs = Object.fromEntries([...routes].filter(([, times]) => times.length)
    .map(([path, times]) => [path, { count: times.length, mean: average(times), ...percentiles(times) }]));
}
console.log(JSON.stringify(result, null, 2));
