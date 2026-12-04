import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient", () => ({ nexoFetch: vi.fn() }));
import { nexoFetch } from "../_core/nexoClient";
import { ledgerRouter } from "./ledger";
import { can, type Role } from "../../client/src/lib/rbac";
import { canVisitMobileRoute } from "../../client/src/lib/mobile-navigation";

const fetch = vi.mocked(nexoFetch);
const context = (role: string) => ({ user: { token: "local-audit-token", validated: true, role }, req: { headers: {}, cookies: {} }, res: {} }) as any;
const id = "6c7d8e9f-0a1b-4c2d-8e3f-4a5b6c7d8e9f";
beforeEach(() => fetch.mockReset());

describe("financial receipts ledger boundary (ADR 0005 phase 2)", () => {
  it.each([["ADMIN", true], ["MANAGER", true], ["STAFF", false], ["VIEWER", false]] as const)("aligns access for %s", async (role, allowed) => {
    expect(canVisitMobileRoute(role as Role, "/financial-ledger")).toBe(can(role as Role, "finance:read"));
    fetch.mockResolvedValue({ kpiSource: "LEGACY", switchedAt: null, switchedByUserId: null, reconciliationSnapshot: null });
    const call = ledgerRouter.createCaller(context(role)).kpiSource();
    if (allowed) await expect(call).resolves.toMatchObject({ kpiSource: "LEGACY" });
    else await expect(call).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets only ADMIN switch the KPI source and validates the reconciliation contract", async () => {
    await expect(ledgerRouter.createCaller(context("MANAGER")).switchKpiSource({ target: "LEDGER" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const admin = ledgerRouter.createCaller(context("ADMIN"));
    fetch.mockResolvedValue({ kpiSource: "LEDGER", switchedAt: "2026-12-01T12:00:00Z", switchedByUserId: "u1", reconciliationSnapshot: {} });
    await admin.switchKpiSource({ target: "LEDGER" });
    expect(fetch.mock.calls[0][1]).toBe("/finance/ledger/kpi-source");
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ target: "LEDGER" });
    const pair = { receivedCents: 100, refundedCents: 0 };
    const recon = { status: "DIVERGED", scope: { month: null }, generatedAt: "x", totals: { CHARGES: { legacy: pair, ledger: pair, matches: true }, POS: { legacy: pair, ledger: { receivedCents: 0, refundedCents: 0 }, matches: false } }, checks: [{ check: "POS_PAYMENT_WITHOUT_ENTRY", count: 1, sample: [id] }], byCurrency: [], policy: "p" };
    fetch.mockResolvedValue(recon);
    expect((await admin.reconciliation({ month: "2026-12" })).status).toBe("DIVERGED");
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/reconciliation?month=2026-12");
    // §29: a comparação por forma de pagamento e moeda chega à tela (antes era descartada pelo schema).
    const byMethod = [{ origin: "POS", method: "CARD", legacy: pair, ledger: { receivedCents: 0, refundedCents: 0 }, matches: false }];
    const byCurrencyCompare = [{ currency: "BRL", legacy: pair, ledger: pair, matches: true }];
    fetch.mockResolvedValue({ ...recon, byMethod, byCurrencyCompare });
    expect(await admin.reconciliation({})).toMatchObject({ byMethod, byCurrencyCompare });
    fetch.mockResolvedValue(recon);
    expect(await admin.reconciliation({})).toMatchObject({ byMethod: [], byCurrencyCompare: [] });
    fetch.mockResolvedValue({ ...recon, status: "PARTIAL" });
    await expect(admin.reconciliation({})).rejects.toThrow();
    await expect(admin.reconciliation({ month: "2026-13" })).rejects.toThrow();
  });

  it("forwards settlements with validated values and never an orgId", async () => {
    const manager = ledgerRouter.createCaller(context("MANAGER"));
    fetch.mockResolvedValue({ id, origin: "POS", sourceType: "POS_PAYMENT", method: "PIX", amountCents: 2000, currency: "BRL", occurredAt: "x", settlements: [{ id, status: "ACTIVE", grossCents: 2000, feeCents: 50, netCents: 1950, settledAt: "x", reference: null, voidedAt: null, voidReason: null }] });
    await manager.settle({ entryId: id, entryKey: "st-12345678", feeCents: 50, settledAt: "2026-12-01T12:00:00.000Z", reference: " EXTRATO " });
    expect(fetch.mock.calls[0][1]).toBe(`/finance/ledger/entries/${id}/settlements`);
    expect(JSON.parse(fetch.mock.calls[0][2]!.body as string)).toEqual({ entryKey: "st-12345678", feeCents: 50, settledAt: "2026-12-01T12:00:00.000Z", reference: "EXTRATO" });
    await expect(manager.settle({ entryId: id, entryKey: "st-12345678", feeCents: -1, settledAt: "2026-12-01T12:00:00.000Z" })).rejects.toThrow();
    await expect(manager.voidSettlement({ settlementId: id, reason: "x" })).rejects.toThrow();
    fetch.mockResolvedValue({ items: [], total: 0, page: 1, pages: 1 });
    await manager.entries({ month: "2026-12", settlement: "PENDING", page: 1 });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/entries?month=2026-12&settlement=PENDING&page=1");
  });

  it("§30: monitor is readable by ADMIN/MANAGER, the manual check is ADMIN-only, and the contract is closed", async () => {
    const monitor = {
      state: "RECORDING_DISABLED", checkedAt: "2026-12-02T12:00:00.000Z", kpiSource: "LEDGER",
      recording: { active: false, missing: [], disabled: ["Payment_ledger_record"], checked: 8 },
      reconciliation: { status: "MATCHED", issues: [] },
      signals: { total: 1, byKind: { RECORDING_REJECTED: 1, IMMUTABLE_VIOLATION: 0, PARALLEL_DIVERGENCE: 0 }, lastAt: "2026-12-02T11:59:00.000Z", scope: "this API instance since its start" },
      lastAlert: { action: "LEDGER_MONITOR_ALERT", state: "RECORDING_DISABLED", at: "2026-12-02T12:00:00.000Z" },
      policy: "p",
    };
    fetch.mockResolvedValue(monitor);
    await expect(ledgerRouter.createCaller(context("STAFF")).monitor()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(ledgerRouter.createCaller(context("MANAGER")).monitor()).resolves.toMatchObject({ state: "RECORDING_DISABLED" });
    expect(fetch.mock.calls[0][1]).toBe("/finance/ledger/monitor");
    await expect(ledgerRouter.createCaller(context("MANAGER")).runMonitor()).rejects.toMatchObject({ code: "FORBIDDEN" });
    fetch.mockResolvedValue({ ...monitor, changed: true });
    await expect(ledgerRouter.createCaller(context("ADMIN")).runMonitor()).resolves.toMatchObject({ changed: true });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/monitor/check");
    expect(fetch.mock.calls.at(-1)![2]).toMatchObject({ method: "POST" });
    fetch.mockResolvedValue({ ...monitor, state: "SWITCHED" });
    await expect(ledgerRouter.createCaller(context("ADMIN")).monitor()).rejects.toThrow();
  });

  it("§31: exports and alerts — role gates, query forwarding and closed contracts", async () => {
    await expect(ledgerRouter.createCaller(context("STAFF")).exportEntries({ month: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(ledgerRouter.createCaller(context("VIEWER")).alerts()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const manager = ledgerRouter.createCaller(context("MANAGER"));
    fetch.mockResolvedValue({ filename: "razao-recebimentos-2026-11.csv", rows: 2, csv: "\ufeffData;Valor\r\n" });
    await expect(manager.exportEntries({ month: "2026-11", origin: "POS" })).resolves.toMatchObject({ rows: 2 });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/exports/entries?month=2026-11&origin=POS");
    fetch.mockResolvedValue({ filename: "liquidacoes-2026-11-01_a_2026-11-30.csv", rows: 0, csv: "" });
    await manager.exportSettlements({ from: "2026-11-01", to: "2026-11-30", origin: "POS" });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/exports/settlements?from=2026-11-01&to=2026-11-30");
    fetch.mockResolvedValue({ filename: "../../etc/passwd", rows: 0, csv: "" });
    await expect(manager.exportEntries({ month: "2026-11" })).rejects.toThrow();
    await expect(manager.exportEntries({ month: "2026-11", from: "2026-11-01", to: "2026-11-30" })).rejects.toThrow();
    const alerts = {
      generatedAt: "2026-12-02T12:00:00.000Z",
      settings: { settlementOverdueDays: 7, pendingRefundDays: 3, configured: false, updatedAt: null },
      overdueSettlements: { count: 1, byCurrency: [{ currency: "BRL", count: 1, amountCents: 1000 }], oldestAt: "2026-11-20T12:00:00.000Z", items: [{ entryId: id, origin: "POS", method: "CARD", amountCents: 1000, currency: "BRL", occurredAt: "2026-11-20T12:00:00.000Z", ageDays: 12 }] },
      pendingRefunds: { count: 0, byCurrency: [], oldestAt: null, items: [] },
    };
    fetch.mockResolvedValue(alerts);
    await expect(manager.alerts()).resolves.toMatchObject({ overdueSettlements: { count: 1 } });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/alerts");
    await expect(manager.updateAlertSettings({ settlementOverdueDays: 10, pendingRefundDays: 5 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const admin = ledgerRouter.createCaller(context("ADMIN"));
    await expect(admin.updateAlertSettings({ settlementOverdueDays: 0, pendingRefundDays: 5 })).rejects.toThrow();
    await admin.updateAlertSettings({ settlementOverdueDays: 10, pendingRefundDays: 5 });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/alerts/settings");
    expect(JSON.parse(fetch.mock.calls.at(-1)![2]!.body as string)).toEqual({ settlementOverdueDays: 10, pendingRefundDays: 5 });
  });

  it("§32: report schedule — ADMIN edits, MANAGER reads/previews, STAFF blocked, contracts closed", async () => {
    await expect(ledgerRouter.createCaller(context("STAFF")).reportSchedule()).rejects.toMatchObject({ code: "FORBIDDEN" });
    const sched = {
      configured: true, enabled: true, frequency: "WEEKLY", hourLocal: 8, weekday: 1, monthDay: null, includeSummary: true, includeAlerts: true, includeDiagnostics: true,
      skipWhenEmpty: false, activeSince: "2026-12-02T12:00:00.000Z", updatedAt: "2026-12-02T12:00:00.000Z", timeZone: "America/Sao_Paulo", nextDueAt: "2026-12-07T11:00:00.000Z",
      recipients: [{ userId: id, inApp: true, email: true, immediateAlerts: true, eligible: true }], options: [{ userId: id, role: "ADMIN", name: null }], emailDelivery: "DISABLED",
    };
    fetch.mockResolvedValue(sched);
    const manager = ledgerRouter.createCaller(context("MANAGER"));
    await expect(manager.reportSchedule()).resolves.toMatchObject({ emailDelivery: "DISABLED" });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/report-schedule");
    const input = { enabled: true, frequency: "WEEKLY" as const, hourLocal: 8, weekday: 1, includeSummary: true, includeAlerts: true, includeDiagnostics: true, skipWhenEmpty: false, recipients: [{ userId: id, inApp: true, email: true, immediateAlerts: true }] };
    await expect(manager.updateReportSchedule(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const admin = ledgerRouter.createCaller(context("ADMIN"));
    await admin.updateReportSchedule(input);
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/report-schedule");
    expect(fetch.mock.calls.at(-1)![2]).toMatchObject({ method: "PUT" });
    expect(JSON.parse(fetch.mock.calls.at(-1)![2]!.body as string)).toEqual(input);
    await expect(admin.updateReportSchedule({ ...input, weekday: undefined })).rejects.toThrow();
    fetch.mockResolvedValue({ ...sched, emailDelivery: "SENDING" });
    await expect(manager.reportSchedule()).rejects.toThrow();
    fetch.mockResolvedValue({ content: { kind: "WEEKLY", periodKey: "WEEKLY:2026-11-23", label: "23/11/2026 a 29/11/2026", attention: false, empty: false }, notification: { title: "t", message: "m", severity: "INFO" } });
    await expect(manager.previewReport()).resolves.toMatchObject({ notification: { title: "t" } });
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/report-schedule/preview");
    fetch.mockResolvedValue({ runs: [{ id, periodKey: "WEEKLY:2026-11-23", kind: "WEEKLY", label: "x", createdAt: "x", attention: true, title: "t", deliveries: { "IN_APP:SENT": 2 }, outbox: { status: "PROCESSED", attempts: 2 } }], pending: [] });
    await expect(manager.reportRuns()).resolves.toMatchObject({ runs: [{ outbox: { attempts: 2 } }] });
  });

  it("§33: summary accepts a month whose fees are only a void reversal, and older APIs without the new fields", async () => {
    const row = {
      origin: "CHARGES", currency: "BRL", grossSalesCents: 0, receivedCents: 0, refundedCents: 0, netReceiptsCents: 0,
      feesCents: -250, netAfterFeesCents: 250, settledNetCents: -9750, settlementsCount: 0, pendingSettlementCents: 0, pendingSettlementCount: 0,
      settlementFeesCents: 0, voidedFeesCents: 250, voidedSettlementsCount: 1,
    };
    fetch.mockResolvedValue({ scope: { month: "2026-12" }, kpiSource: "LEDGER", feesBasis: "SETTLEMENT_DATE_WITH_VOID_REVERSAL", rows: [row], definitions: {} });
    const summary = await ledgerRouter.createCaller(context("MANAGER")).summary({ month: "2026-12" });
    expect(summary.rows[0]).toMatchObject({ feesCents: -250, voidedFeesCents: 250 });
    const { settlementFeesCents, voidedFeesCents, voidedSettlementsCount, ...legacy } = row;
    void settlementFeesCents; void voidedFeesCents; void voidedSettlementsCount;
    fetch.mockResolvedValue({ scope: { month: null }, kpiSource: "LEGACY", rows: [{ ...legacy, feesCents: 10, settledNetCents: 90 }], definitions: {} });
    await expect(ledgerRouter.createCaller(context("ADMIN")).summary({})).resolves.toMatchObject({ rows: [{ feesCents: 10 }] });
    fetch.mockResolvedValue({ scope: { month: null }, kpiSource: "LEGACY", feesBasis: "OTHER", rows: [], definitions: {} });
    await expect(ledgerRouter.createCaller(context("ADMIN")).summary({})).rejects.toThrow();
    await expect(ledgerRouter.createCaller(context("STAFF")).summary({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("§36: disputes and full refunds in the alerts (informative), retroactive changes report gated and validated", async () => {
    const base = {
      generatedAt: "2026-12-02T12:00:00.000Z",
      settings: { settlementOverdueDays: 7, pendingRefundDays: 3, configured: false, updatedAt: null },
      overdueSettlements: { count: 1, fullyRefundedCount: 1, byCurrency: [{ currency: "BRL", count: 1, amountCents: 3000 }], oldestAt: "2026-11-03T12:00:00.000Z",
        items: [{ entryId: id, origin: "CHARGES", method: "TRANSFER", amountCents: 3000, currency: "BRL", occurredAt: "2026-11-03T12:00:00.000Z", ageDays: 29, refundedCents: 3000, fullyRefunded: true }] },
      pendingRefunds: { count: 0, byCurrency: [], oldestAt: null, items: [] },
      openDisputes: { count: 1, byCurrency: [{ currency: "BRL", count: 1, amountCents: 1500 }], accountingEffect: false,
        items: [{ id, chargeId: id, status: "needs_response", statusLabel: "aguardando resposta", reason: "fraudulent", amountCents: 1500, currency: "BRL", openedAt: "2026-12-01T12:00:00.000Z" }] },
    };
    const manager = ledgerRouter.createCaller(context("MANAGER"));
    fetch.mockResolvedValue(base);
    await expect(manager.alerts()).resolves.toMatchObject({ openDisputes: { count: 1 }, overdueSettlements: { fullyRefundedCount: 1 } });
    // A dispute marked with an accounting effect breaks the contract (the API never sends it).
    fetch.mockResolvedValue({ ...base, openDisputes: { ...base.openDisputes, accountingEffect: true } });
    await expect(manager.alerts()).rejects.toThrow();
    // Older APIs without the §36 fields still parse.
    const { openDisputes: _d, ...older } = base;
    fetch.mockResolvedValue({ ...older, overdueSettlements: { ...older.overdueSettlements, fullyRefundedCount: undefined, items: [{ ...older.overdueSettlements.items[0], refundedCents: undefined, fullyRefunded: undefined }] } });
    await expect(manager.alerts()).resolves.toMatchObject({ overdueSettlements: { count: 1 } });

    await expect(ledgerRouter.createCaller(context("STAFF")).retroactiveChanges({ month: "2026-12" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(manager.retroactiveChanges({ month: "2026-13" })).rejects.toThrow();
    const report = { month: "2026-12", timezone: "America/Sao_Paulo", basis: "x", count: 2, truncated: false,
      byAffectedMonth: [{ month: "*", count: 1 }, { month: "2026-11", count: 1 }],
      items: [
        { kind: "SETTLEMENT", id, recordedAt: "2026-12-02T12:00:00.000Z", affectedMonth: "2026-11", amountCents: 40, currency: "BRL", detail: "Taxa de liquidação" },
        { kind: "TIMEZONE_CHANGED", id, recordedAt: "2026-12-02T12:00:00.000Z", affectedMonth: "*", amountCents: null, currency: null, detail: "Fuso alterado" },
      ] };
    fetch.mockResolvedValue(report);
    await expect(manager.retroactiveChanges({ month: "2026-12" })).resolves.toEqual(report);
    expect(fetch.mock.calls.at(-1)![1]).toBe("/finance/ledger/retroactive-changes?month=2026-12");
    fetch.mockResolvedValue({ ...report, items: [{ ...report.items[0], kind: "UNKNOWN" }] });
    await expect(manager.retroactiveChanges({ month: "2026-12" })).rejects.toThrow();
  });
});
