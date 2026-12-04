import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatDuration, localDayToIso, outboxStatusLabels } from "./OutboxHealthSection";

const source = readFileSync(new URL("./OutboxHealthSection.tsx", import.meta.url), "utf8");

describe("OutboxHealthSection (ECOM-21)", () => {
  it("formats durations and converts local days to instants", () => {
    expect(formatDuration(null)).toBe("Nenhum evento aguardando");
    expect(formatDuration(30_000)).toBe("menos de 1 min");
    expect(formatDuration(30 * 60_000)).toBe("30 min");
    expect(formatDuration(125 * 60_000)).toBe("2 h 5 min");
    expect(formatDuration(72 * 3_600_000)).toBe("3 dias");
    expect(localDayToIso("2026-12-01")).toBe(new Date(2026, 11, 1).toISOString());
    expect(localDayToIso("2026-12-01", true)).toBe(new Date(2026, 11, 2).toISOString());
    expect(localDayToIso("ontem")).toBeUndefined();
  });

  it("labels every filter, including derived conditions", () => {
    expect(Object.keys(outboxStatusLabels)).toEqual(["PENDING", "RETRY", "PROCESSING", "PROCESSED", "FAILED", "STALLED", "DELAYED"]);
  });

  it("is read-only and never sends identity or reads payloads", () => {
    expect(source).toContain("trpc.operations.tenantOutbox.useQuery(");
    for (const forbidden of ["useMutation", "replay", "orgId", "payload", "idempotencyKey", "dangerouslySetInnerHTML"]) {
      expect(source).not.toContain(forbidden);
    }
  });
});
