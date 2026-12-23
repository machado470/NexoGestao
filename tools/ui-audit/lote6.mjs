// F2 · Lote 6 — Operação comercial integrada: pedidos → separação → envio, reposição → compra → recebimento → estoque,
// cabeçalho do Estoque no celular e Finalizar do PDV em 1024 px. Dados sintéticos criados pela API da pilha descartável.
// Uso: BASE=… API=… TOKENS=… OUT=… node lote6.mjs
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3010";
const API = process.env.API ?? "http://127.0.0.1:3000/v1";
const OUT = process.env.OUT ?? "out";
mkdirSync(OUT, { recursive: true });
const raw = JSON.parse(readFileSync(process.env.TOKENS, "utf8"));
const tokens = Array.isArray(raw) ? raw : [...(raw.luma ?? []), ...(raw.probe ?? [])];
const tokenOf = (role) => tokens.find((t) => t.role === role)?.token;
const log = [];
const note = (entry) => { log.push(entry); console.log(JSON.stringify(entry).slice(0, 500)); };
const browser = await chromium.launch();

async function open({ width, height, theme = "dark", role = "ADMIN", route }) {
  const touch = width < 1024;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", hasTouch: touch, isMobile: touch });
  await ctx.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("nexo:privacy-consent:v1", JSON.stringify({ timestamp: new Date().toISOString(), preferences: { marketing: false, analytics: false, cookies: true } }));
  }, theme);
  await ctx.addCookies([{ name: "nexo_token", value: tokenOf(role), url: BASE }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  await page.goto(BASE + route, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(2500);
  return { ctx, page, errors };
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 60 }).catch(() => {});
const measure = (page) => page.evaluate(() => {
  const vis = (el) => { if (!el) return false; const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 && b.height > 0; };
  const inView = (el) => { if (!vis(el)) return false; const b = el.getBoundingClientRect(); return b.top < innerHeight && b.bottom > 0; };
  const finish = [...document.querySelectorAll("button")].find((b) => /Finalizar venda/.test(b.textContent ?? "") && inView(b));
  return {
    viewport: `${innerWidth}x${innerHeight}`,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    h1: document.querySelector("h1")?.textContent?.trim()?.slice(0, 40) ?? null,
    finishInView: Boolean(finish),
    nextSteps: [...document.querySelectorAll("[data-order-next], [data-next-step]")].filter(vis).map((n) => n.textContent.trim().slice(0, 90)),
    statuses: [...document.querySelectorAll('[role="status"], [role="alert"], [role="note"]')].filter(vis).map((n) => n.textContent.trim().slice(0, 100)).filter(Boolean).slice(0, 8),
  };
});
async function step(label, fn) {
  try { const r = await fn(); note({ step: label, ok: true, ...(r ?? {}) }); } catch (e) { note({ step: label, ok: false, error: String(e).slice(0, 240) }); }
}
async function capture(name, opts, extra) {
  const s = await open(opts);
  if (extra) await extra(s.page).catch((e) => note({ step: `${name}:extra`, ok: false, error: String(e).slice(0, 160) }));
  await shot(s.page, name);
  note({ file: name, role: opts.role ?? "ADMIN", ...(await measure(s.page)), errors: s.errors });
  await s.ctx.close();
}
const api = async (method, path, body) => {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${tokenOf("ADMIN")}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* texto */ }
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 200)}`);
  return json?.data ?? json;
};
const key = () => `l6-${randomUUID()}`;

// 1. Dados sintéticos: produtos com saldo, fornecedores com prazo, pedidos (um com envio parcial, um enviado).
const ids = {};
await step("api:dados", async () => {
  const catalog = [
    ["CABO-USB-C", "Cabo USB-C 1 m", 1290, 2990, 5, 40], ["CARREG-20W", "Carregador rápido 20 W", 3500, 7990, 6, 7],
    ["FONE-BT", "Fone Bluetooth", 6000, 12990, 4, 3], ["PELIC-VIDRO", "Película de vidro", 300, 2500, 10, 60],
    ["CAPA-SILIC", "Capa de silicone", 800, 3490, 8, 0], ["MOUSE-SF", "Mouse sem fio", 2500, 5990, 3, 2],
  ];
  for (const [sku, name, cost, sale, min, qty] of catalog) {
    const p = await api("POST", "/commerce/products", { kind: "SIMPLE", expectedCurrency: "BRL", sku, name, minQuantity: min, costCents: cost, saleCents: sale });
    ids[sku] = p?.id ?? p?.product?.id;
    if (qty > 0) await api("POST", "/commerce/movements", { entryKey: key(), productId: ids[sku], direction: "IN", quantity: qty, reason: "Saldo inicial (teste sintético)" });
  }
  const alfa = await api("POST", "/commerce/suppliers", { name: "Distribuidora Alfa" });
  const beta = await api("POST", "/commerce/suppliers", { name: "Importadora Beta" });
  for (const sku of ["FONE-BT", "CAPA-SILIC", "MOUSE-SF"]) await api("POST", `/commerce/suppliers/${alfa.id}/products`, { productId: ids[sku], leadTimeDays: 5 });
  await api("POST", `/commerce/suppliers/${beta.id}/products`, { productId: ids["CARREG-20W"], leadTimeDays: 10 });
  let customerId;
  try { const c = await api("GET", "/customers?page=1&limit=5"); customerId = (c?.items ?? c?.data ?? c)?.[0]?.id; } catch { /* sem cliente */ }
  const order = (lines, withCustomer = true) => api("POST", "/commerce/sales-orders", { entryKey: key(), expectedCurrency: "BRL", ...(withCustomer && customerId ? { customerId } : {}), lines: lines.map(([sku, quantity]) => ({ productId: ids[sku], quantity })) });
  const a = await order([["FONE-BT", 2], ["CABO-USB-C", 3]]);
  const b = await order([["PELIC-VIDRO", 5]], false);
  const c = await order([["CABO-USB-C", 1], ["CARREG-20W", 2]]);
  ids.orderA = a.id; ids.orderB = b.id; ids.orderC = c.id;
  // A: envio parcial (só o cabo). C: enviado por inteiro.
  const lineOf = (o, sku) => o.lines.find((l) => l.sku === sku).id;
  await api("POST", `/commerce/sales-orders/${a.id}/shipments`, { entryKey: key(), lines: [{ orderLineId: lineOf(a, "CABO-USB-C"), quantity: 3 }] });
  await api("POST", `/commerce/sales-orders/${c.id}/shipments`, { entryKey: key(), lines: c.lines.map((l) => ({ orderLineId: l.id, quantity: l.quantity })) });
  return { products: Object.keys(ids).length - 3, customer: Boolean(customerId) };
});

// 2. Pedidos de venda: próxima ação na lista e no detalhe.
await capture("l6-1440-pedidos", { width: 1440, height: 900, route: "/sales-orders" });
await capture("l6-390-pedidos", { width: 390, height: 844, route: "/sales-orders" }, async (p) => { await p.evaluate(() => window.scrollTo(0, 520)); await p.waitForTimeout(400); });
await capture("l6-claro-1440-pedidos", { width: 1440, height: 900, theme: "light", route: "/sales-orders" });
await capture("l6-1440-pedido-parcial", { width: 1440, height: 900, route: "/sales-orders" }, async (p) => {
  await p.locator("li").filter({ hasText: "Aberto" }).filter({ hasText: "2 itens" }).getByRole("button", { name: "Ver detalhes" }).first().click(); await p.waitForTimeout(1800);
});
await capture("l6-1440-pedido-enviado", { width: 1440, height: 900, route: "/sales-orders" }, async (p) => {
  await p.locator("li").filter({ hasText: "Expedido" }).getByRole("button", { name: "Ver detalhes" }).first().click(); await p.waitForTimeout(1800);
});
await step("pedidos:separar-pela-lista", async () => {
  const s = await open({ width: 1440, height: 900, route: "/sales-orders" });
  let clicks = 0;
  const direct = s.page.locator(`[data-order-next] a`).first();
  if (await direct.count()) { await direct.click(); clicks += 1; }
  else {
    await s.page.locator("li").filter({ hasText: "Aberto" }).filter({ hasText: "2 itens" }).getByRole("button", { name: "Ver detalhes" }).first().click(); clicks += 1; await s.page.waitForTimeout(1500);
    await s.page.getByRole("link", { name: "Separar parcialmente" }).click(); clicks += 1;
    await s.page.waitForTimeout(1500);
    const sep = s.page.getByRole("button", { name: /^Separar$|Continuar separação/ }).first();
    if (await sep.count()) { await sep.click(); clicks += 1; }
  }
  await s.page.waitForTimeout(2000);
  const url = s.page.url().replace(BASE, "");
  const openPick = await s.page.locator('[aria-expanded="true"]').filter({ hasText: /Fechar separação/ }).count();
  await shot(s.page, "l6-1440-separacao-aberta");
  await s.ctx.close();
  return { clicksToOpenPicking: clicks, url, pickingOpen: openPick > 0 };
});

// 3. Estoque: reservas e pedidos a enviar; reposição → compra.
await capture("l6-1440-estoque-reserva", { width: 1440, height: 900, route: "/inventory" }, async (p) => { await p.getByRole("button", { name: /Fone Bluetooth/ }).first().click(); await p.waitForTimeout(1000); });
await step("estoque:reserva-para-separacao", async () => {
  const s = await open({ width: 1440, height: 900, route: "/inventory" });
  await s.page.getByRole("button", { name: /Fone Bluetooth/ }).first().click(); await s.page.waitForTimeout(1000);
  const link = s.page.getByRole("link", { name: "Ver pedidos a enviar" });
  if (!(await link.count())) { await s.ctx.close(); return { available: false }; }
  await link.click(); await s.page.waitForTimeout(2000);
  const r = { available: true, url: s.page.url().replace(BASE, ""), orders: await s.page.locator('[id^="picking-order-"]').count() };
  await shot(s.page, "l6-1440-separacao-filtrada");
  await s.ctx.close();
  return r;
});
await step("estoque:reposicao-para-compra", async () => {
  const s = await open({ width: 1440, height: 900, route: "/inventory" });
  await s.page.getByRole("button", { name: "Reposição", exact: true }).click(); await s.page.waitForTimeout(1000);
  const btn = s.page.locator('[aria-label^="Montar compra de"]').first();
  let r = { available: false };
  if (await btn.count()) {
    await btn.click(); await s.page.waitForTimeout(3500);
    const dialog = s.page.getByRole("dialog").last();
    r = { available: true, url: s.page.url().replace(BASE, ""), formOpen: (await dialog.count()) > 0, form: (await dialog.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 220) };
  } else {
    // Antes: só "Abrir Compras" e depois "Montar compra" na aba de reposição.
    await s.page.getByRole("button", { name: "Abrir Compras" }).click(); await s.page.waitForTimeout(2000);
    r.fallback = s.page.url().replace(BASE, "");
  }
  await shot(s.page, "l6-1440-reposicao-compra");
  await s.ctx.close();
  return r;
});
await step("compras:sugestoes-por-fornecedor", async () => {
  const s = await open({ width: 1440, height: 900, route: "/purchases" });
  await s.page.getByRole("tab", { name: /Reposição|Sugest/ }).first().click().catch(() => {});
  await s.page.waitForTimeout(1500);
  await shot(s.page, "l6-1440-compras-reposicao");
  const group = s.page.getByRole("button", { name: /^Comprar \d+ itens de / }).first();
  if (!(await group.count())) {
    const single = await s.page.getByRole("button", { name: "Montar compra" }).count();
    await s.ctx.close(); return { grouped: false, singleButtons: single };
  }
  const label = await group.textContent();
  await group.click(); await s.page.waitForTimeout(1500);
  const dialog = s.page.getByRole("dialog").last();
  const text = (await dialog.innerText()).replace(/\s+/g, " ");
  await shot(s.page, "l6-1440-compra-montada");
  // Registra a compra e o recebimento pela tela (fluxo completo).
  let registered = false, received = false;
  try {
    await dialog.getByRole("button", { name: "Registrar compra" }).click(); await s.page.waitForTimeout(2500);
    registered = await s.page.getByText(/Compra registrada/).count() > 0;
    await s.page.getByRole("tab", { name: /Pedidos|Compras/ }).first().click().catch(() => {});
    await s.page.waitForTimeout(1200);
    await s.page.getByRole("button", { name: /Abrir compra|Ver detalhes/ }).first().click(); await s.page.waitForTimeout(1500);
    await s.page.getByRole("button", { name: /Registrar recebimento/ }).first().click(); await s.page.waitForTimeout(1200);
    const rd = s.page.getByRole("dialog").last();
    await rd.getByRole("button", { name: "Chegou tudo" }).click();
    await rd.getByRole("button", { name: "Confirmar entrada no estoque" }).click(); await s.page.waitForTimeout(2500);
    received = true;
    await shot(s.page, "l6-1440-compra-recebida");
  } catch (e) { note({ step: "compras:registro-recebimento", ok: false, error: String(e).slice(0, 200) }); }
  await s.ctx.close();
  return { grouped: true, label, lines: (text.match(/Item \d+|Produto \d+/g) ?? []).length, supplierPrefilled: /Distribuidora Alfa/.test(text), registered, received };
});
await step("estoque:saldo-apos-recebimento", async () => {
  const p = await api("GET", "/commerce/products?page=1&q=CAPA-SILIC");
  const item = (p?.items ?? [])[0];
  return { capaOnHand: item?.onHand ?? null };
});

// 4. Estoque no celular: altura do cabeçalho e do primeiro produto.
await step("estoque:cabecalho-celular", async () => {
  const out = {};
  for (const [w, h] of [[390, 844], [768, 1024]]) {
    const s = await open({ width: w, height: h, route: "/inventory" });
    out[w] = await s.page.evaluate(() => ({
      hero: Math.round(document.querySelector(".nexo-dash-hero")?.getBoundingClientRect().height ?? -1),
      navRows: (() => { const nav = document.querySelector('nav[aria-label^="Estoque, pedidos"]'); if (!nav) return -1; return new Set([...nav.children].map((c) => Math.round(c.getBoundingClientRect().top))).size; })(),
      firstProduct: Math.round((document.querySelector('[aria-label="Produtos em estoque"] button, [aria-label="Produtos em estoque"] article')?.getBoundingClientRect().top ?? -1) + scrollY),
    }));
    if (w === 390) await shot(s.page, "l6-390-estoque-topo");
    await s.ctx.close();
  }
  return out;
});
await capture("l6-390-separacao", { width: 390, height: 844, route: "/picking" });
await capture("l6-390-compras", { width: 390, height: 844, route: "/purchases" });

// 5. PDV em 1024 px: venda até o fim sem procurar o botão.
await step("pdv:1024-finalizar", async () => {
  const s = await open({ width: 1024, height: 768, route: "/pos" });
  const openBtn = s.page.getByRole("button", { name: /Abrir caixa com/ });
  if (await openBtn.count()) { await s.page.getByLabel("Fundo de troco").fill("100,00"); await openBtn.click(); await s.page.waitForTimeout(2000); }
  const search = s.page.locator('form[role="search"] input').first();
  for (const term of ["7890", "pel"]) { await search.fill(term === "7890" ? "cab" : term); await s.page.waitForTimeout(1200); const b = s.page.locator('[aria-label^="Adicionar "]').first(); if (await b.count()) await b.click(); else await search.press("Enter"); await s.page.waitForTimeout(600); }
  await s.page.getByRole("group", { name: "Receber o total em" }).getByRole("button", { name: "Pix" }).click();
  await s.page.evaluate(() => window.scrollTo(0, 0)); await s.page.waitForTimeout(800);
  const before = await measure(s.page);
  await shot(s.page, "l6-1024-pdv-pronto");
  const quick = s.page.locator("[data-pos-summary] button").first();
  let viaSummary = false;
  if ((await quick.count()) && /Finalizar/.test(await quick.textContent())) { await quick.click(); viaSummary = true; }
  else { await s.page.getByRole("button", { name: /Finalizar venda/ }).first().click(); }
  await s.page.waitForTimeout(2500);
  const done = await s.page.getByText(/Venda concluída/).first().textContent().catch(() => null);
  await shot(s.page, "l6-1024-pdv-concluida");
  await s.ctx.close();
  return { finishVisibleWithoutScroll: before.finishInView, viaSummary, done: done?.trim().slice(0, 80) ?? null };
});

// 6. Perfis.
for (const [role, route] of [["STAFF", "/sales-orders"], ["MANAGER", "/purchases"], ["VIEWER", "/picking"]]) await capture(`l6-${role.toLowerCase()}-${route.slice(1)}`, { width: 1440, height: 900, role, route });
await capture("l6-claro-390-estoque", { width: 390, height: 844, theme: "light", route: "/inventory" });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
