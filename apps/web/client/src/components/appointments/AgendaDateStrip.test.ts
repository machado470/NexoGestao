import { describe, expect, it } from "vitest";
import { agendaWeek, shiftAgendaDay, agendaPeriod, agendaMonth, shiftAgendaMonth } from "./AgendaDateStrip";
import { readFileSync } from "node:fs";

describe("Agenda Premium V1", () => {
  it("uses seven civil dates and crosses month boundaries", () => {
    const week = agendaWeek("2026-12-31", "America/Sao_Paulo");
    expect(week.map(day => day.date)).toEqual([
      "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03",
    ]);
  });
  it("navigates across DST without adding fixed hours", () => {
    expect(shiftAgendaDay("2026-03-07", 2, "America/New_York")).toBe("2026-03-09");
    expect(shiftAgendaDay("2026-11-02", -7, "America/New_York")).toBe("2026-10-26");
  });
  it("rejects invalid civil dates", () => {
    expect(agendaWeek("2026-02-30", "America/Sao_Paulo")).toEqual([]);
    expect(shiftAgendaDay("", 7)).toBeNull();
  });
  it("keeps official daily counts, the legacy branch and existing mutation safeguards", () => {
    const source = readFileSync(new URL("../../pages/AppointmentsPage.tsx", import.meta.url), "utf8");
    expect(source).toContain("organizationDayRange(today, timezone)");
    expect(source).toContain("metric.query.data.meta.total");
    expect(source).toContain("enabled: premiumSkin && isAuthenticated && localeReady");
    expect(source).toContain("expectedUpdatedAt: appointment?.updatedAt");
    expect(source).toContain("useMobileDetailNavigation(premiumSkin ? null : routeAppointmentId)");
    expect(source).toContain("<DetailModal");
    expect(source).toContain("<AgendaDateStrip");
    expect(source).toContain("utils.appointments.page.invalidate()");
  });
  it("reuses FullCalendar and keeps the monthly mobile view and detail window", () => {
    const source = readFileSync(new URL("../../pages/CalendarPage.tsx", import.meta.url), "utf8");
    expect(source).toContain("<FullCalendar");
    expect(source).toContain('premiumSkin && viewMode === "dayGridMonth"');
    expect(source).toContain("datesSet={onDatesSet}");
    expect(source).toContain("initialDate={initialDay}");
    expect(source).toContain("<DetailModal");
    expect(source).toContain("canReadTeamSummary");
  });
});

describe("Agenda V2 — integrated civil periods", () => {
  it("uses the complete week across month and year boundaries", () => {
    expect(agendaPeriod("2026-12-31", "week", "America/Sao_Paulo")).toEqual({firstDay:"2026-12-28",lastDay:"2027-01-03",from:"2026-12-28T03:00:00.000Z",to:"2027-01-04T02:59:59.999Z"});
  });
  it("uses civil month boundaries and renders adjacent days", () => {
    expect(agendaPeriod("2026-12-13","month","America/Sao_Paulo")).toMatchObject({firstDay:"2026-12-01",lastDay:"2026-12-31"});
    const days = agendaMonth("2026-12-13","America/Sao_Paulo");
    expect(days).toHaveLength(35);
    expect(days[0].date).toBe("2026-11-30");
    expect(days.filter(day => day.inMonth)).toHaveLength(31);
    expect(shiftAgendaMonth("2026-01-31",1,"America/Sao_Paulo")).toBe("2026-02-28");
  });
  it("respects DST and rejects invalid civil dates", () => {
    expect(agendaPeriod("2026-03-08","day","America/New_York")).toMatchObject({from:"2026-03-08T05:00:00.000Z",to:"2026-03-09T03:59:59.999Z"});
    expect(agendaPeriod("2026-02-30","month","America/Sao_Paulo")).toBeNull();
    expect(agendaMonth("2026-02-30")).toEqual([]);
  });
  it("wires server range, daily metrics and the original calendar fallback", () => {
    const source = readFileSync(new URL("../../pages/AppointmentsPage.tsx", import.meta.url), "utf8");
    expect(source).toContain("from: selectedPeriod?.from");
    expect(source).toContain("to: selectedPeriod?.to");
    expect(source).toContain("onSelect={selectAgendaDay}");
    expect(source).toContain("selectAgendaDay(today)");
    expect(source).toContain('navigate(dateFilter ? `/calendar?date=');
  });
});
