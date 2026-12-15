// Sonda de resiliência: uma pergunta à Luma e uma leitura da operação principal; repete até a Luma
// responder ("answered") ou acabar o prazo. Uso: node probe.mjs <rótulo> <prazo ms> [esperar_resposta]
import { readFileSync } from "node:fs";
const WEB = process.env.WEB_URL ?? "http://web:3010";
const tokens = JSON.parse(readFileSync("/work/tokens.json", "utf8"));
const [label, deadlineMs = "1", wait = "0"] = process.argv.slice(2);
const token = tokens.luma[0].token;
const main = tokens.probe[0].token;
async function call(path, tk, body) {
  const t = performance.now();
  try {
    const res = await fetch(`${WEB}${path}`, { method: body ? "POST" : "GET", headers: { cookie: `nexo_token=${tk}`, "content-type": "application/json" }, body: body ? JSON.stringify({ json: body }) : undefined, signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    let status = null;
    try { status = JSON.parse(text)?.result?.data?.json?.status ?? null; } catch {}
    return { http: res.status, status, ms: Math.round(performance.now() - t) };
  } catch (e) {
    return { http: 0, status: String(e?.name ?? e), ms: Math.round(performance.now() - t) };
  }
}
const started = Date.now();
let attempt = 0;
let last;
do {
  attempt += 1;
  last = { luma: await call("/api/trpc/luma.ask", token, { question: "como está a agenda de hoje?" }), main: await call("/api/trpc/dashboard.kpis", main) };
  if (wait !== "1" || last.luma.status === "answered") break;
  await new Promise((r) => setTimeout(r, 3_000));
} while (Date.now() - started < Number(deadlineMs));
console.log(`PROBE ${JSON.stringify({ label, attempts: attempt, elapsedMs: Date.now() - started, ...last })}`);
