import { describe, expect, it } from "vitest";
import { alertDays } from "./LedgerReportsSection";
import { exportFileSchema, ledgerExportInput } from "@shared/ledger";
import { cashReportInput } from "@shared/pos";

describe("§31 financial reports (web)", () => {
  it("accepts alert thresholds of 1–365 whole days only", () => {
    expect(alertDays("7")).toBe(7);
    expect(alertDays(" 365 ")).toBe(365);
    for (const bad of ["0", "366", "-1", "2.5", "abc", ""]) expect(alertDays(bad)).toBeNull();
  });
  it("only accepts the API's file names and a month or a full date range", () => {
    const ok = { rows: 1, csv: "﻿a" };
    expect(exportFileSchema("razao-recebimentos").safeParse({ ...ok, filename: "razao-recebimentos-2026-11.csv" }).success).toBe(true);
    expect(exportFileSchema("liquidacoes").safeParse({ ...ok, filename: "liquidacoes-2026-11-01_a_2026-11-30.csv" }).success).toBe(true);
    expect(exportFileSchema("caixa").safeParse({ ...ok, filename: "../caixa-2026-11.csv" }).success).toBe(false);
    expect(exportFileSchema("caixa").safeParse({ ...ok, filename: "caixa-2026-11.csv.exe" }).success).toBe(false);
    expect(ledgerExportInput.safeParse({ month: "2026-11" }).success).toBe(true);
    expect(ledgerExportInput.safeParse({ from: "2026-11-01", to: "2026-11-30" }).success).toBe(true);
    expect(ledgerExportInput.safeParse({ month: "2026-11", from: "2026-11-01", to: "2026-11-30" }).success).toBe(false);
    expect(ledgerExportInput.safeParse({ from: "2026-11-01" }).success).toBe(false);
    expect(cashReportInput.safeParse({ from: "2026-11-01", to: "2026-11-30", operatorUserId: "x" }).success).toBe(false);
    expect(cashReportInput.parse({ from: "2026-11-01", to: "2026-11-30" })).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });
});
