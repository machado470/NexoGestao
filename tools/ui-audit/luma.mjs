// F2 — capturas e medidas da página /luma em todas as faixas de tela (antes/depois).
// Só leitura: faz duas perguntas à Luma (motor nativo, sem IA paga) na pilha descartável.
// Uso: BASE=http://127.0.0.1:3010 TOKENS=tokens.json OUT=dir node luma.mjs
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3010";
const OUT = process.env.OUT ?? "out";
mkdirSync(OUT, { recursive: true });
const raw = JSON.parse(readFileSync(process.env.TOKENS, "utf8"));
const tokens = Array.isArray(raw) ? raw : [...(raw.luma ?? []), ...(raw.probe ?? [])];
const token = tokens.find((t) => t.role === "ADMIN")?.token;
const SIZES = [[390, 844], [768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080]];
const log = [];

async function open(browser, width, height, theme) {
  const touch = width < 1024;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", hasTouch: touch, isMobile: width < 700 });
  await ctx.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("nexo:privacy-consent:v1", JSON.stringify({ timestamp: new Date().toISOString(), preferences: { marketing: false, analytics: false, cookies: true } }));
  }, theme);
  await ctx.addCookies([{ name: "nexo_token", value: token, url: BASE }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 160)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 160)); });
  await page.goto(BASE + "/luma", { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector("textarea", { timeout: 20000 });
  await page.waitForTimeout(800);
  return { ctx, page, errors };
}

const measure = (page) => page.evaluate(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { x: Math.round(b.x), w: Math.round(b.width), h: Math.round(b.height), visible: cs.display !== "none" && cs.visibility !== "hidden" && b.width > 0 }; };
  const content = document.querySelector(".nexo-app-content") ?? document.querySelector("main");
  const thread = document.querySelector(".luma-thread");
  const aside = document.querySelector('aside[aria-label="Contexto da conversa"]');
  const answers = [...document.querySelectorAll("[data-luma-chat] ol > li")].map((li) => r(li.firstElementChild));
  const composer = document.querySelector(".luma-composer");
  const ws = document.querySelector("[data-luma-workspace]");
  const area = r(content);
  const t = r(thread);
  const asideBox = r(aside);
  const insideThreadColumn = aside && thread ? thread.parentElement?.contains(aside) ?? false : null;
  return {
    viewport: innerWidth, area, workspace: r(ws), thread: t, composer: r(composer), aside: asideBox,
    asideInsideConversationColumn: insideThreadColumn,
    bubbles: answers.slice(0, 4),
    threadShare: area && t ? Math.round((t.w / area.w) * 100) : null,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    bottomNav: !!document.querySelector('nav[aria-label*="Navegação"], [data-mobile-app-navigation]'),
    focusOutline: (() => { const q = document.querySelector("textarea"); if (!q) return null; const cs = getComputedStyle(q); return { outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth }; })(),
    composerFocus: composer ? getComputedStyle(composer).boxShadow : null,
  };
});

async function ask(page, text, n) {
  const box = page.locator("textarea").first();
  await box.fill(text);
  await box.press("Enter");
  await page.waitForFunction((k) => document.querySelectorAll("[data-luma-chat] ol > li").length >= k && !document.querySelector('[data-luma-chat] [role="status"]'), n * 2, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(600);
}

const browser = await chromium.launch();
for (const theme of ["dark", "light"]) {
  for (const [w, h] of SIZES) {
    if (theme === "light" && ![390, 1440].includes(w)) continue;
    const tag = `${theme === "dark" ? "" : "claro-"}${w}`;
    const { ctx, page, errors } = await open(browser, w, h, theme);
    if (theme === "dark") {
      await page.screenshot({ path: `${OUT}/luma-${tag}-boas-vindas.jpg`, type: "jpeg", quality: 75 });
      log.push({ file: `luma-${tag}-boas-vindas`, ...(await measure(page)) });
    }
    try {
      await ask(page, "Quanto recebi esta semana?", 1);
      await ask(page, "Como está a agenda de hoje?", 2);
    } catch (e) { errors.push("ask: " + String(e).slice(0, 120)); }
    await page.locator("textarea").first().focus().catch(() => {});
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/luma-${tag}-conversa.jpg`, type: "jpeg", quality: 75 });
    log.push({ file: `luma-${tag}-conversa`, ...(await measure(page)), errors: errors.slice(0, 5) });
    if (theme === "dark") {
      const drawer = page.getByRole("button", { name: "Abrir contexto da conversa" });
      if (await drawer.isVisible().catch(() => false)) {
        await drawer.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(400);
        const focusIn = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
        await page.screenshot({ path: `${OUT}/luma-${tag}-gaveta.jpg`, type: "jpeg", quality: 75 });
        log.push({ file: `luma-${tag}-gaveta`, ...(await measure(page)) });
        await page.keyboard.press("Escape"); await page.waitForTimeout(300);
        const focusBack = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
        log.push({ file: `luma-${tag}-gaveta-esc`, focusIn, focusBack, drawerClosedByEscape: !(await page.locator('aside[aria-label="Contexto da conversa"]').isVisible().catch(() => false)) || w >= 1280 });
      }
      const collapse = page.getByRole("button", { name: "Recolher contexto da conversa" });
      if (await collapse.isVisible().catch(() => false)) {
        await collapse.click(); await page.waitForTimeout(400);
        await page.screenshot({ path: `${OUT}/luma-${tag}-contexto-recolhido.jpg`, type: "jpeg", quality: 75 });
        log.push({ file: `luma-${tag}-contexto-recolhido`, ...(await measure(page)) });
        const show = page.getByRole("button", { name: "Mostrar contexto da conversa" });
        log.push({ file: `luma-${tag}-reabrir`, reopenVisible: await show.isVisible().catch(() => false) });
        if (await show.isVisible().catch(() => false)) await show.click();
      }
    }
    await ctx.close();
  }
}
await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`capturas: ${log.length}`);
