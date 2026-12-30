import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../index.css");

describe("filtros no celular", () => {
  it("mantém a caixa de seleção em uma linha, embora os outros botões quebrem", () => {
    const wrap = css.indexOf('.operational-mobile-page [role="button"] {');
    const oneLine = css.indexOf('.operational-mobile-page [role="combobox"] { white-space: nowrap; }');
    expect(wrap).toBeGreaterThan(-1);
    expect(oneLine).toBeGreaterThan(wrap);
    expect(css.slice(oneLine, oneLine + 300)).toContain("text-overflow: ellipsis");
  });
  it("só põe as quatro situações de Pedidos lado a lado quando os nomes cabem", () => {
    expect(read("./sales/SalesPortfolio.tsx")).toContain("grid-cols-2 gap-1 p-2 min-[560px]:grid-cols-4");
  });
});
