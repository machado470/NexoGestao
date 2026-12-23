// F2 · Lote 11 — Automações, notificações e central de atividades.
// Fluxos completos pela API e pela interface, com perfis e duas empresas.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote11.mjs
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
const key = () => `l11-${randomUUID()}`;
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
const ids = {};
const list = (b) => b?.items ?? b?.data ?? (Array.isArray(b) ? b : []);
const code = (r) => (r.text.match(/[A-Z][A-Z_]{7,}/) ?? [null])[0];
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

// 1) Pilha ociosa: o que roda sozinho (agendadores, executor, filas) e quanto custa.
await step("ocioso:120s", async () => {
  await sleep(20000); // deixa a subida terminar
  const a = snapshot(); await sleep(120000); const b = snapshot();
  const actions = sql(`SELECT action, count(*) FROM "TimelineEvent" WHERE "createdAt" > now() - interval '125 seconds' GROUP BY action ORDER BY 2 DESC LIMIT 10`);
  return { ...delta(a, b), timelineActions: actions.split("\n").filter(Boolean), orgs: Number(sql(`SELECT count(*) FROM "Organization"`)), modes: sql(`SELECT mode, count(*) FROM "OrganizationExecutionConfig" GROUP BY mode`) };
});

// 2) Produtores de notificação: quem recebe o quê.
await step("notificacoes:produtores", async () => {
  const people = list(await api("GET", "/people?page=1&limit=10"));
  const staffPerson = people.find((p) => /Operador/.test(p.role ?? p.name ?? "") || p.name === "Pessoa 2") ?? people[2];
  const customers = list(await api("GET", "/customers?page=1&limit=5"));
  ids.customer = customers[0]?.id;
  const before = Number(sql(`SELECT count(*) FROM "Notification"`));
  const idem = key();
  const o1 = await call(tokenOf("ADMIN"), "POST", "/service-orders", { customerId: ids.customer, title: "Atribuída a outra pessoa (teste)", assignedToPersonId: staffPerson?.id }, { "Idempotency-Key": idem });
  const o2 = await call(tokenOf("ADMIN"), "POST", "/service-orders", { customerId: ids.customer, title: "Atribuída a outra pessoa (teste)", assignedToPersonId: staffPerson?.id }, { "Idempotency-Key": idem });
  ids.order = o1.body?.id;
  await sleep(1500);
  const created = sql(`SELECT n.type, n.title, (SELECT string_agg(u.role::text, ',') FROM "NotificationRecipient" r JOIN "User" u ON u.id = r."userId" WHERE r."notificationId" = n.id) FROM "Notification" n ORDER BY n."createdAt" DESC LIMIT ${Math.max(1, Number(sql(`SELECT count(*) FROM "Notification"`)) - before)}`);
  const admin = await call(tokenOf("ADMIN"), "GET", "/notifications?page=1&limit=20");
  const staff = await call(tokenOf("STAFF"), "GET", "/notifications?page=1&limit=20");
  const byType = sql(`SELECT type, count(*) FROM "Notification" GROUP BY type ORDER BY 2 DESC`);
  return { o1: o1.status, sameKeySameOrder: o1.body?.id === o2.body?.id, newNotifications: created.split("\n").filter(Boolean), adminSees: list(admin.body).map((n) => n.type).slice(0, 6), adminUnread: admin.body?.unreadCount, staffSees: list(staff.body).map((n) => n.type).slice(0, 6), staffUnread: staff.body?.unreadCount, byType: byType.split("\n").filter(Boolean) };
});

// 3) Agenda confirmada / falta: chega a quem atende?
await step("notificacoes:agenda", async () => {
  const people = list(await api("GET", "/people?page=1&limit=10"));
  const staffPerson = people.find((p) => p.name === "Pessoa 2") ?? people[2];
  const start = new Date(Date.now() + 3 * 86400000); start.setUTCHours(13, 0, 0, 0);
  const a = await call(tokenOf("ADMIN"), "POST", "/appointments", { customerId: ids.customer, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3600000).toISOString(), assignedToPersonId: staffPerson?.id, idempotencyKey: key(), allowOutsideAvailability: true });
  const cur = a.body?.id ? await api("GET", `/appointments/${a.body.id}`) : null;
  const conf = a.body?.id ? await call(tokenOf("ADMIN"), "PATCH", `/appointments/${a.body.id}`, { status: "CONFIRMED", expectedUpdatedAt: cur?.updatedAt }) : { status: null };
  await sleep(1000);
  const staff = await call(tokenOf("STAFF"), "GET", "/notifications?page=1&limit=20&category=appointments");
  return { create: [a.status, code(a)], confirm: conf.status, staffAppointmentItems: list(staff.body).map((n) => n.title).slice(0, 5) };
});

// 4) Central: marcar todas, papéis e isolamento entre empresas.
await step("central:leitura-permissoes-isolamento", async () => {
  const mine = await call(tokenOf("ADMIN"), "GET", "/notifications?page=1&limit=5");
  const first = list(mine.body)[0];
  const foreignRead = first ? await call(ADMIN_B, "PATCH", `/notifications/${first.id}/read`) : { status: null };
  const foreignList = await call(ADMIN_B, "GET", "/notifications?page=1&limit=50");
  const leaks = list(foreignList.body).filter((n) => n.id === first?.id).length;
  const readAll = await call(tokenOf("ADMIN"), "POST", "/notifications/read-all");
  const after = await call(tokenOf("ADMIN"), "GET", "/notifications/unread-count");
  const staffFinance = await call(tokenOf("STAFF"), "GET", "/notifications?page=1&limit=20&category=finance");
  const viewerAll = await call(tokenOf("VIEWER"), "GET", "/notifications?page=1&limit=20");
  const t = Date.now(); await call(tokenOf("ADMIN"), "GET", "/notifications?page=1&limit=20"); const listMs = Date.now() - t;
  return { foreignRead: foreignRead.status, leaks, readAll: [readAll.status, readAll.body?.updated], unreadAfter: after.body?.unreadCount ?? after.body, staffFinance: [staffFinance.status, list(staffFinance.body).length], viewerTypes: list(viewerAll.body).map((n) => n.type).slice(0, 5), listMs };
});

// 5) Automações, fila de saída, webhooks e crescimento por operação.
await step("automacoes-outbox-crescimento", async () => {
  const rules = await call(tokenOf("ADMIN"), "GET", "/automation/rules");
  const exec = await call(tokenOf("ADMIN"), "POST", "/automation/execute", { trigger: "APPOINTMENT_CREATED", payload: {} });
  const outbox = sql(`SELECT status, count(*), max(attempts) FROM "OperationalOutboxEvent" GROUP BY status`);
  const webhooks = sql(`SELECT status, count(*), max(attempts) FROM "WebhookDelivery" GROUP BY status`);
  const before = Number(sql(`SELECT count(*) FROM "TimelineEvent"`));
  const c = await api("GET", `/customers/${ids.customer}`);
  await call(tokenOf("ADMIN"), "PATCH", `/customers/${ids.customer}`, { notes: `Nota ${Date.now()}`, expectedUpdatedAt: c.updatedAt });
  const perUpdate = Number(sql(`SELECT count(*) FROM "TimelineEvent"`)) - before;
  const sizes = sql(`SELECT relname, pg_total_relation_size(relid) / 1024 FROM pg_statio_user_tables WHERE relname IN (${TABLES.map((t) => `'${t}'`).join(",")}) ORDER BY 2 DESC`);
  const blocked = sql(`SELECT count(*), count(DISTINCT metadata->>'entityId') FROM "TimelineEvent" WHERE action = 'EXECUTION_BLOCKED'`);
  return { rules: [rules.status, Array.isArray(rules.body) ? rules.body.length : rules.body], execute: [exec.status, exec.body?.disabled ?? code(exec)], outbox: outbox.split("\n").filter(Boolean), webhooks: webhooks.split("\n").filter(Boolean), timelinePerCustomerUpdate: perUpdate, sizesKb: sizes.split("\n").filter(Boolean), executionBlocked: blocked };
});

// 6) Complemento do Lote 10: documento por papel, telefone compartilhado e unificação.
await step("lote10-complemento", async () => {
  const customers = list(await api("GET", "/customers?page=1&limit=6"));
  const [a, b, c] = customers;
  ids.docCustomer = a?.id;
  const ca = await api("GET", `/customers/${a.id}`);
  const setDoc = await call(tokenOf("ADMIN"), "PATCH", `/customers/${a.id}`, { cpfCnpj: "390.533.447-05", expectedUpdatedAt: ca.updatedAt });
  const asStaff = await call(tokenOf("STAFF"), "GET", `/customers/${a.id}`);
  const asManager = await call(tokenOf("MANAGER"), "GET", `/customers/${a.id}`);
  const asViewerList = await call(tokenOf("VIEWER"), "GET", "/customers?page=1&limit=6");
  const viewerDoc = list(asViewerList.body).find((x) => x.id === a.id)?.cpfCnpj ?? null;
  const staffChange = await call(tokenOf("STAFF"), "PATCH", `/customers/${a.id}`, { cpfCnpj: null, expectedUpdatedAt: asStaff.body?.updatedAt });
  // Telefone compartilhado: sem confirmação é recusado com quem já usa; com confirmação passa.
  const cb = await api("GET", `/customers/${b.id}`);
  const shared = await call(tokenOf("ADMIN"), "PATCH", `/customers/${b.id}`, { phone: ca.phone, expectedUpdatedAt: cb.updatedAt });
  const sharedOk = await call(tokenOf("ADMIN"), "PATCH", `/customers/${b.id}`, { phone: ca.phone, allowSharedPhone: true, expectedUpdatedAt: cb.updatedAt });
  // Duplicado por nome para a unificação (a cota do plano FREE impede criar clientes novos aqui).
  const cc = await api("GET", `/customers/${c.id}`);
  await call(tokenOf("ADMIN"), "PATCH", `/customers/${c.id}`, { name: a.name.toUpperCase(), expectedUpdatedAt: cc.updatedAt });
  ids.mergeTarget = a.id; ids.mergeSource = c.id;
  const dupes = await call(tokenOf("ADMIN"), "GET", "/customers/duplicates");
  const preview = await call(tokenOf("ADMIN"), "GET", `/customers/${a.id}/merge-preview?sourceId=${c.id}`);
  const previewManager = await call(tokenOf("MANAGER"), "GET", `/customers/${a.id}/merge-preview?sourceId=${c.id}`);
  const previewForeign = await call(ADMIN_B, "GET", `/customers/${a.id}/merge-preview?sourceId=${c.id}`);
  return { setDoc: setDoc.status, staffSees: asStaff.body?.cpfCnpj, managerSees: asManager.body?.cpfCnpj, viewerSees: viewerDoc, staffChangeDoc: [staffChange.status, code(staffChange)],
    sharedPhone: [shared.status, code(shared), msg(shared)], sharedPhoneConfirmed: sharedOk.status, duplicates: [dupes.status, dupes.body?.groups?.length ?? null],
    preview: [preview.status, preview.body?.moves ? Object.entries(preview.body.moves).filter(([, n]) => n).map(([k, n]) => `${k}:${n}`).join(",") : code(preview), (preview.body?.blockers ?? []).length], previewManager: previewManager.status, previewForeign: previewForeign.status };
});

const D = { width: 1440, height: 900 }, T = { width: 820, height: 1180 }, M = { width: 390, height: 844 };
for (const [n, v] of [["1440", D], ["820", T], ["390", M]]) await capture(`l11-${n}-atividade`, { ...v, route: "/activity" });
await capture("l11-claro-1440-atividade", { ...D, theme: "light", route: "/activity" });
await capture("l11-claro-390-atividade", { ...M, theme: "light", route: "/activity" });
await capture("l11-staff-390-atividade", { ...M, role: "STAFF", route: "/activity" });
await capture("l11-staff-1440-atividade", { ...D, role: "STAFF", route: "/activity" });
await capture("l10c-staff-1440-cliente", { ...D, role: "STAFF", route: `/customers?customerId=${ids.docCustomer ?? ""}` }, async (page) => { await page.getByRole("button", { name: /Editar cadastro/ }).first().click().catch(() => {}); await page.waitForTimeout(1200); await page.getByText("Avançado").first().click().catch(() => {}); await page.waitForTimeout(800); });
await capture("l10c-1440-duplicados", { ...D, route: "/customers" }, async (page) => { await page.locator("[data-customer-duplicates-trigger]").first().click(); await page.waitForTimeout(1500); });
await capture("l10c-1440-unificar-previa", { ...D, route: "/customers" }, async (page) => { await page.locator("[data-customer-duplicates-trigger]").first().click(); await page.waitForTimeout(1500); await page.locator("[data-customer-merge-start]").first().click(); await page.waitForTimeout(1500); });
await capture("l10c-390-unificar-previa", { ...M, route: "/customers" }, async (page) => { await page.locator("[data-customer-duplicates-trigger]").first().click(); await page.waitForTimeout(1500); await page.locator("[data-customer-merge-start]").first().click(); await page.waitForTimeout(1500); });
await capture("l10c-1440-telefone-compartilhado", { ...D, route: `/customers?customerId=${ids.mergeSource ?? ""}` }, async (page) => {
  await page.getByRole("button", { name: /Editar cadastro/ }).first().click(); await page.waitForTimeout(1200);
  const phone = page.locator("#edit-customer-phone, input[type=tel]").first(); await phone.fill("11988880000").catch(() => {});
  const other = await (await fetch(`${API}/customers/${ids.docCustomer}`, { headers: { Authorization: `Bearer ${tokenOf("ADMIN")}` } })).json().catch(() => null);
  const otherPhone = (other?.data ?? other)?.phone; if (otherPhone) await phone.fill(otherPhone).catch(() => {});
  await page.getByRole("button", { name: /Salvar/ }).last().click().catch(() => {}); await page.waitForTimeout(1500);
});
await capture("l11-1440-execucoes-os", { ...D, route: `/service-orders?serviceOrderId=${ids.order ?? ""}` });

// Medida final de custo (pilha já usada).
await step("ocioso-final:60s", async () => { const a = snapshot(); await sleep(60000); return delta(a, snapshot()); });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
