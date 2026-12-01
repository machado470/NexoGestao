import { describe, expect, it } from "vitest";
import { contentPayload, sheetPayload, sheetToRows, unsafeText } from "./ProductContentFields";

const empty = { shortDescription: "", description: "", additionalInfo: "", seoTitle: "", seoDescription: "" };
describe("product content form helpers (ECOM-02)", () => {
  it("flags markup and script URLs but accepts plain comparisons", () => {
    expect(unsafeText("Cabo > 10 A e < 250 V")).toBe(false);
    expect(unsafeText("<b>x</b>")).toBe(true);
    expect(unsafeText("javascript:alert(1)")).toBe(true);
  });
  it("validates content sizes and safety in Portuguese", () => {
    expect(contentPayload({ ...empty, seoTitle: "  Título  " }).seoTitle).toBe("Título");
    expect(() => contentPayload({ ...empty, seoTitle: "x".repeat(71) })).toThrow(/até 70/);
    expect(() => contentPayload({ ...empty, description: "<p>x</p>" })).toThrow(/sem HTML/);
  });
  it("builds the technical sheet payload, dropping blank rows and refusing duplicates", () => {
    const rows = (list: Array<[string, string, string]>) => JSON.stringify(list.map(([name, value, unit]) => ({ name, value, unit })));
    expect(sheetPayload(rows([["Tensão", "220", "V"], ["", "", ""], ["Material", "Cobre", ""]]))).toEqual([{ name: "Tensão", value: "220", unit: "V" }, { name: "Material", value: "Cobre" }]);
    expect(sheetPayload("[]")).toBeNull();
    expect(() => sheetPayload(rows([["Cor", "a", ""], ["cor", "b", ""]]))).toThrow(/repetido/);
    expect(() => sheetPayload(rows([["Nome", "", ""]]))).toThrow(/nome e valor/);
    expect(() => sheetPayload(rows([["A|B", "1", ""]]))).toThrow(/não use/);
    expect(JSON.parse(sheetToRows([{ name: "Tensão", value: "220", unit: null }]))).toEqual([{ name: "Tensão", value: "220", unit: "" }]);
  });
});
