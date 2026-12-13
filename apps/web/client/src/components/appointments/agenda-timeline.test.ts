import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { agendaTimelineDay, agendaTimelineTime, agendaTimelineAccent } from "./agenda-timeline";

describe("Agenda V2-02 timeline presentation", () => {
  it("renders local start and end rather than using the browser clock", () => {
    expect(agendaTimelineTime("2026-12-16T09:32:00Z", "2026-12-16T10:32:00Z", "America/Sao_Paulo")).toBe("06:32 – 07:32");
  });
  it("includes the end date when an appointment crosses local midnight", () => {
    expect(agendaTimelineTime("2026-12-16T02:30:00Z", "2026-12-16T03:30:00Z", "America/Sao_Paulo")).toBe("23:30 – 16/12/2026 00:30");
  });
  it("never fabricates an end time for missing or invalid intervals", () => {
    expect(agendaTimelineTime(null, null, "America/Sao_Paulo")).toBeNull();
    expect(agendaTimelineTime("2026-12-16T09:32:00Z", null, "America/Sao_Paulo")).toBe("06:32");
    expect(agendaTimelineTime("2026-12-16T09:32:00Z", "2026-12-16T09:00:00Z", "America/Sao_Paulo")).toBe("06:32");
  });
  it("uses civil headings and factual status tokens", () => {
    expect(agendaTimelineDay("2026-12-13")).toBe("domingo, 13 de dezembro de 2026");
    expect(agendaTimelineDay("")).toBe("Data não informada");
    expect(agendaTimelineAccent("CONFIRMED")).toContain("--success");
    expect(agendaTimelineAccent("UNKNOWN")).toContain("--border-subtle");
  });
  it("groups the paginated rows without replacing actions or inferring availability", () => {
    const source = readFileSync(new URL("../../pages/AppointmentsPage.tsx", import.meta.url), "utf8");
    expect(source).toContain("index === 0 || day !== previousDay");
    expect(source).toContain("agendaTimelineTime(row.item.startsAt, row.item.endsAt, timezone)");
    expect(source).toContain("agendaTimelineAccent(row.status)");
    expect(source).toContain("Todas as datas · Em ordem de horário");
    expect(source).toContain("<AppPagination");
    expect(source).toContain("updateStatus(row.id, \"CONFIRMED\")");
  });
});
