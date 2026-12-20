import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { hashedAssets, loggablePath } from "./httpHardening";
import { MIN_HTML_LENGTH_BYTES, HTML_FALLBACK, assertHtmlShell, logHtmlDelivery } from "./htmlShell";
export function serveStatic(app: Express) {
  const distPath =
    process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  app.use((req, res, next) => {
    const url = loggablePath(req.originalUrl || req.url);
    const isTrackedAsset =
      url === "/" ||
      url.includes("index.html") ||
      url.includes("/src/main.tsx") ||
      /\.([cm]?js|mjs|ts|tsx)$/.test(url);
    if (!isTrackedAsset) {
      next();
      return;
    }
    res.on("finish", () => {
      const payload = {
        method: req.method,
        url,
        host: req.headers.host ?? "(unknown)",
        status: res.statusCode,
        contentType: res.getHeader("content-type") ?? "(unset)",
        contentLength: res.getHeader("content-length") ?? "(unset)",
      };
      if (res.statusCode >= 500) {
        console.error("[STATIC_REQ] finish", payload);
      } else if (res.statusCode >= 400) {
        console.warn("[STATIC_REQ] finish", payload);
      }
    });
    next();
  });

  app.use(hashedAssets(distPath));
  app.use(express.static(distPath));

  // Arquivo de uma versão anterior: 404 em vez do HTML do site, que o navegador tentaria ler como script.
  app.use("/assets", (_req, res) => {
    res.status(404).set("Cache-Control", "no-store").type("text/plain").send("Arquivo não encontrado.");
  });

  // fall through to index.html if the file doesn't exist
  app.get("*", async (req, res, next) => {
    const shellPath = path.resolve(distPath, "index.html");

    try {
      const template = await fs.promises.readFile(shellPath, "utf-8");
      const html =
        Buffer.byteLength(template, "utf-8") < MIN_HTML_LENGTH_BYTES
          ? HTML_FALLBACK
          : template;
      const source =
        Buffer.byteLength(template, "utf-8") < MIN_HTML_LENGTH_BYTES
          ? `${shellPath} (fallback)`
          : shellPath;
      assertHtmlShell(html, source, "static");
      logHtmlDelivery(loggablePath(req.originalUrl), html, source, req.headers.host);
      res.status(200).set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).send(html);
    } catch (error) {
      next(error);
    }
  });
}
