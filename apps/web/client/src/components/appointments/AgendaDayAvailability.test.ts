import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { availabilityRangeLabel, availabilityStatusLabel, availabilityTimeline, plannedDuration, type DayAvailability } from "./AgendaDayAvailability";

const range = (start: string, end: string) => ({ startsAt: "2026-12-14T" + start + ":00.000Z", endsAt: "2026-12-14T" + end + ":00.000Z" });
const data: DayAvailability = {
  personId:"p1",date:"2026-12-14",timezone:"America/Sao_Paulo",from:"2026-12-14T03:00:00.000Z",toExclusive:"2026-12-15T03:00:00.000Z",status:"READY",
  metrics:{plannedMinutes:120,unavailableMinutes:30,effectiveMinutes:90,bookedMinutes:30,freeMinutes:60,bookedOutsideCapacityMinutes:0,occupancyPct:33.33},
  working:[range("11:00","13:00")],free:[range("12:00","13:00")],booked:[range("11:00","11:30")],unavailable:[range("11:30","12:00")],pauses:[],bookedOutsideCapacity:[],
};
describe("Agenda V2 official availability UI", () => {
  it("sorts authoritative intervals without inventing slots or double-counting working spans", () => {
    expect(availabilityTimeline(data).map(item=>item.label)).toEqual(["Reservado","Indisponível","Livre na jornada"]);
    expect(availabilityTimeline({...data,status:"UNCONFIGURED",metrics:null})).toEqual([]);
    expect(availabilityStatusLabel("UNCONFIGURED")).toContain("não configurada");
  });
  it("formats organization-local times, including the next day and ambiguous wall time", () => {
    expect(availabilityRangeLabel(range("11:00","11:30"),data.date,data.timezone)).toBe("08:00 – 08:30");
    expect(availabilityRangeLabel({startsAt:"2026-12-15T02:00:00Z",endsAt:"2026-12-15T03:00:00Z"},data.date,data.timezone)).toBe("23:00 – 15/12 00:00");
    expect(availabilityRangeLabel({startsAt:"2026-11-01T05:30:00Z",endsAt:"2026-11-01T06:30:00Z"},"2026-11-01","America/New_York")).toBe("01:30 (UTC-04:00) – 01:30 (UTC-05:00)");
    expect(plannedDuration(390)).toBe("6 h 30 min");
    expect(plannedDuration(0)).toBe("0 min");
    expect(plannedDuration(0.5)).toBe("30 s");
  });
  it("keeps the existing gates, daily scope, refresh and authoritative response checks", () => {
    const page = readFileSync(new URL("../../pages/AppointmentsPage.tsx", import.meta.url),"utf8");
    const panel = readFileSync(new URL("./AgendaDayAvailability.tsx", import.meta.url),"utf8");
    expect(page).toContain('agendaView === "day"');
    expect(page).toContain("isAuthenticated && showTeamPanel && canReadTeamSummary && localeReady");
    expect(page).toContain("utils.people.agendaAvailability.invalidate()");
    expect(page).toContain("trpc.people.agendaAvailability.useQuery");
    expect(panel).toContain("data?.date === day && data.personId === responsibleId");
    expect(panel).toContain("metrics.occupancyPct === null");
    expect(panel).toContain("Não é garantia de reserva");
  });
});
