import { describe, expect, it } from "vitest";
import { formatDimensions, formatVolume, formatWeight, gramsToKgInput, mmToCmInput, parseCmToMm, parseDimensions, parseKgToGrams } from "./productPhysical";

describe("product physical helpers (ECOM-01/11)", () => {
  it("parses kg and cm into integer grams and millimetres", () => {
    expect(parseKgToGrams("")).toBeNull();
    expect(parseKgToGrams("1,25")).toBe(1250);
    expect(parseKgToGrams("0.08")).toBe(80);
    expect(parseKgToGrams("1000")).toBe(1_000_000);
    expect(() => parseKgToGrams("1000,001")).toThrow(/limite/);
    expect(() => parseKgToGrams("0")).toThrow(/limite/);
    expect(() => parseKgToGrams("1,2345")).toThrow(/decimal/);
    expect(() => parseKgToGrams("-1")).toThrow();
    expect(parseCmToMm("30,5", "Altura")).toBe(305);
    expect(() => parseCmToMm("1000,1", "Altura")).toThrow(/Altura/);
  });

  it("requires all three dimensions or none", () => {
    expect(parseDimensions("", "", "")).toEqual({ lengthMm: null, widthMm: null, heightMm: null });
    expect(parseDimensions("30", "20", "10,5")).toEqual({ lengthMm: 300, widthMm: 200, heightMm: 105 });
    expect(() => parseDimensions("30", "", "")).toThrow(/juntos/);
  });

  it("formats values for inputs and display without inventing data", () => {
    expect(gramsToKgInput(1250)).toBe("1,25");
    expect(gramsToKgInput(80)).toBe("0,08");
    expect(gramsToKgInput(10000)).toBe("10");
    expect(gramsToKgInput(null)).toBe("");
    expect(mmToCmInput(305)).toBe("30,5");
    expect(mmToCmInput(1000)).toBe("100");
    expect(formatWeight(250)).toBe("250 g");
    expect(formatWeight(1500)).toBe("1,5 kg");
    expect(formatWeight(null)).toBe("—");
    expect(formatDimensions({ lengthMm: 300, widthMm: 200, heightMm: 105 })).toBe("30 × 20 × 10,5 cm");
    expect(formatDimensions({ lengthMm: null, widthMm: 1, heightMm: 1 })).toBe("—");
    expect(formatVolume(1500)).toBe("1.500 cm³");
    expect(formatVolume(2_500_000)).toBe("2,500 m³");
    expect(formatVolume(null)).toBe("—");
  });
});
