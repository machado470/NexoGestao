// F1 — capturas reais das telas, para auditoria de UI/UX. Só leitura: não cria, edita nem envia nada,
// exceto uma pergunta à Luma (motor nativo, sem IA paga) para mostrar a conversa no desktop e no celular.
// Uso: BASE=http://127.0.0.1:3010 TOKENS=tokens.json OUT=dir node capture.mjs
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3010";
const OUT = process.env.OUT ?? "out";
mkdirSync(OUT, { recursive: true });
const rawTokens = JSON.parse(readFileSync(process.env.TOKENS, "utf8"));
const tokens = Array.isArray(rawTokens) ? rawTokens : [...(rawTokens.luma ?? []), ...(rawTokens.probe ?? [])];
const tokenOf = (role) => tokens.find((t) => t.role === role)?.token;

const INTERNAL = ["/executive-dashboard", "/luma", "/activity", "/finances", "/financial-ledger", "/financial-health", "/fiscal",
  "/appointments", "/calendar", "/customers", "/service-orders", "/quotes", "/service-catalog", "/inventory", "/pos",
  "/sales-orders", "/picking", "/purchases", "/commercial-insights", "/people", "/governance", "/timeline", "/audit",
  "/whatsapp", "/whatsapp/webhooks", "/settings", "/settings/access", "/billing", "/profile", "/cockpit/operations",
  "/admin/ip-diagnostic", "/admin/luma-laboratorio", "/admin/commercial-catalog", "/onboarding", "/rota-inexistente"];
const PUBLIC = ["/", "/login", "/register", "/forgot-password", "/produto", "/precos", "/contato", "/sobre", "/privacidade"];
const STAFF = ["/executive-dashboard", "/service-orders", "/service-orders/assigned", "/appointments", "/luma", "/finances"];
const LIGHT = ["/executive-dashboard", "/luma", "/finances", "/customers", "/service-orders", "/appointments"];
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };

const slug = (route) => (route === "/" ? "inicio" : route.replace(/^\//, "").replace(/[/?=&]/g, "-"));
const log = [];

async function context(browser, viewport, { token, theme = "dark" } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo",
    hasTouch: viewport.width < 700, isMobile: viewport.width < 700 });
  await ctx.addInitScript((t) => {
    localStorage.setItem("theme", t);
    localStorage.setItem("nexo:privacy-consent:v1", JSON.stringify({ timestamp: new Date().toISOString(), preferences: { marketing: false, analytics: false, cookies: true } }));
  }, theme);
  if (token) await ctx.addCookies([{ name: "nexo_token", value: token, url: BASE }]);
  return ctx;
}

async function shot(ctx, route, file, { fullPage = true } = {}) {
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  const started = Date.now();
  let status = null;
  try {
    const res = await page.goto(BASE + route, { waitUntil: "load", timeout: 30000 });
    status = res?.status() ?? null;
  } catch (e) { errors.push("goto: " + String(e).slice(0, 120)); }
  await page.waitForLoadState("domcontentloaded"); await page.waitForTimeout(3000);
  const metrics = await page.evaluate(() => ({
    url: location.pathname,
    title: document.title,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    height: document.documentElement.scrollHeight,
    h1: [...document.querySelectorAll("h1")].map((h) => h.textContent.trim().slice(0, 80)),
  })).catch(() => ({}));
  await page.screenshot({ path: `${OUT}/${file}.jpg`, type: "jpeg", quality: 70, fullPage, clip: undefined, timeout: 30000 }).catch((e) => errors.push("shot: " + String(e).slice(0, 80)));
  log.push({ file, route, status, ms: Date.now() - started, overflowX: metrics.scrollWidth > metrics.clientWidth, ...metrics, errors: errors.slice(0, 5) });
  await page.close();
}

async function lumaConversation(browser, viewport, name) {
  const ctx = await context(browser, viewport, { token: tokenOf("ADMIN") });
  const page = await ctx.newPage();
  await page.goto(BASE + "/luma", { waitUntil: "load" });
  await page.waitForTimeout(1000);
  const box = page.locator("textarea").first();
  try {
    await box.fill("Como está a agenda de hoje?");
    await box.press("Enter");
    await page.waitForTimeout(6000);
  } catch (e) { log.push({ file: name, error: "luma: " + String(e).slice(0, 120) }); }
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 70 });
  const layout = await page.evaluate(() => {
    const ws = document.querySelector("[data-luma-workspace]");
    const r = (el) => (el ? (({ x, width }) => ({ x: Math.round(x), width: Math.round(width) }))(el.getBoundingClientRect()) : null);
    return { viewport: innerWidth, workspace: r(ws), main: r(document.querySelector("main")), composer: r(document.querySelector("textarea")),
      messages: [...document.querySelectorAll("[data-luma-message], .luma-message")].slice(0, 2).map(r) };
  }).catch(() => null);
  log.push({ file: name, route: "/luma (conversa)", layout });
  await ctx.close();
}

const browser = await chromium.launch();
for (const [vp, size] of Object.entries(VIEWPORTS)) {
  let ctx = await context(browser, size, { token: tokenOf("ADMIN") });
  for (const route of INTERNAL) await shot(ctx, route, `admin-${vp}-${slug(route)}`);
  await ctx.close();
  ctx = await context(browser, size, { token: tokenOf("STAFF") });
  for (const route of STAFF) await shot(ctx, route, `staff-${vp}-${slug(route)}`);
  await ctx.close();
  ctx = await context(browser, size, { token: tokenOf("VIEWER") });
  await shot(ctx, "/executive-dashboard", `viewer-${vp}-executive-dashboard`);
  await ctx.close();
  ctx = await context(browser, size, {});
  for (const route of PUBLIC) await shot(ctx, route, `publico-${vp}-${slug(route)}`);
  await ctx.close();
  ctx = await context(browser, size, { token: tokenOf("ADMIN"), theme: "light" });
  for (const route of LIGHT) await shot(ctx, route, `claro-${vp}-${slug(route)}`);
  await ctx.close();
}
for (const width of [1280, 1440, 1920]) await lumaConversation(browser, { width, height: 900 }, `luma-conversa-${width}`);
await lumaConversation(browser, VIEWPORTS.mobile, "luma-conversa-390");
await browser.close();
writeFileSync(`${OUT}/capturas.json`, JSON.stringify(log, null, 1));
console.log(`capturas: ${log.length}`);
