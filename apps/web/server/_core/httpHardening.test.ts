import fs from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashedAssets, loggablePath, securityHeaders } from "./httpHardening";

const token = "a".repeat(64);

describe("endereços no log", () => {
  it("nunca levam token, e-mail ou busca", () => {
    expect(loggablePath(`/reset-password?token=${token}`)).toBe("/reset-password");
    expect(loggablePath(`/auth/accept-invite?token=${token}&email=a%40b.com`)).toBe("/auth/accept-invite");
    expect(loggablePath(`/quote-approval#${token}`)).toBe("/quote-approval");
    expect(loggablePath("/?x=1")).toBe("/");
    expect(loggablePath(undefined)).toBe("/");
  });
  it("todo registro de página e de arquivo passa pelo filtro", () => {
    for (const file of ["static.ts", "vite.ts"]) {
      const source = fs.readFileSync(path.resolve(import.meta.dirname, file), "utf8");
      expect(source).not.toMatch(/path: req\.originalUrl|logHtmlDelivery\(req\.|logHtmlDelivery\(url|const url = req\.originalUrl/);
    }
  });
});

describe("arquivos do site", () => {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "nexo-dist-"));
  const script = "console.log('nexo');".repeat(200);
  const app = express();
  app.use(securityHeaders);
  app.use(hashedAssets(dist));
  app.use(express.static(dist));
  const server = createServer(app);
  const outside = `${dist}-privado.txt`;
  let base = "";

  beforeAll(async () => {
    fs.mkdirSync(path.join(dist, "assets"));
    fs.writeFileSync(path.join(dist, "assets", "app-abc.js"), script);
    fs.writeFileSync(path.join(dist, "segredo.js"), "fora de assets");
    fs.writeFileSync(outside, "conteúdo privado");
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(dist, { recursive: true, force: true });
    fs.rmSync(outside, { force: true });
  });

  it("saem comprimidos, com cache longo e com cabeçalhos de segurança", async () => {
    const response = await fetch(`${base}/assets/app-abc.js`, { headers: { "accept-encoding": "gzip" } });
    expect(response.headers.get("content-encoding")).toBe("gzip");
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(response.headers.get("vary")).toContain("Accept-Encoding");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("strict-transport-security")).toBe("max-age=2592000");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(Number(response.headers.get("content-length"))).toBeLessThan(script.length);
    expect(await response.text()).toBe(script);
  });
  it("saem inteiros para quem não aceita gzip", async () => {
    const response = await fetch(`${base}/assets/app-abc.js`, { headers: { "accept-encoding": "identity" } });
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(await response.text()).toBe(script);
  });
  it("o cache longo não alcança arquivos fora de /assets", async () => {
    const response = await fetch(`${base}/assets/..%2fsegredo.js`, { headers: { "accept-encoding": "gzip" } });
    expect(response.headers.get("cache-control") ?? "").not.toContain("immutable");
    expect(response.headers.get("content-encoding")).toBeNull();
  });
  it("nada fora da pasta publicada é servido", async () => {
    const response = await fetch(`${base}/assets/..%2f..%2f${path.basename(outside)}`);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.text()).not.toContain("conteúdo privado");
  });
});
