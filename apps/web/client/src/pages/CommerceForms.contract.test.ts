import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blocksImplicitSubmit } from "@/lib/implicit-submit";

// Comercial · Lote 1: dentro de um formulário, botão sem type é "submit" no navegador. "Adicionar item" enviava o pedido.
const root = fileURLToPath(new URL("..", import.meta.url));
const attributes = String.raw`((?:[^>{]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*)>`;

export function untypedFormButtons(source: string) {
  const found: string[] = [];
  for (const match of source.matchAll(/<(form|Editor)\b/g)) {
    const start = match.index + match[0].length;
    const end = source.indexOf(`</${match[1]}>`, start);
    if (end < 0) continue;
    for (const button of source.slice(start, end).matchAll(new RegExp(`<(?:Button|button)\\b${attributes}`, "g")))
      if (!/\btype=/.test(button[1]) && !/\basChild\b/.test(button[1])) found.push(button[0].replace(/\s+/g, " ").slice(0, 120));
  }
  return found;
}

describe("Comercial · Lote 1 — só a confirmação grava", () => {
  it("reconhece o botão que enviaria o formulário sem querer", () => {
    expect(untypedFormButtons('<Editor form={f}><Button variant="outline" onClick={() => add()}>Adicionar item</Button></Editor>')).toHaveLength(1);
    expect(untypedFormButtons('<Editor form={f}><Button type="button" onClick={() => add()}>Adicionar item</Button></Editor>')).toEqual([]);
  });

  it("nenhum botão dentro de formulário fica sem type em todo o aplicativo", () => {
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".tsx") && !name.includes(".test."));
    const problems = files.flatMap(name => untypedFormButtons(readFileSync(`${root}/${name}`, "utf8")).map(button => `${name}: ${button}`));
    expect(files.length).toBeGreaterThan(100);
    expect(problems).toEqual([]);
  });

  it("Enter em um campo não grava: o leitor de código de barras envia Enter ao fim da leitura", () => {
    expect(blocksImplicitSubmit("Enter", { tagName: "INPUT", type: "search" })).toBe(true);
    expect(blocksImplicitSubmit("Enter", { tagName: "INPUT", type: "text" })).toBe(true);
    expect(blocksImplicitSubmit("Tab", { tagName: "INPUT", type: "text" })).toBe(false);
    // Botões, textos longos e seletores mantêm o comportamento próprio do Enter.
    expect(blocksImplicitSubmit("Enter", { tagName: "BUTTON", type: "submit" })).toBe(false);
    expect(blocksImplicitSubmit("Enter", { tagName: "INPUT", type: "submit" })).toBe(false);
    expect(blocksImplicitSubmit("Enter", { tagName: "TEXTAREA" })).toBe(false);
    expect(readFileSync(`${root}/pages/CommercePages.tsx`, "utf8")).toContain("if (blocksImplicitSubmit(event.key, event.target as HTMLInputElement)) event.preventDefault();");
  });
});
