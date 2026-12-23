// F2 · Lote 9 — Equipe: disponibilidade, carga, transferência de responsabilidades e séries recorrentes.
// Fluxos completos pela API e pela interface, com perfis e duas empresas.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote9.mjs
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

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
const key = () => `l9-${randomUUID()}`;
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
const ids = {};
const list = (b) => b?.items ?? b?.data ?? (Array.isArray(b) ? b : []);
const code = (r) => (r.text.match(/[A-Z][A-Z_]{7,}/) ?? [null])[0];
const workday = (() => { for (let i = 1; i < 8; i++) { const d = new Date(Date.now() + i * 86400000); const w = d.getUTCDay(); if (w >= 1 && w <= 5) return d.toISOString().slice(0, 10); } })();
const at = (hhmm, date = workday) => new Date(`${date}T${hhmm}:00.000-03:00`).toISOString();
const schedule = { version: 1, days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, intervals: weekday <= 5 ? [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1080 }] : [] })) };
const patchPerson = async (id, body, token = tokenOf("ADMIN")) => { const p = await api("GET", `/people/${id}`); return call(token, "PATCH", `/people/${id}`, { ...body, expectedUpdatedAt: p?.updatedAt }); };

await step("dados", async () => {
  const all = list(await api("GET", "/people?page=1&limit=50")).sort((x, y) => String(x.name).localeCompare(String(y.name)));
  // Pessoa 3 (2º gestor, sem uso nas capturas) é desligada; Pessoa 2 tem só visitas; Pessoa 1 recebe; Pessoa 4 testa a corrida.
  [ids.a, ids.b, ids.c, ids.d] = [all[3]?.id, all[2]?.id, all[1]?.id, all[4]?.id];
  const people = all;
  const r = await Promise.all([patchPerson(ids.a, { weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 3, dailyServiceOrderCapacity: 2 }), patchPerson(ids.b, { weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 4 }), patchPerson(ids.c, { weeklyWorkSchedule: schedule }), patchPerson(ids.d, { weeklyWorkSchedule: schedule, dailyAppointmentCapacity: 1 })]);
  ids.customer = list(await api("GET", "/customers?page=1&limit=5"))[0]?.id;
  return { workday, people: all.length, candidates: people.length, schedule: r.map((x) => x.status) };
});

const appt = (body, token = tokenOf("ADMIN")) => call(token, "POST", "/appointments", { customerId: ids.customer, ...body });
const os = (body) => call(tokenOf("ADMIN"), "POST", "/service-orders", { customerId: ids.customer, ...body });
await step("carga-e-pendencias", async () => {
  const visits = [];
  for (const [p, s, e] of [[ids.a, "09:00", "10:00"], [ids.a, "10:00", "11:00"], [ids.a, "15:00", "16:00"], [ids.b, "09:00", "10:00"]]) visits.push((await appt({ assignedToPersonId: p, startsAt: at(s), endsAt: at(e), notes: "Visita (teste)" })).status);
  ids.visitA = list(await api("GET", `/appointments?assignedToPersonId=${ids.a}&page=1&limit=10`))[0]?.id;
  const late = await os({ title: "Manutenção atrasada (teste)", assignedToPersonId: ids.a, dueDate: new Date(Date.now() - 2 * 86400000).toISOString() });
  const open = await os({ title: "Instalação em aberto (teste)", assignedToPersonId: ids.a });
  const orphanOs = await os({ title: "O.S. sem responsável (teste)", dueDate: new Date(Date.now() - 86400000).toISOString() });
  const orphanVisit = await appt({ startsAt: at("11:00"), endsAt: at("12:00"), notes: "Visita sem responsável (teste)" });
  // Ausência registrada depois de a visita já estar marcada.
  const absence = await call(tokenOf("ADMIN"), "POST", `/people/${ids.a}/availability-exceptions`, { startsAt: at("14:30"), endsAt: at("17:00"), reason: "Treinamento (teste)" });
  const summary = await api("GET", "/people/operational-summary");
  const pa = list(summary?.people ?? summary).find((p) => p.personId === ids.a);
  return { visits, late: late.status, open: open.status, orphanOs: orphanOs.status, orphanVisit: orphanVisit.status, absence: [absence.status, absence.body?.affectedAppointments?.length ?? null],
    summaryKeys: Object.keys(summary ?? {}), unassigned: summary?.unassigned ?? null,
    personA: pa ? { load: pa.loadStatus, avail: pa.availabilityStatus, open: pa.openServiceOrdersCount, overdue: pa.overdueServiceOrdersCount, today: pa.todayAppointmentsCount, inAbsence: pa.appointmentsInAbsenceCount ?? null } : null };
});

await step("series-recorrentes", async () => {
  const base = { customerId: ids.customer, assignedToPersonId: ids.b, cadence: "WEEKLY", count: 3 };
  const offHours = await call(tokenOf("ADMIN"), "POST", "/appointments/series", { ...base, startsAt: at("19:00"), endsAt: at("20:00"), entryKey: key() });
  const preview = await call(tokenOf("ADMIN"), "POST", "/appointments/series/preview", { ...base, startsAt: at("19:00"), endsAt: at("20:00") });
  const ok = await call(tokenOf("ADMIN"), "POST", "/appointments/series", { ...base, startsAt: at("13:00"), endsAt: at("14:00"), entryKey: key() });
  const managerOverride = await call(tokenOf("MANAGER"), "POST", "/appointments/series", { ...base, startsAt: at("18:30"), endsAt: at("19:30"), entryKey: key(), allowOutsideAvailability: true });
  return { offHours: [offHours.status, code(offHours)], preview: Array.isArray(preview.body) ? preview.body.map((v) => v.availability ?? (v.conflict ? "CONFLICT" : null)) : preview.status, ok: ok.status, managerOverride: [managerOverride.status, code(managerOverride)] };
});

await step("concorrencia", async () => {
  const o = await os({ title: "Edição simultânea (teste)", assignedToPersonId: ids.b });
  const cur = await api("GET", `/service-orders/${o.body?.id}`);
  const [x, y] = await Promise.all([ids.a, ids.c].map((p) => call(tokenOf("ADMIN"), "PATCH", `/service-orders/${o.body?.id}`, { assignedToPersonId: p, expectedUpdatedAt: cur?.updatedAt })));
  const v = await appt({ assignedToPersonId: ids.c, startsAt: at("16:00"), endsAt: at("17:00") });
  const vc = await api("GET", `/appointments/${v.body?.id}`);
  const [p, q] = await Promise.all(["16:30", "08:30"].map((s) => call(tokenOf("ADMIN"), "PATCH", `/appointments/${v.body?.id}`, { startsAt: at(s), endsAt: at(s === "16:30" ? "17:30" : "09:30"), expectedUpdatedAt: vc?.updatedAt })));
  // Capacidade: duas marcações simultâneas na última vaga de A (capacidade 3).
  const racers = await Promise.all([0, 1, 2].map((i) => appt({ assignedToPersonId: ids.d, startsAt: at(["08:00", "10:00", "13:00"][i]), endsAt: at(["08:45", "10:45", "13:45"][i]), notes: `Corrida ${i} (teste)` })));
  return { osEdit: [x.status, y.status], visitEdit: [p.status, q.status], capacityRace: racers.map((r) => [r.status, code(r)]) };
});

await step("desligamento-e-transferencia", async () => {
  const blocked = await patchPerson(ids.a, { active: false });
  const preview = await call(tokenOf("ADMIN"), "GET", `/people/${ids.a}/responsibilities?targetPersonId=${ids.c}`);
  const transfer = await call(tokenOf("ADMIN"), "POST", `/people/${ids.a}/responsibilities/transfer`, { targetPersonId: ids.c, unassignConflicts: true, entryKey: key() });
  const after = await api("GET", "/people/operational-summary");
  const pa = list(after?.people ?? after).find((p) => p.personId === ids.a);
  const deactivate = await patchPerson(ids.a, { active: false });
  // Pessoa com visitas futuras e sem O.S. ativa: antes era desativada deixando as visitas presas.
  const onlyVisits = await patchPerson(ids.b, { active: false });
  const leftover = list(await api("GET", `/appointments?assignedToPersonId=${ids.b}&page=1&limit=50`)).filter((v) => ["SCHEDULED", "CONFIRMED"].includes(v.status)).length;
  const staff = await call(tokenOf("STAFF"), "POST", `/people/${ids.c}/responsibilities/transfer`, { targetPersonId: ids.a, entryKey: key() });
  const foreign = await call(ADMIN_B, "GET", `/people/${ids.a}`);
  return { blocked: [blocked.status, code(blocked)], preview: [preview.status, preview.body?.serviceOrders?.length ?? null, preview.body?.appointments?.length ?? null], transfer: [transfer.status, code(transfer), transfer.body?.moved ?? null],
    afterTransferA: pa ? { open: pa.openServiceOrdersCount, today: pa.todayAppointmentsCount } : null, deactivate: deactivate.status, onlyVisits: [onlyVisits.status, code(onlyVisits)], leftoverOnInactiveB: leftover, staff: staff.status, foreign: foreign.status };
});

const D = { width: 1440, height: 900 }, T = { width: 820, height: 1180 }, M = { width: 390, height: 844 };
for (const [n, v] of [["1440", D], ["820", T], ["390", M]]) {
  await capture(`l9-${n}-equipe`, { ...v, route: "/people" });
  await capture(`l9-claro-${n}-equipe`, { ...v, theme: "light", route: "/people" });
}
await capture("l9-1440-equipe-detalhe", { ...D, route: `/people?personId=${ids.c}` }, async (page) => { await page.locator('[id^="person-row-"]').nth(1).click().catch(() => {}); await page.waitForTimeout(1500); });
await capture("l9-820-equipe-detalhe", { ...T, route: "/people" }, async (page) => { await page.locator('[id^="person-row-"]').nth(1).click().catch(() => {}); await page.waitForTimeout(1500); });
await capture("l9-390-equipe-detalhe", { ...M, route: `/people?personId=${ids.c}` }, async (page) => { await page.locator('[id^="person-row-"]').nth(1).click().catch(() => {}); await page.waitForTimeout(1500); });
await capture("l9-1440-agenda-serie", { ...D, route: `/appointments?action=create` });
await capture("l9-manager-1440-equipe", { ...D, role: "MANAGER", route: "/people" });
await capture("l9-staff-390-equipe", { ...M, role: "STAFF", route: "/people" });
await capture("l9-empresa-b-1440-equipe", { ...D, token: ADMIN_B, route: "/people" });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
