// F2 · Lote 10 — Clientes, fornecedores e relacionamento.
// Fluxos completos pela API e pela interface, com perfis e duas empresas.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote10.mjs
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
const key = () => `l10-${randomUUID()}`;
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
const ids = {};
const list = (b) => b?.items ?? b?.data ?? (Array.isArray(b) ? b : []);
const code = (r) => (r.text.match(/[A-Z][A-Z_]{7,}/) ?? [null])[0];
const msg = (r) => r.body?.message ?? r.body?.error ?? null;
const cust = (body, token = tokenOf("ADMIN")) => call(token, "POST", "/customers", body);
const timed = async (fn) => { const t = Date.now(); const r = await fn(); return [r, Date.now() - t]; };

await step("clientes:qualidade-e-duplicidade", async () => {
  const base = await cust({ name: "Maria Souza (teste)", phone: "(11) 98888-1000", email: "maria.souza@exemplo.invalid", cpfCnpj: "529.982.247-25", address: "Rua A, 10" });
  ids.customer = base.body?.id;
  const samePhoneFormatted = await cust({ name: "Maria S. (teste)", phone: "11988881000" });
  const sameEmailUpper = await cust({ name: "Maria (teste)", phone: "11977770000", email: "MARIA.SOUZA@exemplo.invalid" });
  const sameDoc = await cust({ name: "Maria Souza 2 (teste)", phone: "11966660000", cpfCnpj: "52998224725" });
  const invalidDoc = await cust({ name: "CPF inválido (teste)", phone: "11955550000", cpfCnpj: "111.111.111-11" });
  const shortPhone = await cust({ name: "Telefone curto (teste)", phone: "123" });
  const similarName = await cust({ name: "maria souza (teste)", phone: "11944440000" });
  const others = list((await call(tokenOf("ADMIN"), "GET", "/customers?page=1&limit=5")).body).filter((c) => c.id !== ids.customer);
  const target = others[0];
  const patchInvalidDoc = target ? await call(tokenOf("ADMIN"), "PATCH", `/customers/${target.id}`, { cpfCnpj: "111.111.111-11", expectedUpdatedAt: target.updatedAt }) : { status: null, body: null };
  const patchDupDoc = target ? await call(tokenOf("ADMIN"), "PATCH", `/customers/${target.id}`, { cpfCnpj: "52998224725", expectedUpdatedAt: target.updatedAt }) : { status: null, body: null };
  const patchShortPhone = target ? await call(tokenOf("ADMIN"), "PATCH", `/customers/${target.id}`, { phone: "123", expectedUpdatedAt: target.updatedAt }) : { status: null, body: null };
  const patchDupPhone = target ? await call(tokenOf("ADMIN"), "PATCH", `/customers/${target.id}`, { phone: "(11) 98888-1000", expectedUpdatedAt: target.updatedAt }) : { status: null, body: null };
  const dupes = await call(tokenOf("ADMIN"), "GET", "/customers/duplicates");
  const staffDupes = await call(tokenOf("STAFF"), "GET", "/customers/duplicates");
  return { base: base.status, samePhoneFormatted: [samePhoneFormatted.status, msg(samePhoneFormatted)], sameEmailUpper: [sameEmailUpper.status, msg(sameEmailUpper)],
    sameDoc: [sameDoc.status, msg(sameDoc)], invalidDoc: [invalidDoc.status, msg(invalidDoc)], shortPhone: [shortPhone.status, msg(shortPhone)], similarName: similarName.status,
    duplicatesEndpoint: [dupes.status, dupes.body?.groups?.length ?? null, staffDupes.status],
    updates: { invalidDoc: [patchInvalidDoc.status, msg(patchInvalidDoc)], dupDoc: [patchDupDoc.status, msg(patchDupDoc)], shortPhone: [patchShortPhone.status, msg(patchShortPhone)], dupPhone: [patchDupPhone.status, msg(patchDupPhone)] } };
});

await step("fornecedores:cadastro", async () => {
  const s = await call(tokenOf("ADMIN"), "POST", "/commerce/suppliers", { name: "Distribuidora Alfa (teste)", document: "11222333000181", email: "Compras@Alfa.invalid", phone: "(11) 3000-1000" });
  ids.supplier = s.body?.id;
  const dupDoc = await call(tokenOf("ADMIN"), "POST", "/commerce/suppliers", { name: "Alfa Outra (teste)", document: "11222333000181" });
  const invalidDoc = await call(tokenOf("ADMIN"), "POST", "/commerce/suppliers", { name: "CNPJ inválido (teste)", document: "11111111111111" });
  const sameName = await call(tokenOf("ADMIN"), "POST", "/commerce/suppliers", { name: "distribuidora alfa (teste)" });
  const edit = await call(tokenOf("ADMIN"), "PATCH", `/commerce/suppliers/${ids.supplier}`, { phone: "(11) 3000-2000", notes: "Entrega às terças (teste)", expectedUpdatedAt: (await call(tokenOf("ADMIN"), "GET", `/commerce/suppliers/${ids.supplier}`)).body?.supplier?.updatedAt });
  const detail = await call(tokenOf("ADMIN"), "GET", `/commerce/suppliers/${ids.supplier}`);
  const staff = await call(tokenOf("STAFF"), "POST", "/commerce/suppliers", { name: "STAFF (teste)" });
  const foreign = await call(ADMIN_B, "GET", `/commerce/suppliers?page=1&q=Alfa`);
  return { create: s.status, stored: { email: s.body?.email, phone: s.body?.phone }, dupDoc: [dupDoc.status, msg(dupDoc)], invalidDoc: [invalidDoc.status, msg(invalidDoc)], sameName: sameName.status,
    edit: [edit.status, code(edit)], detail: [detail.status, detail.body?.purchaseOrders?.length ?? detail.body?.summary ?? null], staff: staff.status, foreignSees: list(foreign.body).length };
});

await step("relacionamento:integracao", async () => {
  // Produto, pedido de venda, O.S., visita e cobrança para o mesmo cliente.
  const p = await api("POST", "/commerce/products", { kind: "SIMPLE", expectedCurrency: "BRL", sku: "LAMP-LED", name: "Lâmpada LED (teste)", minQuantity: 1, costCents: 800, saleCents: 2000 });
  ids.product = p?.id;
  if (ids.product) await call(tokenOf("ADMIN"), "POST", "/commerce/movements", { entryKey: key(), productId: ids.product, direction: "IN", quantity: 20, reason: "Saldo inicial (teste)" });
  const so = await call(tokenOf("ADMIN"), "POST", "/commerce/sales-orders", { entryKey: key(), expectedCurrency: "BRL", customerId: ids.customer, lines: [{ productId: ids.product, quantity: 2 }] });
  const os = await call(tokenOf("ADMIN"), "POST", "/service-orders", { customerId: ids.customer, title: "Instalação de luminárias (teste)", amountCents: 25000 });
  const visit = await call(tokenOf("ADMIN"), "POST", "/appointments", { customerId: ids.customer, startsAt: new Date(Date.now() + 2 * 86400000).toISOString(), notes: "Medição (teste)" });
  const k = key();
  const charge = await call(tokenOf("ADMIN"), "POST", "/finance/charges", { customerId: ids.customer, amountCents: 9900, dueDate: new Date(Date.now() - 3 * 86400000).toISOString(), notes: "Cobrança vencida (teste)", idempotencyKey: k }, { "Idempotency-Key": k });
  const [ws, ms] = await timed(() => call(tokenOf("ADMIN"), "GET", `/customers/${ids.customer}/workspace`));
  const viewer = await call(tokenOf("VIEWER"), "GET", `/customers/${ids.customer}/workspace`);
  const viewerCustomer = await call(tokenOf("VIEWER"), "GET", `/customers/${ids.customer}`);
  const foreign = await call(ADMIN_B, "GET", `/customers/${ids.customer}/workspace`);
  const [summary, summaryMs] = await timed(() => call(tokenOf("ADMIN"), "GET", "/customers/operational-summary"));
  const mine = list(summary.body?.customers ?? summary.body).find((c) => c.customerId === ids.customer);
  return { so: so.status, os: os.status, visit: visit.status, charge: charge.status, workspaceMs: ms, summaryMs,
    workspaceKeys: Object.keys(ws.body ?? {}), salesOrdersInWorkspace: ws.body?.salesOrders?.length ?? null, pending: ws.body?.pending ?? null,
    viewer: { status: viewer.status, charges: viewer.body?.charges?.length ?? null, total: viewer.body?.totalSpentCents ?? null, cpf: viewerCustomer.body?.cpfCnpj ?? null },
    foreign: foreign.status, summaryForCustomer: mine ? { priority: mine.priority, nextAction: mine.nextAction ?? mine.recommendedAction ?? null } : null };
});

// Ajustes aprovados do Lote 9.
await step("lote9-ajustes", async () => {
  const manager = await call(tokenOf("MANAGER"), "GET", "/people/operational-summary");
  const staff = await call(tokenOf("STAFF"), "GET", "/people/operational-summary");
  const people = list(manager.body?.people ?? []);
  const o = await call(tokenOf("ADMIN"), "POST", "/service-orders", { customerId: ids.customer, title: "Reabrir ao perder responsável (teste)", assignedToPersonId: list((await api("GET", "/people?page=1&limit=5")))[1]?.id });
  const cur = await api("GET", `/service-orders/${o.body?.id}`);
  const assigned = await call(tokenOf("ADMIN"), "PATCH", `/service-orders/${o.body?.id}`, { status: "ASSIGNED", expectedUpdatedAt: cur?.updatedAt });
  const cur2 = await api("GET", `/service-orders/${o.body?.id}`);
  const unassign = await call(tokenOf("ADMIN"), "PATCH", `/service-orders/${o.body?.id}`, { assignedToPersonId: null, expectedUpdatedAt: cur2?.updatedAt });
  const after = await api("GET", `/service-orders/${o.body?.id}`);
  return { manager: manager.status, managerHidesNotes: people.every((p) => p.workloadNotes === null && (p.risk?.riskScore ?? null) === null), managerSeesUnassigned: Boolean(manager.body?.unassigned), staff: staff.status,
    reopen: { assigned: assigned.status, unassign: unassign.status, status: after?.status, assignee: after?.assignedToPersonId ?? null } };
});

const D = { width: 1440, height: 900 }, T = { width: 820, height: 1180 }, M = { width: 390, height: 844 };
for (const [n, v] of [["1440", D], ["820", T], ["390", M]]) {
  await capture(`l10-${n}-clientes`, { ...v, route: "/customers" });
  await capture(`l10-${n}-cliente-detalhe`, { ...v, route: `/customers?customerId=${ids.customer}` });
  await capture(`l10-${n}-cliente-servicos`, { ...v, route: `/customers?customerId=${ids.customer}` }, async (page) => { await page.getByRole("tab", { name: /Serviços/ }).first().click().catch(() => {}); await page.waitForTimeout(800); });
}
await capture("l10-claro-1440-cliente-detalhe", { ...D, theme: "light", route: `/customers?customerId=${ids.customer}` });
await capture("l10-claro-390-clientes", { ...M, theme: "light", route: "/customers" });
await capture("l10-1440-fornecedores", { ...D, route: "/purchases?tab=suppliers" }, async (page) => { await page.getByRole("tab", { name: /Fornecedores/ }).first().click().catch(() => page.getByText("Fornecedores").first().click().catch(() => {})); await page.waitForTimeout(1200); });
await capture("l10-390-fornecedores", { ...M, route: "/purchases?tab=suppliers" }, async (page) => { await page.getByRole("tab", { name: /Fornecedores/ }).first().click().catch(() => page.getByText("Fornecedores").first().click().catch(() => {})); await page.waitForTimeout(1200); });
await capture("l10-viewer-1440-cliente-detalhe", { ...D, role: "VIEWER", route: `/customers?customerId=${ids.customer}` });
await capture("l10-manager-1440-equipe", { ...D, role: "MANAGER", route: "/people" });
await capture("l10-1440-fornecedor-editar", { ...D, route: "/purchases?tab=suppliers" }, async (page) => { await page.getByRole("tab", { name: /Fornecedores/ }).first().click().catch(() => page.getByText("Fornecedores").first().click().catch(() => {})); await page.waitForTimeout(1200); await page.locator("[data-supplier-edit]").first().click().catch(() => {}); await page.waitForTimeout(800); });
await capture("l10-staff-390-cliente-detalhe", { ...M, role: "STAFF", route: `/customers?customerId=${ids.customer}` });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
