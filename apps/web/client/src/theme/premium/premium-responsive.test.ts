import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync("client/src/" + path, "utf8");
const css = read("theme/premium/premium-responsive.css");
const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
const main = read("main.tsx");
const internal = read("components/internal-page-system.tsx");
const system = read("components/app-system.tsx");
const modal = read("components/app-modal-system.tsx");

describe("FRONT-05 shared responsive boundaries", () => {
  it("loads the scoped refinements after the existing Premium styles", () => {
    expect(main.indexOf('import "./theme/premium/premium-responsive.css";')).toBeGreaterThan(main.indexOf('import "./theme/premium/premium-overlays.css";'));
    const selectors = [...code.matchAll(/([^{}]+)\{/g)].map(match => match[1].trim()).filter(selector => !selector.startsWith("@media"));
    expect(selectors.length).toBeGreaterThan(10);
    for (const selector of selectors.flatMap(group => group.split(/,\s*(?=(?:\.app-root|:root))/))) {
      expect(selector.trim()).toMatch(/^(?:\.app-root|:root)\[data-skin="premium"\]/);
    }
    expect(code).not.toMatch(/!important|#[0-9a-f]{3,8}\b/i);
  });
  it("exposes the hooks without replacing shared components", () => {
    for (const marker of ["nexo-operational-header ", "nexo-operational-header-actions ", "nexo-section-heading ", "nexo-section-heading-description "]) expect(internal).toContain(marker);
    expect(system).toContain("nexo-table-viewport min-w-0 overflow-x-auto");
    expect(system).toContain('tabIndex={label ? 0 : undefined}');
    expect(modal).toContain("nexo-base-modal flex max-h-[90vh]");
  });
  it("keeps information readable, tables locally scrollable and small controls reachable", () => {
    expect(code).toContain("overflow-wrap: anywhere");
    expect(code).toContain("-webkit-line-clamp: unset");
    expect(code).toContain("overscroll-behavior-x: contain");
    expect(code).toContain("@media (max-width: 639px)");
    expect(code).toContain("min-block-size: 2.75rem");
  });
  it("adapts dialog geometry to short viewports without removing focus and discard contracts", () => {
    expect(code).toContain("max-height: 90dvh");
    expect(code).toContain("@media (max-height: 420px)");
    expect(code).toContain("overflow-y: auto");
    for (const marker of ["onEscapeKeyDown", "onInteractOutside", "onCloseAutoFocus", "onOpenAutoFocus", "if (!nextOpen && closeBlocked) return;", "<ModalBody>{children}</ModalBody>"]) expect(modal).toContain(marker);
  });
});
