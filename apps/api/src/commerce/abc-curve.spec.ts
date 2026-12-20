import { classifyAbc } from "./abc-curve";

const classes = (items: Array<{ key: string; value: number }>, t?: { aPct: number; bPct: number }) =>
  classifyAbc(items, t).rows.map((r) => [r.item.key, r.abcClass, r.rank]);

describe("classifyAbc", () => {
  it("applies 80/15/5 with the boundary-crossing item kept in the previous class", () => {
    expect(
      classes([
        { key: "c", value: 5 },
        { key: "a", value: 70 },
        { key: "b", value: 15 },
        { key: "d", value: 10 },
      ]),
    ).toEqual([
      ["a", "A", 1], // before 0%
      ["b", "A", 2], // before 70% → crosses 80% but stays A
      ["d", "B", 3], // before 85%
      ["c", "C", 4], // before 95%
    ]);
  });

  it("orders ties deterministically by key and reports shares", () => {
    const result = classifyAbc([
      { key: "z", value: 50 },
      { key: "m", value: 50 },
    ]);
    expect(result.total).toBe(100);
    expect(result.rows.map((r) => [r.item.key, r.sharePct, r.cumulativePct, r.abcClass])).toEqual([
      ["m", 50, 50, "A"],
      ["z", 50, 100, "A"],
    ]);
  });

  it("excludes zero, negative and non-finite values from the total without a class", () => {
    const result = classifyAbc([
      { key: "loss", value: -30 },
      { key: "zero", value: 0 },
      { key: "nan", value: Number.NaN },
      { key: "ok", value: 10 },
    ]);
    expect(result.total).toBe(10);
    expect(result.rows.map((r) => [r.item.key, r.abcClass, r.rank])).toEqual([
      ["ok", "A", 1],
      ["loss", null, null],
      ["nan", null, null],
      ["zero", null, null],
    ]);
  });

  it("returns empty rows for empty input and supports custom thresholds", () => {
    expect(classifyAbc([]).rows).toEqual([]);
    expect(
      classes(
        [
          { key: "a", value: 60 },
          { key: "b", value: 30 },
          { key: "c", value: 10 },
        ],
        { aPct: 50, bPct: 70 },
      ),
    ).toEqual([
      ["a", "A", 1],
      ["b", "B", 2],
      ["c", "C", 3],
    ]);
  });

  it("rejects inconsistent thresholds", () => {
    expect(() => classifyAbc([], { aPct: 90, bPct: 80 })).toThrow(RangeError);
    expect(() => classifyAbc([], { aPct: 0, bPct: 80 })).toThrow(RangeError);
    expect(() => classifyAbc([], { aPct: 80, bPct: 100 })).toThrow(RangeError);
  });
});
