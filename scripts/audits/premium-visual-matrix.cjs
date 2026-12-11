// FRONT-06: read-only browser evidence collection against a prepared LOCAL QA tenant.
// Playwright is supplied by the operator, as with the existing audits.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const routes = ["/executive-dashboard","/customers","/appointments","/calendar","/service-orders","/quotes","/service-catalog","/inventory","/purchases","/sales-orders","/picking","/pos","/fiscal","/finances","/financial-health","/financial-ledger","/people","/governance","/commercial-insights","/cockpit/operations","/settings","/settings/access","/billing","/whatsapp","/profile","/timeline","/audit"];
const viewports = [[320,568],[375,667],[390,844],[430,932],[844,390],[768,1024],[1024,768],[1280,720],[1440,900],[1920,1080]].map(([width, height]) => ({ width, height }));
const themes = ["dark", "light"];

function select(key, values, label) {
  const arg = process.argv.slice(2).find(item => item.startsWith("--" + key + "="));
  if (!arg) return values;
  const selection = values.filter(item => label(item) === arg.slice(key.length + 3));
  if (!selection.length) throw new Error("Unknown selection: " + arg);
  return selection;
}
async function run() {
  const selectedRoutes = select("route", routes, value => value);
  const selectedSizes = select("viewport", viewports, value => value.width + "x" + value.height);
  const selectedThemes = select("theme", themes, value => value);
  if (process.argv.includes("--list")) {
    console.log(JSON.stringify({ routes: selectedRoutes, viewports: selectedSizes, themes: selectedThemes,
      cases: selectedRoutes.length * selectedSizes.length * selectedThemes.length }, null, 2));
    return;
  }
  if (process.env.NEXO_QA_ISOLATED !== "1") {
    throw new Error("Prepare an isolated local QA tenant with fictitious data and set NEXO_QA_ISOLATED=1. Never use production.");
  }
  const origin = new URL(process.env.NEXO_QA_ORIGIN || "http://localhost:5173");
  if (origin.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(origin.hostname)
    || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("Only a local HTTP QA origin is supported.");
  }
  const storageState = process.env.NEXO_QA_STORAGE_STATE;
  if (!storageState || !fs.statSync(storageState).isFile()) throw new Error("Provide a local Playwright storage-state file for a test administrator. Never commit it.");
  // Temporary output outside the repository by default. Never serialize storage state,
  // request bodies, response payloads or console messages into the audit report.
  const output = fs.mkdtempSync(path.join(os.tmpdir(), "nexo-front06-"));
  const reportPath = path.join(output, "report.json");
  const { chromium } = require("playwright");
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
  const report = { scope: "automatic read-only smoke observations; not visual or functional approval",
    origin: origin.origin, startedAt: new Date().toISOString(), cases: [], expectedCases: selectedRoutes.length * selectedSizes.length * selectedThemes.length };
  const save = () => fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  try {
    for (const theme of selectedThemes) for (const viewport of selectedSizes) {
      const context = await browser.newContext({ storageState, viewport, colorScheme: theme, serviceWorkers: "block",
        isMobile: viewport.width <= 430 || viewport.height === 390, hasTouch: viewport.width <= 1024 });
      try {
        await context.addInitScript(({ theme }) => localStorage.setItem("theme", theme), { theme });
        // Use a fresh page for each route; collect only counts, never private data or credentials.
        for (const route of selectedRoutes) {
          const item = { route, theme, viewport, observations: [], externalRequestsBlocked: 0,
            nonReadRequestsBlocked: 0, httpErrors: 0, pageErrors: 0, consoleErrors: 0 };
          const page = await context.newPage();
          await page.route("**/*", async requestRoute => {
            const request = requestRoute.request();
            if (new URL(request.url()).origin !== origin.origin) {
              item.externalRequestsBlocked++;
              return requestRoute.abort();
            }
            if (!["GET", "HEAD"].includes(request.method())) {
              item.nonReadRequestsBlocked++;
              return requestRoute.abort();
            }
            return requestRoute.continue();
          });
          page.on("pageerror", () => item.pageErrors++);
          page.on("console", msg => { if (msg.type() === "error") item.consoleErrors++; });
          page.on("response", response => {
            if (new URL(response.url()).origin === origin.origin && response.status() >= 400) item.httpErrors++;
          });
          try {
            await page.goto(origin.origin + route, { waitUntil: "domcontentloaded", timeout: 20000 });
            await page.locator(".app-root[data-skin='premium'] #conteudo-principal").waitFor({ state: "visible", timeout: 15000 });
            await page.waitForFunction(expected => document.querySelector(".app-root")?.getAttribute("data-theme") === expected, theme, { timeout: 10000 });
            await page.evaluate(() => Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 2000))]));
            await page.waitForTimeout(500);
            if (new URL(page.url()).pathname !== route) item.observations.push("unexpected-route");
            const geometry = await page.evaluate(() => {
              const main = document.getElementById("conteudo-principal");
              const root = document.querySelector(".app-root");
              const content = document.querySelector(".nexo-app-content");
              const width = document.documentElement.clientWidth;
              const visible = element => {
                const box = element.getBoundingClientRect();
                return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
              };
              return { viewportWidth: width, documentOverflow: Math.max(0, document.documentElement.scrollWidth - width),
                mainOverflow: main ? Math.max(0, main.scrollWidth - main.clientWidth) : null,
                contentOverflow: content ? Math.max(0, content.scrollWidth - content.clientWidth) : null,
                hasVisibleHeading: [...document.querySelectorAll("main h1, main h2")].some(visible),
                busyRegions: [...(root?.querySelectorAll("[aria-busy=true]") || [])].filter(visible).length,
                dialogs: [...document.querySelectorAll("[role=dialog]")].filter(visible).length,
                scrollableTables: [...document.querySelectorAll(".nexo-table-viewport")].filter(el => visible(el) && el.scrollWidth > el.clientWidth + 1).length };
            });
            item.geometry = geometry;
            if ([geometry.documentOverflow, geometry.mainOverflow, geometry.contentOverflow].some(value => value !== null && value > 1)) item.observations.push("horizontal-overflow");
            if (!geometry.hasVisibleHeading) item.observations.push("no-visible-heading");
            if (geometry.busyRegions) item.observations.push("busy-region-review");
            if (geometry.dialogs) item.observations.push("open-dialog-review");
            const filename = route.slice(1).replaceAll("/", "_") + "-" + viewport.width + "x" + viewport.height + "-" + theme + ".png";
            await page.screenshot({ path: path.join(output, filename), animations: "disabled", timeout: 10000 });
            item.screenshot = filename;
          } catch {
            item.observations.push("navigation-or-capture-incomplete");
          } finally {
            if (item.pageErrors) item.observations.push("page-error");
            if (item.httpErrors) item.observations.push("http-error");
            if (item.consoleErrors) item.observations.push("console-error-review");
            if (item.nonReadRequestsBlocked) item.observations.push("non-read-request-blocked-review");
            item.status = item.observations.length ? "REVIEW_REQUIRED" : "NO_AUTOMATIC_FINDING";
            report.cases.push(item);
            await page.close();
            save();
            console.log(route, viewport.width + "x" + viewport.height, theme, item.status);
          }
        }
      } finally { await context.close(); }
    }
  } finally {
    await browser.close();
    report.finishedAt = new Date().toISOString();
    save();
    console.log("Evidence directory:", output);
    console.log("Completed observations:", report.cases.length + "/" + report.expectedCases);
    console.log("Manual visual, functional, permission and legacy checks remain mandatory.");
  }
  if (report.cases.length !== report.expectedCases || report.cases.some(item => item.status === "REVIEW_REQUIRED")) process.exitCode = 1;
}
run().catch(error => { console.error("Audit incomplete:", error.name); process.exitCode = 1; });
