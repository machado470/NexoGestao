// F2 · Lote 5 — Comercial (PDV, Estoque, Catálogo): estado vazio, dados sintéticos criados pela API da pilha
// descartável, venda real no PDV, entrada de estoque real e perfis. Uso: BASE=… API=… TOKENS=… OUT=… node lote5.mjs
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
const note = (entry) => { log.push(entry); console.log(JSON.stringify(entry).slice(0, 400)); };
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
const shot = (page, name, full = false) => page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 60, fullPage: full }).catch(() => {});
const measure = (page) => page.evaluate(() => {
  const vis = (el) => { if (!el) return false; const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 && b.height > 0; };
  const inView = (el) => { if (!vis(el)) return false; const b = el.getBoundingClientRect(); return b.top < innerHeight && b.bottom > 0; };
  const finish = [...document.querySelectorAll("button")].find((b) => /Finalizar venda/.test(b.textContent ?? ""));
  return {
    viewport: `${innerWidth}x${innerHeight}`,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    h1: document.querySelector("h1")?.textContent?.trim()?.slice(0, 40) ?? null,
    productButtons: document.querySelectorAll('[aria-label^="Adicionar "]').length,
    cartLines: document.querySelectorAll('[aria-label="Itens da venda"] > li').length,
    totalInView: inView(document.querySelector('[aria-label="Visor do PDV"]')) || inView(document.querySelector("[data-pos-summary]")),
    finishInView: inView(finish) || inView(document.querySelector("[data-pos-summary] button")),
    emptyCtas: [...document.querySelectorAll("[data-empty-cta]")].filter(vis).map((b) => b.getAttribute("data-empty-cta")),
    statuses: [...document.querySelectorAll('[role="status"], [role="alert"]')].filter(vis).map((n) => n.textContent.trim().slice(0, 90)).filter(Boolean).slice(0, 8),
    links: [...document.querySelectorAll("main a, main button")].filter(vis).map((n) => n.textContent.trim()).filter((t) => /PDV|Estoque|entrada|Vender|Cadastrar|Novo produto/i.test(t)).slice(0, 12),
  };
});

async function step(label, fn) {
  try { const r = await fn(); note({ step: label, ok: true, ...(r ?? {}) }); return true; } catch (e) { note({ step: label, ok: false, error: String(e).slice(0, 200) }); return false; }
}
async function capture(name, opts, extra) {
  const s = await open(opts);
  if (extra) await extra(s.page).catch((e) => note({ step: `${name}:extra`, ok: false, error: String(e).slice(0, 160) }));
  await shot(s.page, name);
  note({ file: name, role: opts.role ?? "ADMIN", ...(await measure(s.page)), errors: s.errors });
  await s.ctx.close();
}

// 1. Estado vazio (empresa sem produtos).
await capture("l5-vazio-1440-pdv", { width: 1440, height: 900, route: "/pos" });
await capture("l5-vazio-1440-estoque", { width: 1440, height: 900, route: "/inventory" }, async (p) => { await p.getByRole("button", { name: "Produtos", exact: true }).click().catch(() => {}); await p.waitForTimeout(800); });
await capture("l5-vazio-390-estoque", { width: 390, height: 844, route: "/inventory" });
await capture("l5-vazio-1440-catalogo", { width: 1440, height: 900, route: "/service-catalog" });

// 2. Dados sintéticos pela API (mesmas regras do sistema), só nesta pilha descartável.
const api = async (method, path, body) => {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${tokenOf("ADMIN")}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* texto */ }
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 160)}`);
  return json?.data ?? json;
};
const catalog = [
  ["CABO-USB-C", "Cabo USB-C 1 m", "7890000000011", 1290, 2990, 5, 40],
  ["CARREG-20W", "Carregador rápido 20 W", "7890000000028", 3500, 7990, 3, 12],
  ["FONE-BT", "Fone Bluetooth", "7890000000035", 6000, 12990, 4, 2],
  ["PELIC-VIDRO", "Película de vidro", "7890000000042", 300, 2500, 10, 60],
  ["CAPA-SILIC", "Capa de silicone", "7890000000059", 800, 3490, 8, 0],
  ["SUPORTE-CAR", "Suporte veicular", "7890000000066", 1500, 4590, 2, 7],
  ["PILHA-AA", "Pilha alcalina AA (par)", "7890000000073", 400, 1290, 20, 15],
  ["MOUSE-SF", "Mouse sem fio", "7890000000080", 2500, 5990, 3, 1],
];
let seeded = 0;
await step("api:produtos", async () => {
  for (const [sku, name, barcode, cost, sale, min, qty] of catalog) {
    const p = await api("POST", "/commerce/products", { kind: "SIMPLE", expectedCurrency: "BRL", sku, name, barcode, minQuantity: min, costCents: cost, saleCents: sale });
    const id = p?.id ?? p?.product?.id;
    if (qty > 0 && id) await api("POST", "/commerce/movements", { entryKey: `l5-${randomUUID()}`, productId: id, direction: "IN", quantity: qty, reason: "Saldo inicial (teste sintético)" });
    seeded += 1;
  }
  return { seeded };
});

// 3. Estoque preenchido.
await capture("l5-1440-estoque-galeria", { width: 1440, height: 900, route: "/inventory" });
await capture("l5-1440-estoque-reposicao", { width: 1440, height: 900, route: "/inventory" }, async (p) => { await p.getByRole("button", { name: "Reposição", exact: true }).click(); await p.waitForTimeout(800); });
await capture("l5-1440-estoque-detalhe", { width: 1440, height: 900, route: "/inventory" }, async (p) => { await p.getByRole("button", { name: /Fone Bluetooth/ }).first().click(); await p.waitForTimeout(800); });
await capture("l5-390-estoque", { width: 390, height: 844, route: "/inventory" });
const toCards = async (p) => { await p.locator('[aria-label="Produtos em estoque"]').scrollIntoViewIfNeeded(); await p.evaluate(() => document.querySelector('[aria-label="Produtos em estoque"]')?.scrollIntoView({ block: "start" })); await p.waitForTimeout(600); };
await capture("l5-1440-estoque-cartoes", { width: 1440, height: 900, route: "/inventory" }, toCards);
await capture("l5-390-estoque-cartoes", { width: 390, height: 844, route: "/inventory" }, toCards);
await step("estoque:altura-ate-produtos", async () => {
  const out = {};
  for (const [w, h] of [[390, 844], [768, 1024], [1440, 900]]) {
    const s = await open({ width: w, height: h, route: "/inventory" });
    out[w] = await s.page.evaluate(() => Math.round((document.querySelector('[aria-label="Produtos em estoque"] button, [aria-label="Produtos em estoque"] article')?.getBoundingClientRect().top ?? -1) + scrollY));
    await s.ctx.close();
  }
  return { firstProductTop: out };
});
await capture("l5-768-estoque", { width: 768, height: 1024, route: "/inventory" });
await capture("l5-claro-1440-estoque", { width: 1440, height: 900, theme: "light", route: "/inventory" });
await capture("l5-1440-estoque-filtro-vazio", { width: 1440, height: 900, route: "/inventory" }, async (p) => { await p.getByLabel(/Buscar por nome, SKU/).fill("zzz-sem-resultado"); await p.waitForTimeout(1500); });

// Entrada real pelo estoque: quantos cliques até o formulário e saldo depois.
await step("estoque:entrada-real", async () => {
  const s = await open({ width: 1440, height: 900, route: "/inventory" });
  let clicks = 0;
  const quick = s.page.locator('[data-quick-entry]').first();
  if (await quick.count()) { await quick.click(); clicks += 1; }
  else { await s.page.getByRole("button", { name: /Mouse sem fio/ }).first().click(); clicks += 1; await s.page.waitForTimeout(600); await s.page.getByRole("dialog").getByRole("button", { name: "Entrada" }).click(); clicks += 1; }
  await s.page.waitForTimeout(600);
  const dialog = s.page.getByRole("dialog").last();
  await dialog.getByLabel(/Quantidade/).fill("5");
  await dialog.getByLabel("Motivo").fill("Reposição recebida (teste sintético)");
  await shot(s.page, "l5-1440-estoque-entrada");
  await dialog.getByRole("button", { name: "Confirmar movimentação" }).click(); clicks += 1;
  await s.page.waitForTimeout(1500);
  const r = { clicksToConfirm: clicks, after: (await s.page.locator("main").innerText()).match(/Mouse sem fio[\s\S]{0,120}/)?.[0]?.replace(/\s+/g, " ").slice(0, 120) };
  await s.ctx.close();
  return r;
});

// 4. PDV: abrir caixa e vender de verdade (ADMIN supervisor, com desconto) em 1440.
await step("pdv:venda-1440", async () => {
  const s = await open({ width: 1440, height: 900, route: "/pos" });
  let clicks = 0;
  const openBtn = s.page.getByRole("button", { name: /Abrir caixa com/ });
  if (await openBtn.count()) { await s.page.getByLabel("Fundo de troco").fill("100,00"); await openBtn.click(); await s.page.waitForTimeout(2000); }
  await shot(s.page, "l5-1440-pdv-inicio");
  const m0 = await measure(s.page);
  // Produto 1: pelo código de barras + Enter (leitor).
  const search = s.page.locator('form[role="search"] input').first();
  await search.fill("7890000000011"); await search.press("Enter"); await s.page.waitForTimeout(1200);
  // Produto 2: por nome.
  await search.fill("pel");
  if (!(await s.page.locator('[aria-label^="Adicionar Película"]').count())) { await search.press("Enter"); clicks += 0; }
  await s.page.waitForTimeout(1500);
  await s.page.locator('[aria-label^="Adicionar Película"]').first().click(); clicks += 1;
  await s.page.locator('[aria-label^="Adicionar Película"]').first().click(); clicks += 1;
  await s.page.waitForTimeout(500);
  const pct = s.page.getByRole("button", { name: "10%" });
  if (await pct.count()) { await pct.click(); clicks += 1; } else { await s.page.getByLabel("Desconto da venda").fill("8,00"); clicks += 1; }
  await s.page.getByRole("group", { name: "Receber o total em" }).getByRole("button", { name: "Pix" }).click(); clicks += 1;
  await s.page.waitForTimeout(500);
  await shot(s.page, "l5-1440-pdv-carrinho");
  const m1 = await measure(s.page);
  await s.page.getByRole("button", { name: /Finalizar venda/ }).first().click(); clicks += 1;
  await s.page.waitForTimeout(2500);
  await shot(s.page, "l5-1440-pdv-concluida");
  const done = await s.page.getByText(/Venda concluída/).first().textContent().catch(() => null);
  await s.ctx.close();
  return { clicksAfterTyping: clicks, initial: { productButtons: m0.productButtons }, cart: { lines: m1.cartLines, totalInView: m1.totalInView }, done: done?.trim().slice(0, 100) ?? null };
});

// PDV no celular e no tablet (o caixa do ADMIN já está aberto).
for (const [w, h] of [[390, 844], [768, 1024], [1024, 768]]) {
  await step(`pdv:${w}`, async () => {
    const s = await open({ width: w, height: h, route: "/pos" });
    await shot(s.page, `l5-${w}-pdv-inicio`);
    const m0 = await measure(s.page);
    const search = s.page.locator('form[role="search"] input').first();
    await search.fill("cab");
    if (!(await s.page.locator('[aria-label^="Adicionar Cabo"]').count())) await search.press("Enter");
    await s.page.waitForTimeout(1500);
    const btn = s.page.locator('[aria-label^="Adicionar Cabo"]').first();
    await btn.click(); await s.page.waitForTimeout(600);
    const m1 = await measure(s.page);
    await shot(s.page, `l5-${w}-pdv-item`);
    await s.ctx.close();
    return { productsBeforeTyping: m0.productButtons, overflowX: m1.overflowX, afterAdd: { totalInView: m1.totalInView, finishInView: m1.finishInView, cartLines: m1.cartLines } };
  });
}
await capture("l5-claro-1440-pdv", { width: 1440, height: 900, theme: "light", route: "/pos" });

// Produto sem saldo no PDV: o que o operador pode fazer.
await capture("l5-1440-pdv-sem-saldo", { width: 1440, height: 900, route: "/pos" }, async (p) => { const s = p.locator('form[role="search"] input').first(); await s.fill("capa"); await s.press("Enter"); await p.waitForTimeout(1500); });

// Reposição → entrada direta e cartão → PDV (quando existirem).
await step("estoque:reposicao-entrada", async () => {
  const s = await open({ width: 1440, height: 900, route: "/inventory" });
  await s.page.getByRole("button", { name: "Reposição", exact: true }).click(); await s.page.waitForTimeout(800);
  const btn = s.page.locator('[aria-label^="Registrar entrada de"]').first();
  if (!(await btn.count())) { await s.ctx.close(); return { available: false }; }
  await btn.click(); await s.page.waitForTimeout(2000);
  const dialog = s.page.getByRole("dialog").last();
  const open_ = await dialog.count();
  const product = open_ ? (await dialog.innerText()).match(/[A-Z]{3,}-[A-Z0-9-]+ · [^\n]+/)?.[0] ?? null : null;
  await shot(s.page, "l5-1440-reposicao-entrada");
  await s.ctx.close();
  return { available: true, dialog: Boolean(open_), product };
});
await step("estoque:vender-no-pdv", async () => {
  const s = await open({ width: 1440, height: 900, route: "/inventory" });
  const link = s.page.locator('[aria-label^="Vender "]').first();
  if (!(await link.count())) { await s.ctx.close(); return { available: false }; }
  await link.click(); await s.page.waitForTimeout(2500);
  const url = s.page.url().replace(BASE, "");
  const m = await measure(s.page);
  await shot(s.page, "l5-1440-estoque-para-pdv");
  await s.ctx.close();
  return { available: true, url, productButtons: m.productButtons };
});

// 5. Perfis.
await step("pdv:staff", async () => {
  const s = await open({ width: 1440, height: 900, role: "STAFF", route: "/pos" });
  const openBtn = s.page.getByRole("button", { name: /Abrir caixa com/ });
  if (await openBtn.count()) { await s.page.getByLabel("Fundo de troco").fill("50,00"); await openBtn.click(); await s.page.waitForTimeout(2000); }
  const search = s.page.locator('form[role="search"] input').first();
  await search.fill("pilha"); if (!(await s.page.locator('[aria-label^="Adicionar Pilha"]').count())) await search.press("Enter");
  await s.page.waitForTimeout(1500);
  await s.page.locator('[aria-label^="Adicionar Pilha"]').first().click(); await s.page.waitForTimeout(500);
  await shot(s.page, "l5-staff-1440-pdv");
  const r = { discountVisible: await s.page.getByLabel("Desconto da venda").count(), ...(await measure(s.page)) };
  await s.ctx.close();
  return r;
});
await capture("l5-staff-1440-estoque", { width: 1440, height: 900, role: "STAFF", route: "/inventory" });
await capture("l5-viewer-1440-pdv", { width: 1440, height: 900, role: "VIEWER", route: "/pos" });
await capture("l5-manager-1440-estoque", { width: 1440, height: 900, role: "MANAGER", route: "/inventory" });
await capture("l5-1440-movimentos", { width: 1440, height: 900, route: "/inventory" }, async (p) => { await p.getByRole("button", { name: "Movimentos", exact: true }).click(); await p.waitForTimeout(800); });

await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`registros: ${log.length}`);
