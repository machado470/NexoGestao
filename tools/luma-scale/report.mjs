// Agregação offline dos resultados locais. Não copiar linhas de log, IDs ou texto livre.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const read = name => readFileSync(join(process.argv[2], name), "utf8");
const result = JSON.parse(read("result.json"));
const round = n => Math.round(n * 100) / 100;
const average = values => values.length ? round(values.reduce((a,b) => a+b, 0) / values.length) : null;
const pct = (values, p) => values.length ? [...values].sort((a,b) => a-b)[Math.min(values.length-1, Math.floor(p*values.length))] : null;
const percentiles = values => ({ p50: pct(values,.5), p95: pct(values,.95), p99: pct(values,.99) });
const samples = Object.fromEntries(["api","web","db"].map(key =>
  [key, read(key + ".metrics").trim().split("\n").map(line => line.split(" ").map(Number))]));
const events = [];
for (const match of read("web.log").matchAll(/^\[([\dT.:Z-]+)\] .*?luma\.ask\n(\{[\s\S]*?^\})/gm)) {
  const event = JSON.parse(match[2]);
  if (event.event === "luma.ask") events.push({ at: Date.parse(match[1]), ...event });
}
const tools = ["agenda","recebimentos","resumo_painel","ordens_servico","estoque"];
for (const stage of result.stages) {
  const inside = t => t >= stage.started && t < stage.ended;
  const series = (key, col) => samples[key].filter(row => inside(row[0])).map(row => row[col]);
  const peak = (key, col) => Math.max(...series(key,col));
  for (const key of ["api","web"]) {
    stage[key] = { cpuMeanPct: average(series(key,1)), cpuPeakPct: peak(key,1),
      rssPeakMiB: peak(key,2), loopP99PeakMs: peak(key,3), loopMaxMs: peak(key,4) };
  }
  stage.peaks = { pgConnections: peak("db",1), pgActive: peak("db",2), redisKiB: peak("db",3),
    globalSlots: peak("db",4), redisKeys: peak("db",5) };
  const rows = events.filter(e => inside(e.at));
  if (rows.length !== stage.luma.requests) throw Error("Quantidade de eventos divergente em " + stage.stage);
  stage.engine = {
    meanReads: average(rows.map(e => e.readsUsed)),
    initial5s: rows.filter(e => e.at - e.latencyMs < stage.started + 5000).length,
    refusedInitial5s: rows.filter(e => e.admission && e.at - e.latencyMs < stage.started + 5000).length,
    unavailablePct: rows.length ? round(100 * (stage.luma.status.unavailable ?? 0) / rows.length) : null,
    verified: rows.filter(e => e.verification === "ok").length,
    failedSteps: rows.reduce((sum,e) => sum + e.failures.length, 0),
    commercialBlocks: rows.filter(e => e.commercial?.blocked?.length).length,
    breakerOpen: rows.filter(e => e.breaker === "open").length,
    queued: rows.filter(e => e.queueMs !== undefined).length,
    queueMs: percentiles(rows.filter(e => e.queueMs !== undefined).map(e => e.queueMs)),
    byCapability: {},
  };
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
console.log(JSON.stringify(result, null, 2));
