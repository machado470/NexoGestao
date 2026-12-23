// F2 · Lote 8 — Ordens de Serviço e Agenda: ciclo da O.S., materiais, disponibilidade, conflitos e notificações.
// Fluxos completos pela API e pela interface, com perfis e duas empresas.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote8.mjs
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
const key = () => `l8-${randomUUID()}`;
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
const ids = {};
const list = (b) => b?.items ?? b?.data ?? (Array.isArray(b) ? b : []);
const code = (r) => (r.text.match(/[A-Z][A-Z_]{7,}/) ?? [null])[0];
// Próximo dia útil (seg–sex) a partir de amanhã; horários em São Paulo (UTC−3).
const workday = (() => { for (let i = 1; i < 8; i++) { const d = new Date(Date.now() + i * 86400000); const w = d.getUTCDay(); if (w >= 1 && w <= 5) return d.toISOString().slice(0, 10); } })();
const at = (hhmm, date = workday) => new Date(`${date}T${hhmm}:00.000-03:00`).toISOString();
const schedule = { version: 1, days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, intervals: weekday <= 5 ? [{ startMinute: 480, endMinute: 720 }, { startMinute: 780, endMinute: 1080 }] : [] })) };

await step("dados", async () => {
  const people = list(await api("GET", "/people?page=1&limit=50")).filter((p) => p.active !== false);
  ids.personA = people[0]?.id; ids.personB = people[1]?.id ?? people[0]?.id;
  const sa = await call(tokenOf("ADMIN"), "PATCH", `/people/${ids.personA}`, { weeklyWorkSchedule: schedule });
  const sb = await call(tokenOf("ADMIN"), "PATCH", `/people/${ids.personB}`, { weeklyWorkSchedule: schedule });
  const ex = await call(tokenOf("ADMIN"), "POST", `/people/${ids.personA}/availability-exceptions`, { startsAt: at("14:00"), endsAt: at("16:00"), reason: "Consulta médica (teste)" });
  const customers = list(await api("GET", "/customers?page=1&limit=5")).map((c) => c.id);
  ids.customer = customers[0]; ids.customer2 = customers[1] ?? customers[0];
  const p = await api("POST", "/commerce/products", { kind: "SIMPLE", expectedCurrency: "BRL", sku: "FILTRO-AR", name: "Filtro de ar (teste)", minQuantity: 2, costCents: 2500, saleCents: 6000 });
  ids.product = p?.id;
  if (ids.product) await call(tokenOf("ADMIN"), "POST", "/commerce/movements", { entryKey: key(), productId: ids.product, direction: "IN", quantity: 10, reason: "Saldo inicial (teste)" });
  return { workday, people: people.length, schedule: [sa.status, sb.status], exception: ex.status, product: Boolean(ids.product) };
});

const appt = (body) => call(tokenOf("ADMIN"), "POST", "/appointments", { customerId: ids.customer, ...body });
await step("agenda:disponibilidade-e-conflitos", async () => {
  const ok = await appt({ assignedToPersonId: ids.personA, startsAt: at("09:00"), endsAt: at("10:00"), notes: "Visita técnica (teste)" });
  ids.apptOk = ok.body?.id;
  const overlap = await appt({ assignedToPersonId: ids.personA, startsAt: at("09:30"), endsAt: at("10:30") });
  const otherPerson = await appt({ assignedToPersonId: ids.personB, startsAt: at("09:30"), endsAt: at("10:30"), notes: "Outra pessoa, mesmo horário (teste)" });
  const absence = await appt({ assignedToPersonId: ids.personA, startsAt: at("14:30"), endsAt: at("15:30"), notes: "Durante a ausência (teste)" });
  const offHours = await appt({ assignedToPersonId: ids.personA, startsAt: at("19:00"), endsAt: at("20:00"), notes: "Fora da jornada (teste)" });
  const lunch = await appt({ assignedToPersonId: ids.personA, startsAt: at("12:15"), endsAt: at("12:45"), notes: "No intervalo (teste)" });
  const unassigned = await appt({ startsAt: at("19:00"), endsAt: at("20:00"), notes: "Sem responsável (teste)" });
  // Reagendamento inválido (fim antes do início) e reagendamento para cima de outro horário.
  const cur = await api("GET", `/appointments/${ids.apptOk}`);
  const backwards = await call(tokenOf("ADMIN"), "PATCH", `/appointments/${ids.apptOk}`, { startsAt: at("11:00"), endsAt: at("10:30"), expectedUpdatedAt: cur?.updatedAt });
  const avail = await api("GET", `/people/${ids.personA}/agenda-availability?date=${workday}`);
  return {
    ok: ok.status, overlap: [overlap.status, code(overlap)], otherPerson: otherPerson.status, absence: [absence.status, code(absence)],
    offHours: [offHours.status, code(offHours)], lunch: [lunch.status, code(lunch)], unassigned: unassigned.status, backwards: [backwards.status, code(backwards)],
    availability: avail?.metrics ?? avail?.status ?? null,
  };
});

await step("agenda:confirmacao-e-cancelamento", async () => {
  const c = await appt({ assignedToPersonId: ids.personB, startsAt: at("11:00"), endsAt: at("12:00"), notes: "Para confirmar (teste)" });
  ids.apptConfirm = c.body?.id;
  const cur = await api("GET", `/appointments/${ids.apptConfirm}`);
  const confirm = await call(tokenOf("ADMIN"), "PATCH", `/appointments/${ids.apptConfirm}`, { status: "CONFIRMED", expectedUpdatedAt: cur?.updatedAt });
  const after = await api("GET", `/appointments/${ids.apptConfirm}`);
  const cancelTarget = await appt({ assignedToPersonId: ids.personB, startsAt: at("15:00"), endsAt: at("16:00"), notes: "Para cancelar (teste)" });
  const cc = await api("GET", `/appointments/${cancelTarget.body?.id}`);
  const cancel = await call(tokenOf("ADMIN"), "PATCH", `/appointments/${cancelTarget.body?.id}`, { status: "CANCELED", expectedUpdatedAt: cc?.updatedAt });
  const reuse = await appt({ assignedToPersonId: ids.personB, startsAt: at("15:00"), endsAt: at("16:00"), notes: "Horário liberado pelo cancelamento (teste)" });
  const viewer = await call(tokenOf("VIEWER"), "POST", "/appointments", { customerId: ids.customer, startsAt: at("16:00"), endsAt: at("16:30") });
  const foreign = await call(ADMIN_B, "GET", `/appointments/${ids.apptOk}`);
  return { confirm: [confirm.status, code(confirm)], persistedStatus: after?.status, cancel: [cancel.status, code(cancel)], reuse: reuse.status, viewer: viewer.status, foreign: foreign.status };
});

const os = (body) => call(tokenOf("ADMIN"), "POST", "/service-orders", { customerId: ids.customer, ...body });
const patchOs = async (id, body) => { const cur = await api("GET", `/service-orders/${id}`); return call(tokenOf("ADMIN"), "PATCH", `/service-orders/${id}`, { ...body, expectedUpdatedAt: cur?.updatedAt }); };
const productState = async () => { const p = list(await api("GET", "/commerce/products?page=1&limit=100")).find((x) => x.id === ids.product); return { onHand: p?.onHand, reserved: p?.reservedQuantity }; };
await step("os:ciclo-completo", async () => {
  const r = await os({ title: "Troca de filtro (teste)", description: "Ar-condicionado sala 2", assignedToPersonId: ids.personA, amountCents: 18000, appointmentId: ids.apptOk });
  ids.os = r.body?.id;
  const assigned = await patchOs(ids.os, { status: "ASSIGNED" });
  const started = await patchOs(ids.os, { status: "IN_PROGRESS" });
  const res1 = await call(tokenOf("ADMIN"), "POST", "/commerce/reservations", { entryKey: key(), productId: ids.product, serviceOrderId: ids.os, quantity: 2 });
  const res2 = await call(tokenOf("ADMIN"), "POST", "/commerce/reservations", { entryKey: key(), productId: ids.product, serviceOrderId: ids.os, quantity: 1 });
  const consumed = res1.body?.id ? await call(tokenOf("ADMIN"), "POST", `/commerce/reservations/${res1.body.id}/consume`, {}) : { status: null };
  const before = await productState();
  const done = await patchOs(ids.os, { status: "DONE" }); // uma reserva ainda aberta
  const after = await productState();
  const detail = await api("GET", `/service-orders/${ids.os}`);
  const appointment = await api("GET", `/appointments/${ids.apptOk}`);
  const charges = list(await api("GET", "/finance/charges?page=1&limit=100")).filter((c) => c.serviceOrderId === ids.os);
  const timeline = list(await api("GET", `/timeline/service-orders/${ids.os}`)).map((e) => e.action);
  return {
    create: r.status, steps: [assigned.status, started.status, res1.status, res2.status, consumed.status], done: [done.status, code(done)],
    product: { before, after }, osStatus: detail?.status, appointmentAfterDone: appointment?.status,
    charges: charges.map((c) => [c.status, c.amountCents]), timeline,
  };
});

await step("os:cancelamento-com-material", async () => {
  const r = await os({ title: "Instalação cancelada (teste)", assignedToPersonId: ids.personB });
  const res = await call(tokenOf("ADMIN"), "POST", "/commerce/reservations", { entryKey: key(), productId: ids.product, serviceOrderId: r.body?.id, quantity: 2 });
  const before = await productState();
  const cancel = await patchOs(r.body?.id, { status: "CANCELED", cancellationReason: "Cliente desistiu (teste)" });
  const after = await productState();
  const reservations = list(await api("GET", `/commerce/reservations/${r.body?.id}`)).map((x) => ({ released: Boolean(x.releasedAt), consumed: Boolean(x.consumedAt) }));
  return { reserve: res.status, cancel: [cancel.status, code(cancel)], product: { before, after }, reservations };
});

await step("os:permissoes-e-isolamento", async () => {
  const staff = await call(tokenOf("STAFF"), "POST", "/service-orders", { customerId: ids.customer2, title: "STAFF (teste)" });
  const viewer = await call(tokenOf("VIEWER"), "POST", "/service-orders", { customerId: ids.customer2, title: "VIEWER (teste)" });
  const foreign = await call(ADMIN_B, "GET", `/service-orders/${ids.os}`);
  const late = await os({ title: "Revisão atrasada (teste)", assignedToPersonId: ids.personB, scheduledFor: new Date(Date.now() - 2 * 86400000).toISOString() });
  return { staff: staff.status, viewer: viewer.status, foreign: foreign.status, late: late.status };
});

// Telas
const D = { width: 1440, height: 900 }, M = { width: 390, height: 844 };
await capture("l8-1440-agenda-dia", { ...D, route: `/appointments?date=${workday}` });
await capture("l8-1440-agenda-semana", { ...D, route: `/appointments?date=${workday}&view=week` });
await capture("l8-1440-agenda-mes", { ...D, route: `/appointments?date=${workday}&view=month` });
await capture("l8-390-agenda-dia", { ...M, route: `/appointments?date=${workday}` });
await capture("l8-390-agenda-semana", { ...M, route: `/appointments?date=${workday}&view=week` });
await capture("l8-1440-calendario-semana", { ...D, route: `/calendar` }, async (page) => { await page.getByRole("button", { name: "Semana" }).first().click().catch(() => {}); await page.waitForTimeout(800); });
await capture("l8-390-calendario", { ...M, route: `/calendar` });
await capture("l8-1440-novo-agendamento", { ...D, route: `/appointments?action=create` });
await capture("l8-390-novo-agendamento", { ...M, route: `/appointments?action=create` });
await capture("l8-1440-os-lista", { ...D, route: "/service-orders" });
await capture("l8-390-os-lista", { ...M, route: "/service-orders" });
await capture("l8-1440-os-detalhe", { ...D, route: `/service-orders?serviceOrderId=${ids.os}` });
await capture("l8-390-os-detalhe", { ...M, route: `/service-orders?serviceOrderId=${ids.os}` });
await capture("l8-1440-nova-os", { ...D, route: "/service-orders?action=create" });
await capture("l8-claro-1440-agenda-dia", { ...D, theme: "light", route: `/appointments?date=${workday}` });
await capture("l8-claro-1440-os-lista", { ...D, theme: "light", route: "/service-orders" });
await capture("l8-staff-390-os", { ...M, role: "STAFF", route: "/service-orders" });
await capture("l8-viewer-1440-agenda", { ...D, role: "VIEWER", route: `/appointments?date=${workday}` });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
