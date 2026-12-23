// F2 · Lote 4 — linguagem: capturas por página (claro/escuro, desktop/celular) e varredura do texto
// visível renderizado em busca de termos de bastidor. Dados sintéticos. Uso: BASE=… TOKENS=… OUT=… node lote4.mjs
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const BASE = process.env.BASE ?? "http://127.0.0.1:3010";
const OUT = process.env.OUT ?? "out";
mkdirSync(OUT, { recursive: true });
const raw = JSON.parse(readFileSync(process.env.TOKENS, "utf8"));
const tokens = Array.isArray(raw) ? raw : [...(raw.luma ?? []), ...(raw.probe ?? [])];
const tokenOf = (role) => tokens.find((t) => t.role === role)?.token;
const BANNED = "\\b(oficial|oficiais|recorte|recortes|presumid[oa]s?|fabricad[oa]s?|inferid[oa]s?|backend|BFF|endpoint|payload|tenant|workflow|Workflow|P[0-3] ·|Política:|Modo sombra|com sucesso|Falha ao)\\b";
const PAGES = [["dashboard", "/executive-dashboard"], ["clientes", "/customers"], ["os", "/service-orders"], ["financeiro", "/finances"], ["planos", "/billing"], ["configuracoes", "/settings"], ["equipe", "/people"], ["atividade", "/activity"], ["catalogo", "/service-catalog"], ["estoque", "/inventory"], ["whatsapp", "/whatsapp"], ["agenda", "/appointments"], ["governanca", "/governance"], ["perfil", "/profile"]];
const log = [];
const browser = await chromium.launch();
async function open({ width, height, theme, role = "ADMIN", route }) {
  const touch = width < 1024;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, locale: "pt-BR", timezoneId: "America/Sao_Paulo", hasTouch: touch, isMobile: touch });
  await ctx.addInitScript((t) => { localStorage.setItem("theme", t); localStorage.setItem("nexo:privacy-consent:v1", JSON.stringify({ timestamp: new Date().toISOString(), preferences: { marketing: false, analytics: false, cookies: true } })); }, theme);
  await ctx.addCookies([{ name: "nexo_token", value: tokenOf(role), url: BASE }]);
  const page = await ctx.newPage();
  await page.goto(BASE + route, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(2500);
  return { ctx, page };
}
const scan = (page) => page.evaluate((pattern) => {
  const re = new RegExp(pattern, "g");
  const text = document.body.innerText;
  const hits = [...new Set((text.match(re) ?? []))];
  const lines = text.split("\n").filter((l) => new RegExp(pattern).test(l)).slice(0, 6).map((l) => l.slice(0, 120));
  return { hits, lines, overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth, h1: document.querySelector("h1")?.textContent?.trim()?.slice(0, 40) ?? null };
}, BANNED);
for (const [theme, w, h] of [["dark", 1440, 900], ["light", 1440, 900], ["dark", 390, 844], ["light", 390, 844]]) {
  for (const [name, route] of PAGES) {
    const s = await open({ width: w, height: h, theme, route });
    const file = `l4-${theme === "dark" ? "escuro" : "claro"}-${w}-${name}`;
    // Só algumas capturas por combinação, para o pacote caber no log; a varredura roda em todas.
    if (["dashboard", "clientes", "financeiro", "planos", "configuracoes", "equipe", "os"].includes(name)) await s.page.screenshot({ path: `${OUT}/${file}.jpg`, type: "jpeg", quality: 65 });
    log.push({ file, ...(await scan(s.page)) });
    await s.ctx.close();
  }
}
// Perfil com menos permissões e um clique de erro/estado vazio com filtro.
for (const role of ["STAFF", "VIEWER"]) for (const [name, route] of PAGES.slice(0, 4)) {
  const s = await open({ width: 1440, height: 900, theme: "dark", route, role });
  log.push({ file: `l4-${role.toLowerCase()}-${name}`, ...(await scan(s.page)) });
  await s.ctx.close();
}
await browser.close();
writeFileSync(`${OUT}/medidas.json`, JSON.stringify(log, null, 1));
console.log(`capturas: ${log.length}`);
