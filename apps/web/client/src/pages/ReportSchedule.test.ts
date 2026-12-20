import { describe, expect, it } from "vitest";
import { deliverySummary, scheduleDescription, toScheduleInput } from "./ReportScheduleSection";
import { reportScheduleInput } from "@shared/ledger";

const id = "6c7d8e9f-0a1b-4c2d-8e3f-4a5b6c7d8e9f";
const base = { enabled: true, frequency: "WEEKLY" as const, hourLocal: 8, weekday: 1, monthDay: 15, includeSummary: true, includeAlerts: true, includeDiagnostics: true, skipWhenEmpty: false };

describe("§32 automatic financial report (web)", () => {
  it("describes when the report runs and which period it covers", () => {
    expect(scheduleDescription({ frequency: "DAILY", hourLocal: 7, weekday: null, monthDay: null })).toBe("Todo dia às 07:00, com o dia anterior");
    expect(scheduleDescription({ frequency: "WEEKLY", hourLocal: 8, weekday: 1, monthDay: null })).toBe("Toda segunda-feira às 08:00, com os 7 dias anteriores");
    expect(scheduleDescription({ frequency: "MONTHLY", hourLocal: 6, weekday: null, monthDay: 2 })).toBe("Todo dia 2 às 06:00, com o mês anterior");
  });
  it("sends only the fields of the chosen frequency and drops recipients with no channel", () => {
    const input = toScheduleInput({ ...base, recipients: [{ userId: id, inApp: true, email: false, immediateAlerts: false }, { userId: "7c7d8e9f-0a1b-4c2d-8e3f-4a5b6c7d8e9f", inApp: false, email: false, immediateAlerts: false }] });
    expect(input).toMatchObject({ weekday: 1, recipients: [{ userId: id }] });
    expect(input).not.toHaveProperty("monthDay");
    expect(toScheduleInput({ ...base, frequency: "DAILY", recipients: [] })).not.toHaveProperty("weekday");
    expect(toScheduleInput({ ...base, frequency: "MONTHLY", recipients: [] })).toMatchObject({ monthDay: 15 });
    expect(reportScheduleInput.safeParse(input).success).toBe(true);
    expect(reportScheduleInput.safeParse({ ...input, weekday: undefined }).success).toBe(false);
    expect(reportScheduleInput.safeParse({ ...input, hourLocal: 24 }).success).toBe(false);
    expect(reportScheduleInput.safeParse({ ...input, recipients: [{ userId: "x", inApp: true, email: false, immediateAlerts: false }] }).success).toBe(false);
  });
  it("summarizes deliveries, making the disabled e-mail explicit", () => {
    expect(deliverySummary({ "IN_APP:SENT": 3, "EMAIL:EMAIL_DISABLED": 1, "IN_APP:NOT_ELIGIBLE": 1 })).toBe("3 no app · 1 e-mail desligado · 1 sem permissão");
    expect(deliverySummary({})).toBe("");
  });
});
