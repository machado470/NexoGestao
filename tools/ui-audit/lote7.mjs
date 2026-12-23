// F2 · Lote 7 — Financeiro operacional: cobranças (O.S., pedidos, avulsas), pagamento parcial, duplicidade,
// contas a pagar, vendas sem cobrança, PDV, isolamento entre empresas e telas em desktop/celular, claro/escuro.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote7.mjs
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
const key = () => `l7-${randomUUID()}`;
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
const ids = {};

// 1. Dados da empresa A em todos os módulos.
await step("api:dados", async () => {
  const c = await api("GET", "/customers?page=1&limit=5");
  const customers = (c?.items ?? c?.data ?? c ?? []).map((x) => x.id);
  ids.customer = customers[0]; ids.customer2 = customers[1] ?? customers[0];
  for (const [sku, name, cost, sale, qty] of [["CABO-USB-C", "Cabo USB-C 1 m", 1290, 2990, 40], ["FONE-BT", "Fone Bluetooth", 6000, 12990, 10]]) {
    const p = await api("POST", "/commerce/products", { kind: "SIMPLE", expectedCurrency: "BRL", sku, name, minQuantity: 2, costCents: cost, saleCents: sale });
    ids[sku] = p.id;
    await api("POST", "/commerce/movements", { entryKey: key(), productId: p.id, direction: "IN", quantity: qty, reason: "Saldo inicial (teste sintético)" });
  }
  // Pedido enviado SEM cobrança e pedido enviado COM cobrança (gerada pelo pedido).
  const so = async (sku, q) => { const o = await api("POST", "/commerce/sales-orders", { entryKey: key(), expectedCurrency: "BRL", customerId: ids.customer, lines: [{ productId: ids[sku], quantity: q }] }); await api("POST", `/commerce/sales-orders/${o.id}/fulfill`, {}); return o; };
  ids.orderNoCharge = (await so("CABO-USB-C", 2)).id;
  ids.orderCharged = (await so("FONE-BT", 1)).id;
  await api("POST", `/commerce/sales-orders/${ids.orderCharged}/charge`, { entryKey: key(), dueDate: `${day(10)}T12:00:00.000Z` });
  // O.S. com cobrança.
  // A criação de O.S. pela API pode ser recusada nesta pilha (WhatsApp desativado); sem O.S., segue sem ela.
  try { const os = await api("POST", "/service-orders", { customerId: ids.customer2, title: "Instalação de rede (teste sintético)" }); ids.os = os?.id ?? os?.serviceOrder?.id; } catch (e) { ids.osError = String(e).slice(0, 120); }
  // Cobranças avulsas: uma vencida (vencimento no passado), uma a vencer, uma da O.S.
  const charge = async (body, idem) => api("POST", "/finance/charges", { customerId: ids.customer, ...body, ...(idem ? { idempotencyKey: idem } : {}) }, idem ? { "Idempotency-Key": idem } : {});
  ids.overdue = (await charge({ amountCents: 45000, dueDate: `${day(-12)}T12:00:00.000Z`, notes: "Mensalidade de suporte (vencida)" }))?.id;
  ids.partial = (await charge({ amountCents: 30000, dueDate: `${day(5)}T12:00:00.000Z`, notes: "Projeto em duas parcelas" }))?.id;
  if (ids.os) ids.osCharge = (await charge({ customerId: ids.customer2, amountCents: 18000, dueDate: `${day(3)}T12:00:00.000Z`, serviceOrderId: ids.os }))?.id;
  await call(tokenOf("ADMIN"), "POST", "/finance/charges/automation/overdue", {});
  // Contas a pagar e conta de caixa.
  try {
    const account = await api("POST", "/finance/treasury/accounts", { entryKey: key(), name: "Conta principal (teste)", currency: "BRL", openingBalanceCents: 200000 });
    ids.account = account?.ids?.[0] ?? account?.id;
    ids.payables = await api("POST", "/finance/treasury/payables", { entryKey: key(), title: "Aluguel da loja", currency: "BRL", totalCents: 240000, dueDates: [day(-2), day(28)] });
  } catch (e) { ids.treasuryError = String(e).slice(0, 160); }
  return { customer: Boolean(ids.customer), os: Boolean(ids.os), osError: ids.osError ?? null, payables: Boolean(ids.payables), charges: [ids.overdue, ids.partial, ids.osCharge].filter(Boolean).length, account: Boolean(ids.account), treasuryError: ids.treasuryError ?? null };
});

// 2. Pagamento parcial (regra atual) e prevenção de duplicidade na baixa (mesma chave duas vezes).
await step("api:parcial-e-duplicidade", async () => {
  const partial = await call(tokenOf("ADMIN"), "POST", `/finance/charges/${ids.partial}/pay`, { method: "PIX", amountCents: 12000, idempotencyKey: key() });
  const idem = key();
  const pay = () => call(tokenOf("ADMIN"), "POST", `/finance/charges/${ids.overdue}/pay`, { method: "PIX", amountCents: 45000, idempotencyKey: idem }, { "Idempotency-Key": idem });
  const first = await pay();
  const second = await pay();
  const other = await call(tokenOf("ADMIN"), "POST", `/finance/charges/${ids.overdue}/pay`, { method: "PIX", amountCents: 45000, idempotencyKey: key() });
  const detail = await api("GET", `/finance/charges/${ids.overdue}`);
  return { partialStatus: partial.status, partialReason: (partial.text.match(/PAYMENT_AMOUNT_[A-Z]+|exatamente[^"]*/) ?? [null])[0], payFirst: first.status, paySameKey: second.status, payNewKey: other.status, payments: (detail?.payments ?? []).length, status: detail?.status, balance: detail?.balanceCents };
});

await step("api:cobranca-duplicada", async () => {
  const idem = key();
  const body = { customerId: ids.customer, amountCents: 7700, dueDate: `${day(15)}T12:00:00.000Z`, notes: "Duplicidade (teste)", idempotencyKey: idem };
  const a = await call(tokenOf("ADMIN"), "POST", "/finance/charges", body, { "Idempotency-Key": idem });
  const b = await call(tokenOf("ADMIN"), "POST", "/finance/charges", body, { "Idempotency-Key": idem });
  const so = await call(tokenOf("ADMIN"), "POST", `/commerce/sales-orders/${ids.orderCharged}/charge`, { entryKey: key(), dueDate: `${day(12)}T12:00:00.000Z` });
  return { first: a.status, second: b.status, firstId: a.body?.id ?? null, sameId: Boolean(a.body?.id) && a.body?.id === b.body?.id, secondIdempotent: b.body?.idempotent ?? null, secondChargeOnOrder: so.status };
});

// 3. Isolamento: a empresa B não vê nem paga cobranças da empresa A.
await step("api:isolamento", async () => {
  const list = await call(ADMIN_B, "GET", "/finance/charges?page=1&limit=50");
  const items = list.body?.items ?? list.body?.data ?? list.body ?? [];
  const read = await call(ADMIN_B, "GET", `/finance/charges/${ids.overdue}`);
  const payForeign = await call(ADMIN_B, "POST", `/finance/charges/${ids.overdue}/pay`, { method: "PIX", amountCents: 100, idempotencyKey: key() });
  const orders = await call(ADMIN_B, "GET", "/commerce/sales-orders?page=1");
  return { listStatus: list.status, foreignItems: Array.isArray(items) ? items.length : "?", readForeign: read.status, payForeign: payForeign.status, ordersForeign: orders.body?.items?.length ?? "?" };
});

// 4. Telas do Financeiro.
await capture("l7-1440-financeiro", { width: 1440, height: 900, route: "/finances" });
await capture("l7-1440-financeiro-inteiro", { width: 1440, height: 900, route: "/finances" }, null, true);
await capture("l7-390-financeiro", { width: 390, height: 844, route: "/finances" });
await capture("l7-390-financeiro-inteiro", { width: 390, height: 844, route: "/finances" }, null, true);
await capture("l7-claro-1440-financeiro", { width: 1440, height: 900, theme: "light", route: "/finances" });
await capture("l7-768-financeiro", { width: 768, height: 1024, route: "/finances" });
await capture("l7-1440-pedidos", { width: 1440, height: 900, route: "/sales-orders" });

// 5. Baixa pela tela: registrar o restante da cobrança parcial.
await step("ui:baixa-restante", async () => {
  const s = await open({ width: 1440, height: 900, route: `/finances?chargeId=${ids.partial}` });
  await shot(s.page, "l7-1440-cobranca-parcial");
  const before = (await s.page.locator("main").innerText()).match(/Saldo[\s\S]{0,40}/)?.[0]?.replace(/\s+/g, " ") ?? null;
  const pay = s.page.getByRole("button", { name: /Registrar pagamento|Baixar|Receber/ }).first();
  if (!(await pay.count())) { await s.ctx.close(); return { available: false, before }; }
  await pay.click(); await s.page.waitForTimeout(1200);
  const dialog = s.page.getByRole("dialog").last();
  await shot(s.page, "l7-1440-baixa-form");
  const confirm = dialog.getByRole("button", { name: /Confirmar|Registrar/ }).last();
  await confirm.click(); await s.page.waitForTimeout(2500);
  await shot(s.page, "l7-1440-baixa-feita");
  const detail = await api("GET", `/finance/charges/${ids.partial}`);
  await s.ctx.close();
  return { available: true, before, after: { status: detail?.status, paid: detail?.paidAmountCents, balance: detail?.balanceCents, payments: (detail?.payments ?? []).length } };
});

// 6. Perfis e empresa B na tela.
await capture("l7-manager-1440-financeiro", { width: 1440, height: 900, role: "MANAGER", route: "/finances" });
await capture("l7-staff-1440-financeiro", { width: 1440, height: 900, role: "STAFF", route: "/finances" });
await capture("l7-viewer-1440-financeiro", { width: 1440, height: 900, role: "VIEWER", route: "/finances" });
await capture("l7-empresa-b-1440-financeiro", { width: 1440, height: 900, token: ADMIN_B, route: "/finances" });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
