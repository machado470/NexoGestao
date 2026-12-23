// F2 · Lote 12 — Administração, configurações, segurança e integrações.
// Fluxos completos pela API e pela interface, com perfis e duas empresas.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote12.mjs
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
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
const key = () => `l12-${randomUUID()}`;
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


const ROLES = ["ADMIN", "MANAGER", "STAFF", "VIEWER"];
// 1) Matriz de acesso da API por papel (o que a tela promete × o que a API aceita).
await step("api:matriz-por-papel", async () => {
  const paths = ["/me", "/organization-settings", "/organization-settings/administrative-summary", "/organization-settings/display-preferences", "/auth/organization/members", "/audit/events?limit=5", "/audit/summary", "/billing/status", "/billing/limits", "/billing/availability", "/commercial/entitlements", "/commercial/context", "/webhooks", "/webhooks/deliveries", "/whatsapp/health", "/health/details", "/people/operational-summary", "/plans", "/admin/overview", "/governance/runs"];
  const out = {};
  for (const path of paths) out[path] = (await Promise.all(ROLES.map((r) => call(tokenOf(r), "GET", path)))).map((x) => x.status).join(",");
  return { roles: ROLES.join(","), matrix: out };
});

// 2) Limites entre empresas: a empresa B não lê nem altera nada da A.
await step("api:isolamento", async () => {
  const rawMembers = (await call(tokenOf("ADMIN"), "GET", "/auth/organization/members")).body;
  const members = list(rawMembers).length ? list(rawMembers) : (rawMembers?.members ?? rawMembers?.users ?? []);
  const target = members.find((m) => m.role === "STAFF") ?? members[1];
  const foreignPatch = target ? await call(ADMIN_B, "PATCH", `/auth/organization/members/${target.id}`, { role: "VIEWER" }) : { status: null };
  const rawForeign = (await call(ADMIN_B, "GET", "/auth/organization/members")).body;
  const foreignMembers = (list(rawForeign).length ? list(rawForeign) : (rawForeign?.members ?? rawForeign?.users ?? [])).filter((m) => members.some((x) => x.id === m.id)).length;
  const audit = list((await call(ADMIN_B, "GET", "/audit/events?limit=50")).body);
  const settingsA = await call(tokenOf("ADMIN"), "GET", "/organization-settings");
  const settingsB = await call(ADMIN_B, "GET", "/organization-settings");
  return { foreignPatch: [foreignPatch.status, code(foreignPatch)], foreignSeesMembers: foreignMembers, foreignAuditCount: audit.length, sameSettings: settingsA.body?.id && settingsA.body?.id === settingsB.body?.id };
});

// 3) Sessões: o que existe para encerrar sessões e trocar a senha.
await step("api:sessoes", async () => {
  const revoke = await call(tokenOf("MANAGER", 1), "POST", "/auth/sessions/revoke-all");
  const change = await call(tokenOf("MANAGER", 1), "POST", "/auth/change-password", {});
  const after = await call(tokenOf("MANAGER", 1), "GET", "/me");
  const me = await call(tokenOf("ADMIN"), "GET", "/me");
  return { revokeAll: revoke.status, tokenAfterRevoke: after.status, changePassword: [change.status, code(change)], meKeys: Object.keys(me.body ?? {}).slice(0, 20) };
});

// 4) Integrações e planos: estados e mensagens.
await step("api:integracoes-planos", async () => {
  const wa = await call(tokenOf("ADMIN"), "GET", "/whatsapp/health");
  const hooks = await call(tokenOf("ADMIN"), "GET", "/webhooks");
  const deliveries = await call(tokenOf("ADMIN"), "GET", "/webhooks/deliveries");
  const status = await call(tokenOf("ADMIN"), "GET", "/billing/status");
  const ent = await call(tokenOf("ADMIN"), "GET", "/commercial/entitlements");
  const admin = await call(tokenOf("ADMIN"), "GET", "/organization-settings/administrative-summary");
  return { whatsapp: [wa.status, JSON.stringify(wa.body).slice(0, 300)], webhooks: [hooks.status, list(hooks.body).length], deliveries: [deliveries.status, list(deliveries.body).length], billing: JSON.stringify(status.body).slice(0, 300), entitlements: JSON.stringify(ent.body).slice(0, 300), adminSummaryKeys: Object.keys(admin.body ?? {}) };
});

// 5) Custo das leituras administrativas (média de 5).
await step("api:tempos", async () => {
  const out = {};
  for (const path of ["/me", "/organization-settings/administrative-summary", "/audit/summary", "/audit/events?limit=20", "/billing/limits", "/commercial/entitlements", "/commercial/context", "/auth/organization/members"]) {
    const t = []; for (let i = 0; i < 5; i++) { const s = Date.now(); await call(tokenOf("ADMIN"), "GET", path); t.push(Date.now() - s); }
    out[path] = Math.round(t.reduce((a, b) => a + b, 0) / t.length);
  }
  // Estatísticas do Postgres são publicadas com atraso: espera assentar antes e depois e desconta o fundo.
  await sleep(3000); const a = snapshot(); await sleep(5000); const base = snapshot();
  for (let i = 0; i < 50; i++) await call(tokenOf("ADMIN"), "GET", "/me");
  await sleep(3000); const b = snapshot();
  const backgroundPerSec = (base.xact - a.xact) / ((base.at - a.at) / 1000);
  return { avgMs: out, xactPerMe: +(((b.xact - base.xact) - backgroundPerSec * ((b.at - base.at) / 1000)) / 50).toFixed(1) };
});

const D = { width: 1440, height: 900 }, M = { width: 390, height: 844 };
const PAGES = [["perfil", "/profile"], ["config", "/settings"], ["acessos", "/settings/access"], ["plano", "/billing"], ["auditoria", "/audit"], ["governanca", "/governance"], ["cockpit", "/cockpit/operations"]];
for (const role of ROLES) for (const [n, route] of PAGES) await capture(`l12-${role.toLowerCase()}-1440-${n}`, { ...D, role, route }, async (page) => { note({ step: `rota:${role}:${n}`, finalUrl: new URL(page.url()).pathname }); });
for (const [n, route] of [["perfil", "/profile"], ["config", "/settings"], ["plano", "/billing"], ["auditoria", "/audit"]]) {
  await capture(`l12-admin-390-${n}`, { ...M, route });
  await capture(`l12-claro-1440-${n}`, { ...D, theme: "light", route });
}
await capture("l12-staff-390-perfil", { ...M, role: "STAFF", route: "/profile" });
await capture("l12-staff-1440-perfil-contexto", { ...D, role: "STAFF", route: "/profile" }, async (page) => { await page.getByText("Contexto operacional").first().scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(800); });
await capture("l12-staff-1440-perfil-seguranca", { ...D, role: "STAFF", route: "/profile" }, async (page) => { await page.locator("[data-change-password]").first().click().catch(() => {}); await page.waitForTimeout(500); await page.locator("[data-account-security]").first().scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(500); });
await capture("l12-admin-1440-conexoes", { ...D, route: "/settings" }, async (page) => { await page.locator("#nexo-connections").scrollIntoViewIfNeeded().catch(() => {}); await page.getByRole("button", { name: "Integrações" }).first().click().catch(() => {}); await page.waitForTimeout(1200); await page.locator("#nexo-connections").scrollIntoViewIfNeeded().catch(() => {}); });
await capture("l12-admin-390-conexoes", { ...M, route: "/settings" }, async (page) => { await page.locator("#nexo-connections").scrollIntoViewIfNeeded().catch(() => {}); await page.getByRole("button", { name: "Integrações" }).first().click().catch(() => {}); await page.waitForTimeout(1200); await page.locator("#nexo-connections").scrollIntoViewIfNeeded().catch(() => {}); });
await step("api-log", async () => {
  const text = (() => { try { return readFileSync(`${OUT}/../api.log`, "utf8"); } catch { return ""; } })();
  const lines = text.split("\n").filter((l) => /ERROR|Unhandled|P2002|commercial\/context/.test(l)).slice(-12).map((l) => l.replace(/\u001b\[[0-9;]*m/g, "").slice(0, 260));
  return { lines };
});

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
