// Pré-carregamento opcional para medições locais com NODE_OPTIONS=--require=... e METRICS por processo.
// Amostragem em janelas de 1 s. CPU em % de um núcleo, RSS em MiB, atraso em ms.
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { appendFileSync } = require("node:fs");
const histogram = monitorEventLoopDelay({ resolution: 10 });
histogram.enable();
let cpu = process.cpuUsage();
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const delta = process.cpuUsage(cpu);
  cpu = process.cpuUsage();
  const row = [
    now, Math.round((delta.user + delta.system) / (10 * (now - last))),
    Math.round(process.memoryUsage().rss / 1048576),
    Math.round(histogram.percentile(99) / 1e6), Math.round(histogram.max / 1e6),
  ];
  appendFileSync(process.env.METRICS, row.join(" ") + "\n");
  last = now;
  histogram.reset();
}, 1000).unref();
