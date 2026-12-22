import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// F2 · Lote 4 — linguagem (docs/product/GUIA_DE_LINGUAGEM.md). Varre os textos visíveis das telas
// do cliente e impede a volta de termos de bastidor. Telas da plataforma ficam de fora.
const ROOT = "client/src";
const PLATFORM = new Set(["IpDiagnosticPage.tsx", "OperationalCockpitPage.tsx", "CommercialCatalogAdminPage.tsx", "LumaLabPage.tsx"]);
const BANNED = /\b(oficial|oficiais|recorte|recortes|presumid[oa]s?|fabricad[oa]s?|inferid[oa]s?|backend|BFF|endpoint|payload|tenant|workflow|Workflow)\b/;
// Detecção de erro de rede no login (comparação interna, não aparece para a pessoa).
const ALLOWED = new Set(["falha ao conectar no backend nexo api", "backend indisponível"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return path.endsWith(".tsx") && !path.includes(".test.") && !PLATFORM.has(name) ? [path] : [];
  });
}

function visibleTexts(source: string) {
  const found: string[] = [];
  // Textos entre aspas, entre tags e em template strings; JSX de várias linhas vira um texto só.
  for (const match of source.matchAll(/"([^"\n]{3,300})"|>([^<>{}]{3,600})<|`([^`]{3,300})`/g)) {
    const text = (match[1] ?? match[2] ?? match[3]).replace(/\s+/g, " ").trim();
    // Fora: trechos de código capturados entre "<" e ">" de genéricos e comparações.
    if (text.includes(" ") && !/^[\w.$-]+$/.test(text) && !/;|=>|\?\.|\bconst\b|mutateAsync/.test(text)) found.push(text);
  }
  return found;
}

describe("F2 · Lote 4 — linguagem das telas", () => {
  it("nenhum texto visível usa termos de bastidor", () => {
    const offenders = [...files(`${ROOT}/pages`), ...files(`${ROOT}/components`)].flatMap(path =>
      visibleTexts(readFileSync(path, "utf8")).filter(text => BANNED.test(text) && !ALLOWED.has(text)).map(text => `${path}: ${text}`)
    );
    expect(offenders).toEqual([]);
  });

  it("prioridade sem códigos internos e 'sem urgência' não vira selo", () => {
    const system = readFileSync(`${ROOT}/components/app-system.tsx`, "utf8");
    expect(system).not.toMatch(/"P[0-3] · /);
    expect(system).toContain('if (priority === "P3" && label === appPriorityLabel.P3) return null;');
  });

  it("Planos e Configurações não mostram chaves internas nem o código repetido", () => {
    const billing = readFileSync(`${ROOT}/pages/BillingPage.tsx`, "utf8");
    expect(billing).not.toContain("Política: {moduleRights.policy.key}");
    expect(billing).not.toContain("Modo sombra");
    const settings = readFileSync(`${ROOT}/pages/SettingsPage.tsx`, "utf8");
    expect(settings.match(/settings\.slug/g)?.length).toBe(1);
  });

  it("mensagens seguem o padrão: sucesso sem 'com sucesso' e erro como 'Não foi possível…'", () => {
    const texts = [...files(`${ROOT}/pages`), ...files(`${ROOT}/components`)].flatMap(path => visibleTexts(readFileSync(path, "utf8")));
    expect(texts.filter(text => / com sucesso[.!]?$/.test(text))).toEqual([]);
    expect(texts.filter(text => /^Falha ao /.test(text))).toEqual([]);
  });
});
