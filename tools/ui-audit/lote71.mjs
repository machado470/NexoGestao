// F2 · Lote 7.1 — Integridade financeira: pagamentos parciais, compras → contas a pagar, tesouraria e O.S.
// Fluxos completos pela API e pela interface, com perfis e duas empresas.
// Dados sintéticos criados pela API da pilha descartável. Uso: BASE=… API=… TOKENS=… OUT=… node lote71.mjs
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
const key = () => `l71-${randomUUID()}`;
const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return d.toISOString().slice(0, 10); };
const ids = {};
const pick = (r) => r?.id ?? r?.charge?.id ?? r?.serviceOrder?.id ?? null;

// 1. Dados: clientes, produto, fornecedor e criação de O.S. pela API (antes recusada com 503 após gravar).
await step("api:os-criacao", async () => {
  const c = await api("GET", "/customers?page=1&limit=5");
  const customers = (c?.items ?? c?.data ?? c ?? []).map((x) => x.id);
  ids.customer = customers[0]; ids.customer2 = customers[1] ?? customers[0];
  const before = await call(tokenOf("ADMIN"), "GET", "/service-orders?page=1&limit=100");
  const r = await call(tokenOf("ADMIN"), "POST", "/service-orders", { customerId: ids.customer2, title: "Manutenção preventiva (teste sintético)" });
  ids.os = pick(r.body);
  const after = await call(tokenOf("ADMIN"), "GET", "/service-orders?page=1&limit=100");
  const count = (x) => (x.body?.items ?? x.body?.data ?? x.body ?? []).length;
  const staff = await call(tokenOf("STAFF"), "POST", "/service-orders", { customerId: ids.customer2, title: "Tentativa de STAFF (teste)" });
  return { status: r.status, created: Boolean(ids.os), listedBefore: count(before), listedAfter: count(after), staffStatus: staff.status };
});

// 2. Pagamentos parciais: 400 + 350 + 250 numa cobrança de 1.000, teto no saldo, idempotência, cancelamento e estorno.
await step("api:pagamentos-parciais", async () => {
  const idemC = key();
  const ch = await api("POST", "/finance/charges", { customerId: ids.customer, amountCents: 100000, dueDate: `${day(7)}T12:00:00.000Z`, notes: "Projeto em três pagamentos (teste)", idempotencyKey: idemC }, { "Idempotency-Key": idemC });
  ids.partial = pick(ch);
  const pay = (amountCents, k = key()) => call(tokenOf("ADMIN"), "POST", `/finance/charges/${ids.partial}/pay`, { method: "PIX", amountCents, idempotencyKey: k }, { "Idempotency-Key": k });
  const state = async () => { const d = await api("GET", `/finance/charges/${ids.partial}`); return { status: d?.status, paid: d?.paidAmountCents, balance: d?.balanceCents, payments: (d?.payments ?? []).length }; };
  const first = await pay(40000); const s1 = await state();
  const sameKey = key(); const second = await pay(35000, sameKey); const replay = await pay(35000, sameKey); const s2 = await state();
  const above = await pay(25001);
  const cancel = await call(tokenOf("ADMIN"), "POST", `/finance/charges/${ids.partial}/cancel`, { cancellationReason: "Teste de trava com pagamento" });
  const third = await pay(25000); const s3 = await state();
  const afterPaid = await pay(100);
  // Concorrência: duas baixas de 600 numa cobrança de 1.000 — só uma entra.
  const idemD = key();
  const race = pick(await api("POST", "/finance/charges", { customerId: ids.customer, amountCents: 100000, dueDate: `${day(9)}T12:00:00.000Z`, notes: "Concorrência (teste)", idempotencyKey: idemD }, { "Idempotency-Key": idemD }));
  const racers = await Promise.all([0, 1].map(() => { const k = key(); return call(tokenOf("ADMIN"), "POST", `/finance/charges/${race}/pay`, { method: "PIX", amountCents: 60000, idempotencyKey: k }, { "Idempotency-Key": k }); }));
  const raced = await api("GET", `/finance/charges/${race}`);
  // Uma cobrança fica paga em parte para a tela.
  const idemE = key();
  ids.screen = pick(await api("POST", "/finance/charges", { customerId: ids.customer2, amountCents: 30000, dueDate: `${day(4)}T12:00:00.000Z`, notes: "Instalação em duas parcelas (teste)", idempotencyKey: idemE }, { "Idempotency-Key": idemE }));
  await call(tokenOf("ADMIN"), "POST", `/finance/charges/${ids.screen}/pay`, { method: "PIX", amountCents: 12000, idempotencyKey: key() });
  const foreign = await call(ADMIN_B, "POST", `/finance/charges/${ids.partial}/pay`, { method: "PIX", amountCents: 100, idempotencyKey: key() });
  const viewer = await call(tokenOf("VIEWER"), "POST", `/finance/charges/${ids.screen}/pay`, { method: "PIX", amountCents: 100, idempotencyKey: key() });
  const code = (r) => (r.text.match(/[A-Z_]{8,}/) ?? [null])[0];
  return {
    pays: [first.status, second.status, third.status], afterFirst: s1, afterSecond: s2, replay: replay.status, afterThird: s3,
    above: [above.status, code(above)], cancelWithPayment: [cancel.status, code(cancel)], afterPaid: [afterPaid.status, code(afterPaid)],
    race: { statuses: racers.map((r) => r.status), paid: raced?.paidAmountCents, status: raced?.status }, foreign: foreign.status, viewer: viewer.status,
  };
});

// 3. Compras → contas a pagar: condição na compra, recebimentos parciais, repetição e portão da tesouraria.
await step("api:compras-contas-a-pagar", async () => {
  const p = await api("POST", "/commerce/products", { kind: "SIMPLE", expectedCurrency: "BRL", sku: "PARAF-M6", name: "Parafuso M6 (cento)", minQuantity: 5, costCents: 1500, saleCents: 3200 });
  ids.product = p.id;
  ids.supplier = (await api("POST", "/commerce/suppliers", { name: "Distribuidora Teste" })).id;
  const order = (paymentTerms) => api("POST", "/commerce/purchase-orders", { entryKey: key(), expectedCurrency: "BRL", supplierId: ids.supplier, lines: [{ productId: ids.product, quantity: 10, unitCostCents: 1500 }], ...(paymentTerms ? { paymentTerms } : {}) });
  const terms = await order({ condition: "ON_RECEIPT", installmentCount: 3, firstDueDays: 30, intervalDays: 30 });
  ids.purchase = terms.id;
  const prepaid = await order({ condition: "PREPAID" });
  const rk = key();
  const receive = (o, q, k = key()) => call(tokenOf("ADMIN"), "POST", `/commerce/purchase-orders/${o.id}/receipts`, { entryKey: k, lines: [{ lineId: o.lines[0].id, quantity: q }] });
  const r1 = await receive(terms, 4, rk); const r1b = await receive(terms, 4, rk);
  const r2 = await receive(terms, 6); const over = await receive(terms, 1);
  await receive(prepaid, 10);
  const detail = await api("GET", `/commerce/purchase-orders/${terms.id}`);
  const treasury = await call(tokenOf("ADMIN"), "GET", "/finance/treasury/overview?accountPage=1&payablePage=1&movementPage=1");
  const write = await call(tokenOf("ADMIN"), "POST", "/finance/treasury/accounts", { entryKey: key(), name: "Caixa (teste)", currency: "BRL", openingBalanceCents: 1000 });
  return {
    condition: [terms.paymentCondition, terms.installmentCount, terms.firstDueDays, terms.intervalDays], prepaid: prepaid.paymentCondition,
    receipts: [r1.status, r1b.status, r2.status, over.status], status: detail.status, receiptsCount: detail.receipts?.length,
    payablesOnReceipts: (detail.receipts ?? []).map((r) => (r.payables ?? []).length), treasuryRead: treasury.status,
    treasuryPayables: treasury.body?.payables?.total ?? null, writesEnabled: treasury.body?.writesEnabled ?? null, treasuryWrite: [write.status, write.text.slice(0, 90)],
  };
});

// 4. Telas: pagamento parcial digitado no diálogo, compra com condição, detalhe da compra e O.S.
await step("ui:pagamento-parcial", async () => {
  const s = await open({ width: 1440, height: 900, route: `/finances?chargeId=${ids.screen}` });
  await shot(s.page, "l71-1440-cobranca-parcial");
  const pay = s.page.getByRole("button", { name: /Registrar pagamento|Baixar|Receber/ }).first();
  if (!(await pay.count())) { await s.ctx.close(); return { available: false }; }
  await pay.click(); await s.page.waitForTimeout(1200);
  const dialog = s.page.getByRole("dialog").last();
  const field = dialog.getByLabel(/Valor pago/).first();
  await field.fill("200,00"); await s.page.waitForTimeout(400);
  await dialog.getByRole("button", { name: /Confirmar|Registrar/ }).last().click(); await s.page.waitForTimeout(1200);
  await shot(s.page, "l71-1440-acima-do-saldo");
  const blocked = (await dialog.innerText().catch(() => "")).match(/maior que o saldo[^\n]*/)?.[0] ?? null;
  await field.fill("100,00"); await s.page.waitForTimeout(300);
  await shot(s.page, "l71-1440-parcial-form");
  await dialog.getByRole("button", { name: /Confirmar|Registrar/ }).last().click(); await s.page.waitForTimeout(2500);
  await shot(s.page, "l71-1440-parcial-feita");
  const d = await api("GET", `/finance/charges/${ids.screen}`);
  await s.ctx.close();
  return { available: true, blocked, after: { status: d?.status, paid: d?.paidAmountCents, balance: d?.balanceCents, payments: (d?.payments ?? []).length } };
});
await step("ui:compra-condicao", async () => {
  const s = await open({ width: 1440, height: 900, route: "/purchases?action=create" });
  await s.page.waitForTimeout(1500);
  const terms = s.page.locator("[data-purchase-payment-terms]");
  if (await terms.count()) {
    await terms.getByLabel("Condição de pagamento").click().catch(() => {});
    await s.page.getByRole("option", { name: /A pagar/ }).click().catch(() => {});
    await s.page.waitForTimeout(400);
    await s.page.getByLabel("Parcelas").fill("3").catch(() => {});
    await terms.scrollIntoViewIfNeeded().catch(() => {});
  }
  await shot(s.page, "l71-1440-compra-condicao");
  const shown = await terms.innerText().catch(() => null);
  await s.ctx.close();
  return { fields: Boolean(shown), text: shown?.replace(/\s+/g, " ").slice(0, 200) ?? null };
});
await capture("l71-390-compra-condicao", { width: 390, height: 844, route: "/purchases?action=create" }, async (page) => {
  await page.locator("[data-purchase-payment-terms]").scrollIntoViewIfNeeded().catch(() => {});
});
await capture("l71-1440-compra-detalhe", { width: 1440, height: 900, route: "/purchases" }, async (page) => {
  await page.getByText("Distribuidora Teste").first().click().catch(() => {});
  await page.waitForTimeout(1500);
  await page.getByText(/Recebimentos \(/).first().click().catch(() => {});
  await page.waitForTimeout(600);
});
await capture("l71-1440-financeiro", { width: 1440, height: 900, route: "/finances" });
await capture("l71-390-financeiro", { width: 390, height: 844, route: "/finances" });
await capture("l71-claro-1440-financeiro", { width: 1440, height: 900, theme: "light", route: "/finances" });
await capture("l71-1440-os", { width: 1440, height: 900, route: "/service-orders" });
await capture("l71-manager-1440-financeiro", { width: 1440, height: 900, role: "MANAGER", route: "/finances" });
await capture("l71-viewer-1440-financeiro", { width: 1440, height: 900, role: "VIEWER", route: "/finances" });
await capture("l71-empresa-b-1440-financeiro", { width: 1440, height: 900, token: ADMIN_B, route: "/finances" });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
