import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiRouter, LEGACY_AI_DISABLED_MESSAGE } from "../routers/ai";

/**
 * Luma L1-A — desativação controlada das rotas antigas de IA (`ai.analyze`, `ai.suggestAction`,
 * `ai.generateReport`). Continuam aceitas para compatibilidade, mas nunca chamam o provedor.
 */
const serverDir = resolve(__dirname, "..");

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });

const caller = () =>
  aiRouter.createCaller({
    req: { headers: {}, cookies: {} },
    res: {},
    user: { token: "t", validated: true, organizationId: "org", role: "ADMIN" },
  } as any);

describe("rotas antigas de IA — desativadas", () => {
  afterEach(() => vi.restoreAllMocks());

  it("respondem 'desativado' sem nenhuma chamada externa (provedor ou API)", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const c = caller();
    await expect(c.analyze({ prompt: "Analise", data: { a: 1 } })).resolves.toEqual({
      ok: false,
      disabled: true,
      data: { analysis: LEGACY_AI_DISABLED_MESSAGE, prompt: "" },
    });
    await expect(c.suggestAction({ customerId: "c1", customerName: "Fulano", riskScore: 80 })).resolves.toMatchObject({
      ok: false,
      disabled: true,
      data: { customerId: "c1", suggestions: LEGACY_AI_DISABLED_MESSAGE },
    });
    await expect(c.generateReport({ metrics: { receita: 1 } })).resolves.toMatchObject({
      ok: false,
      disabled: true,
      data: { period: "mês atual", report: LEGACY_AI_DISABLED_MESSAGE },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("o cliente de IA só é importado pelo adaptador da Luma", () => {
    const importers = sources(serverDir)
      .filter((file) => /from\s+["'][./]*(?:_core\/)?llm["']/.test(readFileSync(file, "utf8")))
      .map((file) => relative(serverDir, file).replace(/\\/g, "/"));
    expect(importers).toEqual(["luma/model.ts"]);
  });

  it("L1-C: o adaptador do provedor e o fluxo com modelo não são usados por nenhuma rota (motor nativo)", () => {
    const importers = sources(serverDir)
      .filter((file) => /from\s+["'](?:[./]*luma\/|\.\/)(?:model|engine-model)["']/.test(readFileSync(file, "utf8")))
      .map((file) => relative(serverDir, file).replace(/\\/g, "/"));
    // Só o adaptador referencia (por tipo) o fluxo com modelo; nenhuma rota, nem o motor nativo, importa os dois.
    expect(importers).toEqual(["luma/model.ts"]);
  });
});
