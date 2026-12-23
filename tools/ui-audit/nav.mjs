// F2 · Lote 2 — capturas e medidas da navegação (barra lateral, cabeçalho mobile, menu) por faixa.
// Só leitura, dados sintéticos da pilha descartável. Uso: BASE=… TOKENS=… OUT=… node nav.mjs
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3010";
const OUT = process.env.OUT ?? "out";
mkdirSync(OUT, { recursive: true });
const raw = JSON.parse(readFileSync(process.env.TOKENS, "utf8"));
const tokens = Array.isArray(raw) ? raw : [...(raw.luma ?? []), ...(raw.probe ?? [])];
const tokenOf = (role) => tokens.find((t) => t.role === role)?.token;
const log = [];

async function open(browser, { width, height, theme = "dark", role = "ADMIN", route = "/executive-dashboard" }) {
  const touch = width < 1024;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", hasTouch: touch, isMobile: width < 700 });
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

const measure = (page) => page.evaluate(() => {
  const vis = (el) => { if (!el) return false; const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 && b.height > 0; };
  const aside = document.querySelector("aside.nexo-sidebar");
  const nav = document.getElementById("nexo-sidebar-nav");
  const items = nav ? [...nav.querySelectorAll("button.nexo-sidebar-item")] : [];
  const labelled = items.filter((b) => { const s = b.querySelector("span"); return s && vis(s) && s.textContent.trim(); }).length;
  const icons = items.map((b) => [...(b.querySelector("svg")?.classList ?? [])].find((c) => c.startsWith("lucide-") && c !== "lucide") ?? "?");
  const dupIcons = icons.filter((c, i) => icons.indexOf(c) !== i);
  const navBox = nav?.getBoundingClientRect();
  const hiddenBelow = nav ? items.filter((b) => b.getBoundingClientRect().bottom > navBox.bottom + 1).length : 0;
  const header = document.querySelector("header.nexo-topbar");
  const has = (label) => [...document.querySelectorAll(`header [aria-label="${label}"]`)].some(vis);
  const toggle = document.querySelector('[aria-controls="nexo-sidebar-nav"]');
  return {
    viewport: innerWidth,
    sidebar: aside && vis(aside) ? Math.round(aside.getBoundingClientRect().width) : 0,
    items: items.length, labelled, dupIcons: [...new Set(dupIcons)], hiddenBelow,
    scrollHint: nav ? { top: nav.hasAttribute("data-scroll-top"), bottom: nav.hasAttribute("data-scroll-bottom") } : null,
    toggle: toggle ? { label: toggle.getAttribute("aria-label"), expanded: toggle.getAttribute("aria-expanded"), visible: vis(toggle) } : null,
    active: document.querySelector('#nexo-sidebar-nav [aria-current="page"]')?.getAttribute("aria-label") ?? null,
    groups: nav ? [...nav.querySelectorAll("section > p")].filter(vis).map((p) => p.textContent.trim()) : [],
    header: header ? { unified: header.hasAttribute("data-mobile-unified"), menu: has("Abrir menu"), search: has("Buscar no Nexo") || has("Buscar"), create: has("Criar"), bell: has("Notificações"), account: has("Minha conta"), brand: has("NexoGestão, início") } : null,
    bottomNav: [...document.querySelectorAll("nav")].some((n) => vis(n) && /navega/i.test(n.getAttribute("aria-label") ?? "") && n.getBoundingClientRect().top > innerHeight - 120),
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    h1: document.querySelector("h1")?.textContent?.trim()?.slice(0, 40) ?? null,
  };
});

const shot = async (page, name, extra = {}) => {
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 72 });
  log.push({ file: name, ...(await measure(page)), ...extra });
};

const browser = await chromium.launch();
// 1) Dashboard em todas as faixas (inclui limites 767/768 e 1279/1280 e paisagem).
const SIZES = [[320, 640], [390, 844], [767, 900], [768, 1024], [1024, 768], [1279, 800], [1280, 800], [1440, 900], [1920, 1080], [844, 390]];
for (const [w, h] of SIZES) {
  const s = await open(browser, { width: w, height: h });
  if (!s) continue;
  await shot(s.page, `nav-${w}x${h}-dashboard`, { errors: s.errors.slice(0, 3) });
  await s.ctx.close();
}
// 2) Páginas principais em 1440 e 390.
const ROUTES = [["luma", "/luma"], ["financeiro", "/finances"], ["atividade", "/activity"], ["pdv", "/pos"], ["vendas", "/sales-orders"], ["configuracoes", "/settings"]];
for (const [w, h] of [[1440, 900], [390, 844]]) {
  for (const [name, route] of ROUTES) {
    const s = await open(browser, { width: w, height: h, route });
    if (!s) continue;
    await shot(s.page, `nav-${w}-${name}`);
    await s.ctx.close();
  }
}
// 3) Interações: recolher/expandir por teclado em 1440; abrir overlay em 1024; menu do celular.
{
  const s = await open(browser, { width: 1440, height: 900 });
  if (s) {
    const toggle = s.page.locator('[aria-controls="nexo-sidebar-nav"]').first();
    await toggle.focus(); await s.page.keyboard.press("Enter"); await s.page.waitForTimeout(400);
    await shot(s.page, "nav-1440-recolhida-teclado");
    await s.page.goto(BASE + "/finances", { waitUntil: "load" }); await s.page.waitForTimeout(1500);
    log.push({ file: "nav-1440-recolhida-apos-navegar", ...(await measure(s.page)) });
    const t2 = s.page.locator('[aria-controls="nexo-sidebar-nav"]').first();
    await t2.focus(); await s.page.keyboard.press("Enter"); await s.page.waitForTimeout(400);
    log.push({ file: "nav-1440-reexpandida", ...(await measure(s.page)) });
    // redimensionar cruzando 1280
    await s.page.setViewportSize({ width: 1100, height: 900 }); await s.page.waitForTimeout(500);
    log.push({ file: "nav-resize-1100", ...(await measure(s.page)) });
    await s.page.setViewportSize({ width: 1440, height: 900 }); await s.page.waitForTimeout(500);
    log.push({ file: "nav-resize-volta-1440", ...(await measure(s.page)) });
    await s.ctx.close();
  }
}
{
  const s = await open(browser, { width: 1024, height: 768 });
  if (s) {
    await s.page.locator('[aria-controls="nexo-sidebar-nav"]').first().click(); await s.page.waitForTimeout(400);
    await shot(s.page, "nav-1024-overlay-aberto");
    await s.page.keyboard.press("Escape"); await s.page.waitForTimeout(300);
    log.push({ file: "nav-1024-overlay-esc", ...(await measure(s.page)) });
    await s.ctx.close();
  }
}
{
  const s = await open(browser, { width: 390, height: 844 });
  if (s) {
    const menu = s.page.getByRole("button", { name: "Abrir menu" }).first();
    if (await menu.isVisible().catch(() => false)) { await menu.click(); await s.page.waitForTimeout(500); await shot(s.page, "nav-390-menu-hamburguer"); await s.page.keyboard.press("Escape"); }
    await s.ctx.close();
  }
}
// 4) Zoom 200% em 1440 equivale a ~720 px CSS; tema claro; perfis.
for (const [name, opts] of [["zoom200-1440", { width: 720, height: 450 }], ["claro-1440", { width: 1440, height: 900, theme: "light" }], ["claro-390", { width: 390, height: 844, theme: "light" }], ["staff-1440", { width: 1440, height: 900, role: "STAFF" }], ["viewer-1440", { width: 1440, height: 900, role: "VIEWER" }], ["staff-390", { width: 390, height: 844, role: "STAFF" }]]) {
  const s = await open(browser, opts);
  if (!s) { log.push({ file: `nav-${name}`, skipped: "sem token para o perfil" }); continue; }
  await shot(s.page, `nav-${name}`);
  await s.ctx.close();
}
// 5) Luma com contexto aberto/recolhido em 1920 (regressão + faixa de leitura).
{
  const s = await open(browser, { width: 1920, height: 1080, route: "/luma" });
  if (s) {
    for (const q of ["Quanto recebi esta semana?", "Como está a agenda de hoje?"]) {
      const box = s.page.locator("textarea").first(); await box.fill(q); await box.press("Enter"); await s.page.waitForTimeout(2500);
    }
    const lane = await s.page.evaluate(() => { const li = [...document.querySelectorAll(".luma-thread > li")]; const u = li.find((l) => l.querySelector("p")); const a = li[li.length - 1]; const ub = u?.firstElementChild?.getBoundingClientRect(); const ab = a?.firstElementChild?.getBoundingClientRect(); return { liWidth: Math.round(li[0]?.getBoundingClientRect().width ?? 0), questionRight: Math.round(ub?.right ?? 0), answerLeft: Math.round(ab?.left ?? 0), gap: Math.round((ub?.right ?? 0) - (ab?.left ?? 0)) }; });
    await shot(s.page, "nav-1920-luma-contexto", { lane });
    const c = s.page.getByRole("button", { name: "Recolher contexto da conversa" });
    if (await c.isVisible().catch(() => false)) { await c.click(); await s.page.waitForTimeout(400); await shot(s.page, "nav-1920-luma-recolhido"); }
    await s.ctx.close();
  }
}
await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`capturas: ${log.length}`);
