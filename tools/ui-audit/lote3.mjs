// F2 · Lote 3 — primeira utilização e ajustes responsivos: capturas, medidas e ações reais
// com dados sintéticos da pilha descartável. Uso: BASE=… TOKENS=… OUT=… [ENGINE=webkit] node lote3.mjs
import { chromium, webkit } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3010";
const OUT = process.env.OUT ?? "out";
mkdirSync(OUT, { recursive: true });
const raw = JSON.parse(readFileSync(process.env.TOKENS, "utf8"));
const tokens = Array.isArray(raw) ? raw : [...(raw.luma ?? []), ...(raw.probe ?? [])];
const tokenOf = (role) => tokens.find((t) => t.role === role)?.token;
const log = [];

async function open(browser, { width, height, theme = "dark", role = "ADMIN", route = "/executive-dashboard", touch }) {
  const coarse = touch ?? width < 1024;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", hasTouch: coarse, isMobile: coarse && browser.browserType().name() === "chromium" });
  await ctx.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("nexo:privacy-consent:v1", JSON.stringify({ timestamp: new Date().toISOString(), preferences: { marketing: false, analytics: false, cookies: true } }));
  }, theme);
  const token = tokenOf(role);
  if (!token) return null;
  await ctx.addCookies([{ name: "nexo_token", value: token, url: BASE }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  await page.goto(BASE + route, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(2500);
  return { ctx, page, errors };
}

// Palavras partidas: texto curto cuja palavra ocupa mais de uma linha.
const measure = (page) => page.evaluate(() => {
  const vis = (el) => { if (!el) return false; const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 && b.height > 0; };
  const broken = [];
  const walker = document.createTreeWalker(document.querySelector("main") ?? document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode; const text = node.textContent ?? "";
    if (!text.trim() || text.length > 200 || !vis(node.parentElement)) continue;
    const re = /[\p{L}\p{N}]{4,}/gu; let m;
    while ((m = re.exec(text))) {
      const r = document.createRange(); r.setStart(node, m.index); r.setEnd(node, m.index + m[0].length);
      const rects = [...r.getClientRects()].filter((x) => x.width > 0);
      const lines = new Set(rects.map((x) => Math.round(x.top)));
      if (lines.size > 1) broken.push(m[0]);
    }
  }
  const header = document.querySelector("header.nexo-topbar");
  return {
    viewport: `${innerWidth}x${innerHeight}`,
    shell: { bottomNav: !!document.querySelector(".mobile-app-nav"), sidebar: vis(document.querySelector("aside.nexo-sidebar")), unifiedHeader: header?.hasAttribute("data-mobile-unified") ?? false },
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    brokenWords: [...new Set(broken)].slice(0, 8),
    today: [...document.querySelectorAll("[data-today]")].map((b) => ({ key: b.getAttribute("data-today"), value: b.querySelector("strong")?.textContent?.trim() })),
    banner: !!document.querySelector(".nexo-dash-hero h2"),
    performanceEmpty: !!document.querySelector('[data-performance="empty"]'),
    emptyCtas: [...document.querySelectorAll("[data-empty-cta]")].filter(vis).map((b) => b.getAttribute("data-empty-cta")),
    states: [...document.querySelectorAll('[role="status"] p.font-semibold, [role="status"] p.font-medium')].filter(vis).map((p) => p.textContent.trim()).slice(0, 6),
    activityEmpty: !!document.querySelector('[data-activity-empty="all"]'),
    h1: document.querySelector("h1")?.textContent?.trim()?.slice(0, 40) ?? null,
  };
});
const shot = async (page, name, extra = {}) => {
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 72 });
  log.push({ file: name, ...(await measure(page)), ...extra });
};

const engines = process.env.ENGINE === "webkit" ? [["webkit", webkit]] : [["chromium", chromium]];
for (const [engineName, engine] of engines) {
  const browser = await engine.launch();
  const tag = engineName === "webkit" ? "wk-" : "";
  // 1) Dashboard e Atividade nas faixas pedidas, incluindo telefone deitado e janela baixa de desktop.
  const SIZES = [[320, 640], [390, 844], [768, 1024], [844, 390, true], [932, 430, true], [1024, 768], [1024, 500, false], [1280, 800], [1440, 900], [1920, 1080]];
  const sizes = engineName === "webkit" ? SIZES.filter(([w]) => [390, 844, 1440].includes(w)) : SIZES;
  for (const [w, h, touch] of sizes) {
    for (const [name, route] of [["dashboard", "/executive-dashboard"], ["atividade", "/activity"]]) {
      const s = await open(browser, { width: w, height: h, route, touch });
      if (!s) continue;
      await shot(s.page, `${tag}l3-${w}x${h}${touch === false ? "-mouse" : ""}-${name}`, { errors: s.errors.slice(0, 3) });
      await s.ctx.close();
    }
  }
  if (engineName === "webkit") { await browser.close(); continue; }
  // 2) Listas vazias (primeira utilização) em 1440 e 390, por perfil.
  const LISTS = [["os", "/service-orders"], ["catalogo", "/service-catalog"], ["financeiro", "/finances"], ["vendas", "/sales-orders"]];
  for (const role of ["ADMIN", "STAFF", "VIEWER"]) {
    for (const [w, h] of role === "ADMIN" ? [[1440, 900], [390, 844]] : [[1440, 900]]) {
      for (const [name, route] of LISTS) {
        const s = await open(browser, { width: w, height: h, route, role });
        if (!s) { log.push({ file: `l3-${role}-${name}`, skipped: "sem token" }); continue; }
        await shot(s.page, `l3-${role.toLowerCase()}-${w}-${name}`);
        await s.ctx.close();
      }
    }
  }
  // 3) CTAs reais (ADMIN, 1440): cada botão abre o fluxo certo; no catálogo, cadastro completo.
  const ctaChecks = [["os", "/service-orders", "order"], ["financeiro", "/finances", null], ["vendas", "/sales-orders", "sales-order"], ["catalogo", "/service-catalog", "service"]];
  for (const [name, route, key] of ctaChecks) {
    const s = await open(browser, { width: 1440, height: 900, route });
    if (!s) continue;
    const btn = key ? s.page.locator(`[data-empty-cta="${key}"]`).first() : s.page.locator('section:has-text("Nenhuma cobrança ainda")').getByRole("button", { name: "Nova cobrança" }).first();
    await btn.scrollIntoViewIfNeeded().catch(() => {});
    if (!key) await s.page.screenshot({ path: `${OUT}/l3-financeiro-carteira-vazia.jpg`, type: "jpeg", quality: 72 });
    const present = await btn.isVisible().catch(() => false);
    let dialog = null;
    if (present) {
      await btn.click(); await s.page.waitForTimeout(800);
      dialog = await s.page.locator('[role="dialog"]').first().evaluate((d) => d.querySelector("h2, [data-slot='dialog-title']")?.textContent?.trim() ?? d.getAttribute("aria-label")).catch(() => null);
      await s.page.screenshot({ path: `${OUT}/l3-cta-${name}.jpg`, type: "jpeg", quality: 72 });
      if (name === "catalogo" && dialog) {
        await s.page.fill("#catalog-code", "F2-L3-001").catch(() => {});
        await s.page.fill("#catalog-name", "Visita técnica (teste sintético)").catch(() => {});
        await s.page.fill("#catalog-price", "150").catch(() => {});
        await s.page.getByRole("button", { name: "Salvar serviço" }).click().catch(() => {});
        await s.page.waitForTimeout(2000);
        await s.page.keyboard.press("Escape").catch(() => {});
        await s.page.waitForTimeout(500);
        await shot(s.page, "l3-catalogo-preenchido", { created: await s.page.getByText("Visita técnica (teste sintético)").first().isVisible().catch(() => false) });
        // filtro sem resultado
        await s.page.fill("#service-catalog-search", "zzz-sem-resultado").catch(() => {});
        await s.page.waitForTimeout(1500);
        await shot(s.page, "l3-catalogo-filtro-vazio");
      }
    }
    log.push({ file: `l3-cta-${name}`, ctaVisible: present, dialog });
    await s.ctx.close();
  }
  // 4) Teclado na faixa Hoje e tema claro / zoom.
  {
    const s = await open(browser, { width: 1440, height: 900 });
    if (s) {
      const first = s.page.locator("[data-today]").first();
      let focusOk = false;
      if (await first.isVisible().catch(() => false)) { await first.focus(); focusOk = await first.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle !== "none"); }
      log.push({ file: "l3-teclado-hoje", focusOk });
      await s.ctx.close();
    }
  }
  for (const [name, opts] of [["claro-1440-dashboard", { width: 1440, height: 900, theme: "light" }], ["claro-390-dashboard", { width: 390, height: 844, theme: "light" }], ["zoom200-1440-dashboard", { width: 720, height: 450 }], ["claro-1440-atividade", { width: 1440, height: 900, theme: "light", route: "/activity" }]]) {
    const s = await open(browser, opts);
    if (!s) continue;
    await shot(s.page, `l3-${name}`);
    await s.ctx.close();
  }
  // 5) Regressões: Luma (contexto) e sidebar.
  {
    const s = await open(browser, { width: 1440, height: 900, route: "/luma" });
    if (s) {
      const box = s.page.locator("textarea").first(); await box.fill("Quanto recebi esta semana?"); await box.press("Enter"); await s.page.waitForTimeout(2500);
      await shot(s.page, "l3-1440-luma", { contextPanel: await s.page.locator('aside[aria-label="Contexto da conversa"]').isVisible().catch(() => false) });
      await s.ctx.close();
    }
  }
  {
    const s = await open(browser, { width: 844, height: 390, route: "/luma", touch: true });
    if (s) { await shot(s.page, "l3-844x390-luma"); await s.ctx.close(); }
  }
  await browser.close();
}
writeFileSync(`${OUT}/medidas${process.env.ENGINE === "webkit" ? "-webkit" : ""}.json`, JSON.stringify(log, null, 1));
console.log(`capturas: ${log.length}`);
