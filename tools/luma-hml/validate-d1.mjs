/**
 * Luma L1-D1 (#1406) — validação da memória de conversa na HOMOLOGAÇÃO + teste de rollback
 * (runner temporário, não vai para a main). Cria duas empresas de teste com e-mails @example.test;
 * nada sensível é impresso (senhas e tokens mascarados). Sinais do operador (sem segredo) chegam por
 * comentário no commit: "LUMA-HML-SIGNAL <etapa>".
 */
import { randomBytes, randomUUID } from "node:crypto";

const API = "https://api-homologacao-286fd5b8.up.railway.app/v1";
const WEB = "https://web-homologacao-9ab00b54.up.railway.app";
const REPO = process.env.GITHUB_REPOSITORY;
const SHA = process.env.GITHUB_SHA;
const GH = process.env.GITHUB_TOKEN;
const RUN = randomBytes(3).toString("hex");
const mask = (v) => v && console.log(`::add-mask::${v}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
async function post(body) {
  await fetch(`https://api.github.com/repos/${REPO}/commits/${SHA}/comments`, {
    method: "POST",
    headers: { authorization: `Bearer ${GH}`, accept: "application/vnd.github+json", "content-type": "application/json" },
    body: JSON.stringify({ body: `LUMA-RUNNER ${body}` }),
  }).catch(() => undefined);
}
const record = (id, ok, detail) => {
  results.push({ id, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${id} — ${detail}`);
  return post(`RESULT ${id} ${ok ? "PASS" : "FAIL"} — ${detail}`);
};
async function waitSignal(step, timeoutMin = 60) {
  await post(`WAITING ${step}`);
  const until = Date.now() + timeoutMin * 60_000;
  while (Date.now() < until) {
    const res = await fetch(`https://api.github.com/repos/${REPO}/commits/${SHA}/comments?per_page=100`, { headers: { authorization: `Bearer ${GH}`, accept: "application/vnd.github+json" } });
    const comments = res.ok ? await res.json() : [];
    if (Array.isArray(comments) && comments.some((c) => String(c.body).trim().split(/\s+/).slice(0, 2).join(" ") === `LUMA-HML-SIGNAL ${step}`)) return;
    await sleep(15_000);
  }
  throw new Error(`timeout ${step}`);
}
async function api(method, path, body, token) {
  const res = await fetch(`${API}${path}`, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json: json?.data && json?.success !== undefined ? json.data : json };
}
async function trpc(kind, path, input, token) {
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}` };
  const res = kind === "query"
    ? await fetch(`${WEB}/api/trpc/${path}?input=${encodeURIComponent(JSON.stringify({ json: input ?? null }))}`, { headers })
    : await fetch(`${WEB}/api/trpc/${path}`, { method: "POST", headers, body: JSON.stringify({ json: input }) });
  let json = null;
  try { json = await res.json(); } catch {}
  if (json?.error) return { status: res.status, error: json.error?.json?.data?.code ?? "error" };
  return { status: res.status, data: json?.result?.data?.json };
}
const ask = (token, question, conversationId) => trpc("mutation", "luma.ask", conversationId ? { question, conversationId } : { question }, token);
const brief = (r) => `status=${r.data?.status ?? r.error} fontes=${r.data?.sources?.map((s) => s.tool).join("+") || "-"}`;
const isClarify = (r) => r.data?.status === "answered" && !r.data?.sources?.length;

async function register(label) {
  const email = `luma-d1-${RUN}-${label}@example.test`;
  const password = `Lm!${randomBytes(18).toString("base64url")}`;
  mask(email);
  mask(password);
  const r = await api("POST", "/auth/register", { orgName: `Luma Memória ${label.toUpperCase()} ${RUN}`, adminName: `Admin ${label}`, email, password });
  const token = r.json?.token;
  mask(token);
  return { email, password, token, status: r.status };
}
const login = async (u) => {
  const r = await api("POST", "/auth/login", { email: u.email, password: u.password });
  mask(r.json?.token);
  return r.json?.token;
};

async function expiryOnly() {
  // M9 isolado: empresa nova (a 1ª tentativa bateu no limite diário de 10 perguntas da homologação).
  await post(`START expiry-only run=${RUN}`);
  const C = await register("c");
  const c = randomUUID();
  const before = await ask(C.token, "como está a agenda de hoje?", c);
  const within = await ask(C.token, "e amanhã?", c);
  await record("M9a", within.data?.status === "answered" && within.data?.sources?.some((s) => s.tool === "agenda"), `antes de expirar: ${brief(before)}; "e amanhã?": ${brief(within)}`);
  await post("WAITING expiry 16min");
  await sleep(16 * 60_000);
  const after = await ask(C.token, "e amanhã?", c);
  await record("M9", isClarify(after), `depois de 16 min sem perguntas: ${brief(after)}`);
}

async function main() {
  if (process.env.ONLY === "expiry") return expiryOnly();
  await post(`START run=${RUN}`);
  const A = await register("a");
  const B = await register("b");
  await post(`SETUP register A=${A.status} B=${B.status}`);
  const c1 = randomUUID();

  // M1 continuação
  const m1a = await ask(A.token, "como está a agenda de hoje?", c1);
  const m1b = await ask(A.token, "e amanhã?", c1);
  await record("M1", m1a.data?.status === "answered" && m1b.data?.status === "answered" && /amanh/i.test(m1b.data?.text ?? "") && m1b.data?.sources?.some((s) => s.tool === "agenda"), `hoje: ${brief(m1a)}; "e amanhã?": ${brief(m1b)}`);
  // M2 contestação
  const m2 = await ask(A.token, "isso está errado", c1);
  await record("M2", /Conferi de novo/.test(m2.data?.text ?? "") && m2.data?.sources?.length > 0, `contestação: ${brief(m2)}`);
  // M3 explicação (sem ler dados)
  const m3 = await ask(A.token, "de onde veio esse número?", c1);
  await record("M3", /fonte/i.test(m3.data?.text ?? "") && !m3.data?.sources?.length && !/\d/.test(m3.data?.text ?? ""), `explicação: ${brief(m3)}`);
  // M4 limpar a conversa
  const cl = await trpc("mutation", "luma.clear", { conversationId: c1 }, A.token);
  const m4 = await ask(A.token, "e amanhã?", c1);
  await record("M4", cl.data?.cleared === true && isClarify(m4), `clear=${cl.data?.cleared ?? cl.error}; depois: ${brief(m4)}`);
  // M5 isolamento por conversa
  await ask(A.token, "como está a agenda de hoje?", c1);
  const m5 = await ask(A.token, "e amanhã?", randomUUID());
  await record("M5", isClarify(m5), `outra conversa: ${brief(m5)}`);
  // M6 isolamento por empresa (mesmo id de conversa)
  const m6 = await ask(B.token, "e amanhã?", c1);
  await record("M6", isClarify(m6), `empresa B, mesma conversa: ${brief(m6)}`);
  // M7 isolamento por sessão (novo login)
  const token2 = await login(A);
  const m7 = await ask(token2, "e amanhã?", c1);
  await record("M7", Boolean(token2) && isClarify(m7), `nova sessão: ${brief(m7)}`);
  // M8 sem conversa: comportamento da L1-C
  const m8 = await ask(A.token, "e amanhã?");
  await record("M8", isClarify(m8), `sem id de conversa: ${brief(m8)}`);

  // R1/R2 rollback: chat desligado e religado pelo operador
  await post("READY_FOR_ROLLBACK");
  await waitSignal("rolled-back");
  const r1s = await trpc("query", "luma.status", undefined, A.token);
  const r1 = await ask(A.token, "como está a agenda de hoje?", c1);
  await record("R1", r1s.data?.enabled === false && r1.data?.status === "disabled", `chat desligado: status.enabled=${r1s.data?.enabled} ask=${brief(r1)}`);
  await post("READY_FOR_RESTORE");
  await waitSignal("restored");
  const r2 = await ask(A.token, "como está a agenda de hoje?", c1);
  await record("R2", r2.data?.status === "answered", `chat religado: ${brief(r2)}`);

  // M9 expiração (15 min)
  await ask(A.token, "como está a agenda de hoje?", c1);
  await post("WAITING expiry 16min");
  await sleep(16 * 60_000);
  const m9 = await ask(A.token, "e amanhã?", c1);
  await record("M9", isClarify(m9), `depois de 16 min: ${brief(m9)}`);

  const failed = results.filter((r) => !r.ok);
  await post(`SUMMARY ${results.length - failed.length}/${results.length} PASS${failed.length ? ` — falhas: ${failed.map((f) => f.id).join(",")}` : ""}`);
}
main().catch(async (e) => {
  await post(`ERROR ${String(e?.message ?? e).slice(0, 200)}`);
  process.exit(1);
});
