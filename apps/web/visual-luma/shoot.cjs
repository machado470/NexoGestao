/* Captura visual da Luma L1-B: componentes reais, BFF de demonstração, sem provedor. */
const { createRequire } = require("node:module");
const path = require("node:path");
const fs = require("node:fs");
const pw = createRequire(path.join(process.env.PW_DIR, "node_modules", "x.js"))("playwright");

const BASE = "http://127.0.0.1:5199/visual-luma.html";
const OUT = process.env.OUT_DIR;
fs.mkdirSync(OUT, { recursive: true });

const viewports = { desktop: { width: 1366, height: 900 }, mobile: { width: 390, height: 844 } };
const themes = ["light", "dark"];

const scenarios = [
  { id: "01-desligado", cookie: "off", act: async (p) => p.getByText("Chat em preparação").waitFor() },
  { id: "02-inicial", cookie: "on", act: async (p) => p.getByRole("list", { name: "Sugestões de perguntas" }).waitFor() },
  { id: "03-inicial-staff", cookie: "staff", role: "STAFF", act: async (p) => p.getByRole("list", { name: "Sugestões de perguntas" }).waitFor() },
  {
    id: "04-respondida-fontes",
    cookie: "on",
    act: async (p) => {
      await p.getByRole("button", { name: "Quanto recebi esta semana?" }).click();
      await p.getByText("Fontes").first().waitFor();
    },
  },
  {
    id: "04b-conversa-duas-perguntas",
    cookie: "on",
    act: async (p) => {
      await p.getByRole("button", { name: "Quanto recebi esta semana?" }).click();
      await p.getByText("Fontes").first().waitFor();
      await p.getByLabel("Pergunte à Luma").fill("Como está minha agenda hoje?");
      await p.getByLabel("Enviar pergunta").click();
      await p.getByText("Hoje há").waitFor();
    },
  },
  {
    id: "05-carregando",
    cookie: "pending",
    act: async (p) => {
      await p.getByRole("button", { name: "Quanto recebi esta semana?" }).click();
      await p.getByText("Luma está consultando os dados").waitFor();
    },
  },
  {
    id: "06-limite",
    cookie: "limit",
    act: async (p) => {
      await p.getByRole("button", { name: "Como está minha agenda hoje?" }).click();
      await p.getByText("Hoje há").waitFor();
      await p.getByLabel("Pergunte à Luma").fill("Quantas ordens de serviço estão atrasadas?");
      await p.getByLabel("Enviar pergunta").click();
      await p.getByText("Limite de uso").waitFor();
    },
  },
  {
    id: "07-indisponivel",
    cookie: "unavailable",
    act: async (p) => {
      await p.getByRole("button", { name: "Quanto recebi esta semana?" }).click();
      await p.getByText("A Luma está indisponível no momento").waitFor();
    },
  },
  {
    id: "08-falha-conexao",
    cookie: "offline",
    act: async (p) => {
      await p.getByRole("button", { name: "Quanto recebi esta semana?" }).click();
      await p.getByText("Tentar novamente").waitFor();
    },
  },
];

(async () => {
  const browser = await pw.chromium.launch();
  let run = 0;
  const failures = [];
  for (const s of scenarios) {
    for (const [vpName, viewport] of Object.entries(viewports)) {
      for (const theme of themes) {
        run += 1;
        const context = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme: theme, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
        await context.addCookies([
          { name: "luma_demo", value: s.cookie, url: "http://127.0.0.1:5199" },
          { name: "luma_run", value: `r${run}`, url: "http://127.0.0.1:5199" },
        ]);
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        try {
          await page.goto(`${BASE}?theme=${theme}&role=${s.role ?? "ADMIN"}`, { waitUntil: "networkidle" }).catch(() => undefined);
          await s.act(page);
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(400);
          const file = path.join(OUT, `${s.id}_${vpName}_${theme}.png`);
          await page.locator("#luma-shot").screenshot({ path: file, animations: "disabled" });
          console.log("ok", file, errors.length ? errors : "");
        } catch (e) {
          failures.push(`${s.id} ${vpName} ${theme}: ${e.message}`);
          await page.screenshot({ path: path.join(OUT, `FAIL_${s.id}_${vpName}_${theme}.png`), fullPage: true }).catch(() => undefined);
        }
        await context.close();
      }
    }
  }
  await browser.close();
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
})();
