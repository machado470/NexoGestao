// F2 · Lote 12.1 — Segurança, sessões e desempenho.
// Fluxos completos pela API e pela interface, com perfis e duas empresas.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote121.mjs
import { chromium } from "playwright";
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";

const BASE = process.env.BASE ?? "http://127.0.0.1:3010";
const API = process.env.API ?? "http://127.0.0.1:3000/v1";
const OUT = process.env.OUT ?? "out";
mkdirSync(OUT, { recursive: true });
const raw = JSON.parse(readFileSync(process.env.TOKENS, "utf8"));
const tokens = Array.isArray(raw) ? raw : [...(raw.luma ?? []), ...(raw.probe ?? [])];
// Com 5 usuários por empresa: os 5 primeiros são da empresa A; o 6º (ADMIN) é da empresa B.
const tokenOf = (role, nth = 0) => tokens.filter((t) => t.role === role)[nth]?.token;
const ADMIN_B = tokens[5]?.role === "ADMIN" ? tokens[5].token : tokenOf("ADMIN", 1);
const log = [];
const note = (entry) => { log.push(entry); console.log(JSON.stringify(entry).slice(0, 600)); };
const browser = await chromium.launch();

async function open({ width, height, theme = "dark", role = "ADMIN", token, route }) {
  const touch = width < 1024;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", hasTouch: touch, isMobile: touch });
  await ctx.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("nexo:privacy-consent:v1", JSON.stringify({ timestamp: new Date().toISOString(), preferences: { marketing: false, analytics: false, cookies: true } }));
  }, theme);
  await ctx.addCookies([{ name: "nexo_token", value: token ?? tokenOf(role), url: BASE }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  page.on("response", (r) => { const u = r.url(); if (r.status() >= 400 && u.includes("/api/trpc/")) errors.push(`${r.status()} ${decodeURIComponent(u.split("/api/trpc/")[1].split("?")[0]).slice(0, 120)}`); });
  await page.goto(BASE + route, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(3000);
  return { ctx, page, errors };
}
const shot = (page, name, fullPage = false) => page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 55, fullPage }).catch(() => {});
const measure = (page) => page.evaluate(() => {
  const vis = (el) => { if (!el) return false; const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 && b.height > 0; };
  const main = document.querySelector("main") ?? document.body;
  const text = main.innerText;
  // Valores em reais repetidos na tela: sinal de informação redundante.
  const amounts = (text.match(/R\$\s?[\d.]+,\d{2}/g) ?? []);
  const repeated = Object.entries(amounts.reduce((acc, v) => ({ ...acc, [v]: (acc[v] ?? 0) + 1 }), {})).filter(([, n]) => n > 2).map(([v, n]) => `${v}×${n}`).slice(0, 8);
  return {
    viewport: `${innerWidth}x${innerHeight}`,
    pageHeight: Math.round(document.documentElement.scrollHeight),
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    h1: document.querySelector("h1")?.textContent?.trim()?.slice(0, 40) ?? null,
    sections: [...main.querySelectorAll("section[aria-label], section[aria-labelledby]")].filter(vis).length,
    headings: [...main.querySelectorAll("h2")].filter(vis).map((h) => h.textContent.trim().slice(0, 40)).slice(0, 16),
    repeated,
    nextActions: [...document.querySelectorAll("[data-finance-next], [data-order-charge], [data-finance-summary] [data-key]")].filter(vis).map((n) => n.textContent.trim().replace(/\s+/g, " ").slice(0, 90)).slice(0, 12),
  };
});
async function step(label, fn) {
  try { const r = await fn(); note({ step: label, ok: true, ...(r ?? {}) }); } catch (e) { note({ step: label, ok: false, error: String(e).slice(0, 260) }); }
}
async function capture(name, opts, extra, fullPage = false) {
  const s = await open(opts);
  if (extra) await extra(s.page).catch((e) => note({ step: `${name}:extra`, ok: false, error: String(e).slice(0, 160) }));
  await shot(s.page, name, fullPage);
  note({ file: name, role: opts.role ?? "ADMIN", ...(await measure(s.page)), errors: s.errors });
  await s.ctx.close();
}
const call = async (token, method, path, body, headers = {}) => {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* texto */ }
  let payload = json?.data ?? json;
  if (payload && typeof payload === "object" && payload.ok === true && "data" in payload) payload = payload.data;
  return { status: r.status, body: payload, text };
};
const api = async (method, path, body, headers) => {
  const r = await call(tokenOf("ADMIN"), method, path, body, headers);
  if (r.status >= 400) throw new Error(`${method} ${path} → ${r.status} ${r.text.slice(0, 220)}`);
  return r.body;
};
const key = () => `l121-${randomUUID()}`;
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
const ids = {};
const list = (b) => b?.items ?? b?.data ?? (Array.isArray(b) ? b : []);
const code = (r) => ((r?.text ?? "").match(/[A-Z][A-Z_]{7,}/) ?? [null])[0];
const msg = (r) => r.body?.message ?? r.body?.error ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd) => { try { return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30000 }).trim(); } catch { return ""; } };
const sql = (q) => sh(`docker exec p2db psql -U nexo_scale -d nexo_scale -At -F '|' -c ${JSON.stringify(q)}`);
const redis = (c) => sh(`docker exec p2redis redis-cli -a "${process.env.REDIS_PASSWORD ?? "disposable-redis-password"}" --no-auth-warning ${c}`);
const TABLES = ["TimelineEvent", "OperationalOutboxEvent", "Notification", "NotificationRecipient", "AuditEvent", "WebhookDelivery", "WhatsAppMessage", "OperationalActionExecution"];
function snapshot() {
  const [x, ret, fet, ins, upd] = sql(`SELECT xact_commit, tup_returned, tup_fetched, tup_inserted, tup_updated FROM pg_stat_database WHERE datname = current_database()`).split("|").map(Number);
  const tables = Object.fromEntries(sql(`SELECT relname, n_tup_ins, seq_scan, idx_scan FROM pg_stat_user_tables WHERE relname IN (${TABLES.map((t) => `'${t}'`).join(",")})`).split("\n").filter(Boolean).map((l) => { const [n, i, s, ix] = l.split("|"); return [n, { ins: +i, seq: +s, idx: +ix }]; }));
  const info = redis("INFO");
  const pick = (k) => Number((info.match(new RegExp(`^${k}:(\\d+)`, "m")) ?? [0, 0])[1]);
  const pid = sh(`pgrep -f "node dist/main.js" | head -1`);
  const stat = pid ? sh(`cat /proc/${pid}/stat`).split(" ") : [];
  const rss = pid ? Number((sh(`grep VmRSS /proc/${pid}/status`).match(/(\d+)/) ?? [0, 0])[1]) : 0;
  return { at: Date.now(), xact: x, returned: ret, fetched: fet, inserted: ins, updated: upd, tables, redisCommands: pick("total_commands_processed"), redisMemory: pick("used_memory"), redisKeys: Number(redis("DBSIZE")) || 0, cpuTicks: stat.length ? Number(stat[13]) + Number(stat[14]) : 0, rssKb: rss };
}
function delta(a, b) {
  const s = (b.at - a.at) / 1000;
  return {
    seconds: Math.round(s), xactPerSec: +((b.xact - a.xact) / s).toFixed(1), rowsReadPerSec: Math.round((b.returned - a.returned + b.fetched - a.fetched) / s),
    inserted: b.inserted - a.inserted, updated: b.updated - a.updated,
    perTable: Object.fromEntries(TABLES.map((t) => [t, { ins: (b.tables[t]?.ins ?? 0) - (a.tables[t]?.ins ?? 0), seq: (b.tables[t]?.seq ?? 0) - (a.tables[t]?.seq ?? 0), idx: (b.tables[t]?.idx ?? 0) - (a.tables[t]?.idx ?? 0) }]).filter(([, v]) => v.ins || v.seq || v.idx)),
    redisCmdPerSec: +((b.redisCommands - a.redisCommands) / s).toFixed(1), redisMemoryKb: Math.round(b.redisMemory / 1024), redisKeys: b.redisKeys,
    apiCpuPct: +(((b.cpuTicks - a.cpuTicks) / 100 / s) * 100).toFixed(1), apiRssMb: Math.round(b.rssKb / 1024),
  };
}
const orgA = () => sql(`SELECT "orgId" FROM "User" WHERE role = 'ADMIN' ORDER BY "createdAt" LIMIT 1`);



const BASE_WEB = BASE;
const pss = (q) => sql(q);
const statements = (limit = 30) => pss(`SELECT calls, rows, round(total_exec_time::numeric, 1), regexp_replace(left(query, 170), '\s+', ' ', 'g') FROM pg_stat_statements WHERE query NOT ILIKE '%pg_stat%' AND query NOT ILIKE '%pg_catalog%' ORDER BY calls DESC LIMIT ${limit}`).split("\n").filter(Boolean);
const totalCalls = () => Number(pss(`SELECT coalesce(sum(calls),0) FROM pg_stat_statements WHERE query NOT ILIKE '%pg_stat%' AND query NOT ILIKE '%pg_catalog%'`)) || 0;
const reset = () => pss(`SELECT pg_stat_statements_reset()`);
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

async function bench(label, n, fn) {
  await sleep(1500); reset(); const a = snapshot(); const times = [];
  for (let i = 0; i < n; i++) { const t = performance.now(); await fn(i); times.push(performance.now() - t); }
  const b = snapshot(); const calls = totalCalls();
  return { label, n, queriesPerRequest: +(calls / n).toFixed(1), avgMs: +(times.reduce((x, y) => x + y, 0) / n).toFixed(1), p95Ms: +pct(times, 0.95).toFixed(1),
    apiCpuMsPerRequest: +(((b.cpuTicks - a.cpuTicks) * 10) / n).toFixed(2), apiRssMb: Math.round(b.rssKb / 1024), top: statements(14) };
}
const web = (token, path) => fetch(BASE_WEB + path, { headers: { cookie: `nexo_token=${token}` } }).then((r) => r.text());

await step("ambiente", async () => ({ ext: pss(`CREATE EXTENSION IF NOT EXISTS pg_stat_statements; SELECT extversion FROM pg_extension WHERE extname = 'pg_stat_statements'`) }));
await step("medida:/me (API)", () => bench("/me", 100, () => call(tokenOf("ADMIN"), "GET", "/me")));
await step("medida:/customers (API)", () => bench("/customers", 100, () => call(tokenOf("ADMIN"), "GET", "/customers?page=1&limit=20")));
await step("medida:BFF customers.list", () => bench("bff customers.list", 60, () => web(tokenOf("ADMIN"), `/api/trpc/customers.list?input=${encodeURIComponent(JSON.stringify({ json: { page: 1, limit: 20 } }))}`)));
await step("medida:BFF lote de 4 consultas", () => bench("bff batch x4", 40, () => web(tokenOf("ADMIN"), `/api/trpc/auth.me,customers.list,dashboard.notificationCenter.unreadCount,settings.displayPreferences?batch=1&input=${encodeURIComponent(JSON.stringify({ 0: { json: null }, 1: { json: { page: 1, limit: 20 } }, 2: { json: null }, 3: { json: null } }))}`)));

// Permissão de exclusão de cobrança e sessões.
await step("cobranca:exclusao", async () => {
  const charges = list((await call(tokenOf("ADMIN"), "GET", "/finance/charges?page=1&limit=5")).body);
  const target = charges.find((c) => c.status === "PENDING") ?? charges[0];
  const asManager = target ? await call(tokenOf("MANAGER"), "DELETE", `/finance/charges/${target.id}`) : { status: null };
  const fake = await call(tokenOf("MANAGER"), "DELETE", `/finance/charges/${randomUUID()}`);
  return { managerDelete: [asManager.status, code(asManager)], managerFake: fake.status, sample: target?.status ?? null };
});
// Sessões por aparelho: a pilha descartável não tem senhas, então as sessões são criadas como o login criaria
// (linha em UserSession + token com `sid`, assinado com o segredo descartável da pilha).
const JWT_SECRET = "disposable-scale-jwt-secret-at-least-32-characters";
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const signJwt = (payload) => { const h = b64u({ alg: "HS256", typ: "JWT" }), p = b64u(payload); return `${h}.${p}.${createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest("base64url")}`; };
const claims = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
function sessionToken(role, nth, device, ua) {
  const base = claims(tokenOf(role, nth)); const sid = randomUUID(); const now = Math.floor(Date.now() / 1000);
  sql(`INSERT INTO "UserSession" (id, "orgId", "userId", "sessionVersion", "deviceLabel", "userAgent", "expiresAt", "lastSeenAt") VALUES ('${sid}', '${base.orgId}', '${base.sub}', ${base.sessionVersion}, '${device}', '${ua}', now() + interval '4 hours', now() - interval '${nth * 7 + 2} minutes')`);
  return { sid, token: signJwt({ ...base, sid, iat: now, exp: now + 4 * 3600 }) };
}
ids.sessions = {};
await step("sessoes", async () => {
  const mine = sessionToken("ADMIN", 0, "Chrome no Windows", "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0");
  const phone = sessionToken("ADMIN", 0, "Safari no iPhone", "Mozilla/5.0 (iPhone) Safari/604.1");
  const extra = sessionToken("ADMIN", 0, "Firefox no Linux", "Mozilla/5.0 (X11; Linux) Firefox/133.0");
  ids.sessions = { mine, phone, extra };
  const listed = await call(mine.token, "GET", "/auth/sessions");
  const meBefore = await call(phone.token, "GET", "/me");
  const revokePhone = await call(mine.token, "DELETE", `/auth/sessions/${phone.sid}`);
  const meAfter = await call(phone.token, "GET", "/me");
  const foreignRevoke = await call(ADMIN_B, "DELETE", `/auth/sessions/${extra.sid}`);
  // Logout pelo BFF encerra a sessão no servidor.
  const logout = await fetch(`${BASE}/api/trpc/session.logout`, { method: "POST", headers: { cookie: `nexo_token=${extra.token}`, "content-type": "application/json" }, body: JSON.stringify({ json: null }) });
  const afterLogout = await call(extra.token, "GET", "/me");
  return { list: [listed.status, (listed.body?.sessions ?? []).map((x) => `${x.deviceLabel}${x.current ? " (atual)" : ""}`)], phone: { before: meBefore.status, revoke: revokePhone.status, after: meAfter.status }, foreignRevoke: foreignRevoke.status, logout: [logout.status, afterLogout.status],
    legacyStillValid: (await call(tokenOf("ADMIN"), "GET", "/me")).status };
});

await step("medida:/me com sessão por aparelho", () => ids.sessions?.mine ? bench("/me sid", 100, () => call(ids.sessions.mine.token, "GET", "/me")) : { skipped: true });
try { ids.sessions.tablet = sessionToken("ADMIN", 0, "Chrome no Android", "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile"); } catch {}
const D = { width: 1440, height: 900 }, M = { width: 390, height: 844 };
await capture("l121-1440-perfil-sessoes", { ...D, route: "/profile", token: ids.sessions?.mine?.token }, async (page) => { await page.locator("[data-account-sessions]").first().scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(800); });
await capture("l121-390-perfil-sessoes", { ...M, route: "/profile", token: ids.sessions?.mine?.token }, async (page) => { await page.locator("[data-account-sessions]").first().scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(800); });
await capture("l121-1440-retencao", { ...D, route: "/settings/retention" });
await capture("l121-390-retencao", { ...M, route: "/settings/retention" });
await capture("l121-claro-1440-retencao", { ...D, theme: "light", route: "/settings/retention" });
await capture("l121-manager-1440-retencao", { ...D, role: "MANAGER", route: "/settings/retention" });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
