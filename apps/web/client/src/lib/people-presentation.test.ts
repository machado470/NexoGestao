import { describe, expect, it } from "vitest";
import { capacityMeter, dayScheduleLabel, personAccess, teamFunctionLabel } from "./people-presentation";

describe("apresentação da equipe", () => {
  it("não cria percentual sem capacidade configurada", () => {
    expect(capacityMeter(3, null).value).toBeNull();
    expect(capacityMeter(3, 0).value).toBeNull();
    expect(capacityMeter(0, 5)).toEqual({ label: "0 de 5", value: 0, over: false });
    expect(capacityMeter(7, 5)).toEqual({ label: "7 de 5", value: 1, over: true });
  });
  it("traduz papel de acesso e preserva a função digitada", () => {
    expect(teamFunctionLabel("STAFF")).toBe("Operador");
    expect(teamFunctionLabel("Eletricista")).toBe("Eletricista");
    expect(teamFunctionLabel(" ")).toBe("Função não informada");
  });
  it("só reconhece acesso pelo vínculo oficial", () => {
    const member = { id: "u1", email: "a@exemplo.com", role: "STAFF", active: true };
    expect(personAccess("u1", [member])).toEqual({ kind: "linked", member });
    expect(personAccess(null, [member]).kind).toBe("none");
    expect(personAccess("u2", [member]).kind).toBe("unknown");
    expect(personAccess(undefined, [member]).kind).toBe("unknown");
  });
  it("mostra folga quando o dia não tem períodos", () => {
    expect(dayScheduleLabel({ weekday: 1, intervals: [] })).toBe("Folga");
    expect(dayScheduleLabel({ weekday: 1, intervals: [{ start: "08:00", end: "12:00" }, { start: "13:00", end: "18:00" }] })).toBe("08:00 às 12:00, 13:00 às 18:00");
  });
});
