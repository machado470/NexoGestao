// Sonda de resiliência: uma pergunta à Luma e uma leitura da operação principal; repete até a Luma
// responder ("answered") ou acabar o prazo. Uso: node probe.mjs <rótulo> <prazo ms> [esperar_resposta]
import { sessionHeaders } from "./session.mjs";
import { readFileSync } from "node:fs";
const WEB = process.env.WEB_URL ?? "http://web:3010";
const tokens = JSON.parse(readFileSync("/work/tokens.json", "utf8"));
const [label, deadlineMs = "1", wait = "0"] = process.argv.slice(2);
// Usuários diferentes a cada sonda (o limite padrão da API é 10 req/min por usuário).
const slot = Math.floor(Date.now() / 1000) % 50;
const token = tokens.luma[slot].token;
const main = tokens.probe[slot % tokens.probe.length].token;
async function call(path, tk, body) {
  const t = performance.now();
  try {
    const res = await fetch(`${WEB}${path}`, { method: body ? "POST" : "GET", headers: { ...sessionHeaders(tk), "content-type": "application/json" }, body: body ? JSON.stringify({ json: body }) : undefined, signal: AbortSignal.timeout(20_000) });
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
  const k = attempt % 10;
  last = { luma: await call("/api/trpc/luma.ask", tokens.luma[(slot + k) % 50].token, { question: "como está a agenda de hoje?" }), main: await call("/api/trpc/dashboard.kpis", tokens.probe[(slot + k) % tokens.probe.length].token) };
  if (wait !== "1" || last.luma.status === "answered") break;
  await new Promise((r) => setTimeout(r, 3_000));
} while (Date.now() - started < Number(deadlineMs));
console.log(`PROBE ${JSON.stringify({ label, attempts: attempt, elapsedMs: Date.now() - started, ...last })}`);
