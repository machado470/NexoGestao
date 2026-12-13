import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agendaAvailabilityLabel, presentAgendaCapacity } from "./AgendaTeamCapacity";

const person = { personId: "p1", name: "Pessoa", status: "ACTIVE" };
describe("Agenda V2-03 official capacity", () => {
  it("presents the authoritative percentage, including values above 100", () => {
    expect(presentAgendaCapacity({...person, todayAppointmentsCount: 6, dailyAppointmentCapacity: 5, appointmentCapacityUsagePct: 120})).toEqual({countLabel:"6",limitLabel:"5",usageLabel:"120%",usageValue:120});
  });
  it("does not synthesize a percentage when the official value is missing", () => {
    expect(presentAgendaCapacity({...person, todayAppointmentsCount: 2, dailyAppointmentCapacity: 4}).usageValue).toBeNull();
    expect(presentAgendaCapacity({...person, todayAppointmentsCount: 0, dailyAppointmentCapacity: null, appointmentCapacityUsagePct: 0}).usageLabel).toBe("Indisponível");
    expect(presentAgendaCapacity({...person, todayAppointmentsCount: 0, dailyAppointmentCapacity: 4, appointmentCapacityUsagePct: 0}).usageLabel).toBe("0%");
  });
  it("does not translate absence of an exception as free time", () => {
    expect(agendaAvailabilityLabel("AVAILABLE")).toBe("Sem impedimento registrado agora");
    expect(agendaAvailabilityLabel("UNAVAILABLE_NOW")).toBe("Indisponível agora");
    expect(agendaAvailabilityLabel(undefined)).toBe("Disponibilidade não informada");
  });
  it("keeps commercial and role gates, hides contextual customer routes, refreshes after writes", () => {
    const source = readFileSync(new URL("../../pages/AppointmentsPage.tsx", import.meta.url), "utf8");
    expect(source).toContain('useModuleAvailable("gestao_equipe")');
    expect(source).toContain('can(role, "people:manage")');
    expect(source).toContain("enabled: isAuthenticated && showTeamPanel && canReadTeamSummary");
    expect(source).toContain("premiumSkin && !routeCustomerId && !routeAppointmentId");
    expect(source.match(/refreshTeamSummary\(\);/g)).toHaveLength(3);
    expect(source).toContain("utils.people.operationalSummary.invalidate()");
  });
});
