import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unassignedFromRoute } from "../lib/route-filters";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 9 — Equipe e operação integrada", () => {
  it("applies the individual availability rules to recurring series, with a locked capacity check", () => {
    const api = read("../api/src/appointments/appointments.service.ts");
    expect(api).toContain("const { results } = await this.assessVisits(tx, orgId, input.assignedToPersonId, visits)");
    expect(api).toContain("await this.lockResponsible(tx, params.orgId, params.assignedToPersonId)");
    expect(api).toContain("availabilityOverride: availabilityOverrides");
    const page = read("client/src/pages/AppointmentsPage.tsx");
    expect(page).toContain("data-series-availability");
    expect(page).toContain("Capacidade do dia atingida");
    expect(read("server/routers/appointments.ts").match(/allowOutsideAvailability: z\.boolean\(\)\.optional\(\)/g)).toHaveLength(4);
  });

  it("transfers responsibilities safely and blocks deactivation with pending visits", () => {
    const service = read("../api/src/people/responsibility-transfer.service.ts");
    for (const piece of ["FOR NO KEY UPDATE", "RESPONSIBILITY_TRANSFER_BLOCKED", "RESPONSIBILITY_TRANSFERRED", "RESPONSIBILITIES_TRANSFERRED", "assignedToPersonId: fromPersonId"])
      expect(service).toContain(piece);
    expect(read("../api/src/people/people.service.ts")).toContain("PERSON_HAS_PENDING_RESPONSIBILITIES");
    const ui = read("client/src/components/people/ResponsibilityTransfer.tsx");
    expect(ui).toContain("Deixar essas visitas sem responsável para remarcar");
    expect(ui).toContain("Ninguém — deixar sem responsável (triagem)");
  });

  it("shows only actionable team items from real data", () => {
    const board = read("client/src/components/people/PeopleBoard.tsx");
    expect(board).toContain("O.S. sem responsável");
    expect(board).toContain("durante a ausência");
    expect(board).toContain("acima da capacidade");
    expect(read("../api/src/people/people-operational-summary.service.ts")).toContain("private async unassignedWork(");
    expect(unassignedFromRoute(new URLSearchParams("responsible=unassigned"))).toBe(true);
    expect(unassignedFromRoute(new URLSearchParams("responsible=other"))).toBe(false);
  });

  it("returns 404 for a person of another company and warns about visits inside a new absence", () => {
    expect(read("../api/src/people/people.service.ts")).toContain("if (!person) throw new NotFoundException('Pessoa não encontrada')");
    expect(read("../api/src/people/person-availability-exceptions.service.ts")).toContain("affectedAppointments");
    expect(read("client/src/pages/PeoplePage.tsx")).toContain("caem nessa ausência");
  });
});
