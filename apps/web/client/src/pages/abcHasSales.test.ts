import { describe, expect, it } from "vitest";
import { abcHasSales } from "./CommercePages";

describe("abcHasSales (ECOM-15)", () => {
  const bucket = { name: "x", orders: 1, quantity: 1, revenueCents: 100, marginCents: 10, value: 100 };
  it("treats unclassified and legacy-only months as months with sales", () => {
    expect(abcHasSales({ rows: [], unidentified: null, legacyUnclassified: null })).toBe(false);
    expect(abcHasSales({ rows: [], unidentified: bucket, legacyUnclassified: null })).toBe(true);
    // All sales are older than the category snapshot and kept apart ("separate").
    expect(abcHasSales({ rows: [], unidentified: null, legacyUnclassified: bucket })).toBe(true);
  });
});
