import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appointmentStatusFromRoute, chargeStatusFromRoute, orderFilterFromRoute, personIdFromRoute } from "./route-filters";

const p = (query: string) => new URLSearchParams(query);
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("filtros pedidos pela URL", () => {
  it("Financeiro: os links do Dashboard e dos alertas abrem filtrados", () => {
    expect(chargeStatusFromRoute(p("view=charges&status=overdue"))).toBe("OVERDUE");
    expect(chargeStatusFromRoute(p("view=paid"))).toBe("PAID");
    expect(chargeStatusFromRoute(p("status=qualquer"))).toBeNull();
    expect(chargeStatusFromRoute(p("chargeId=1"))).toBeNull();
  });
  it("O.S.: 'attention' dos alertas é o filtro oficial de atrasadas", () => {
    expect(orderFilterFromRoute(p("status=attention"))).toBe("overdue");
    expect(orderFilterFromRoute(p("status=open"))).toBe("open");
    expect(orderFilterFromRoute(p("status=DROP"))).toBeNull();
  });
  it("Agenda: 'sem confirmação' é SCHEDULED", () => {
    expect(appointmentStatusFromRoute(p("status=pending-confirmation"))).toBe("SCHEDULED");
    expect(appointmentStatusFromRoute(p("status=x"))).toBeNull();
  });
  it("pessoa: só aceita UUID", () => {
    expect(personIdFromRoute(p("personId=0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d6e"))).toBe("0b9d1a52-5a55-4c1b-9b1e-1f2a3b4c5d6e");
    expect(personIdFromRoute(p("personId=1 or 1"))).toBeNull();
  });
  it("as telas de destino leem os parâmetros que as telas de origem enviam", () => {
    expect(read("../pages/FinancesPage.tsx")).toContain("chargeStatusFromRoute(routeParams)");
    expect(read("../pages/ServiceOrdersPage.tsx")).toContain("orderFilterFromRoute(params)");
    expect(read("../pages/AppointmentsPage.tsx")).toContain("appointmentStatusFromRoute(params)");
    for (const page of ["ServiceOrdersPage", "AppointmentsPage"]) expect(read(`../pages/${page}.tsx`)).toContain("personIdFromRoute(params)");
    // Clientes lê `customerId`; o Calendário enviava `id` e abria a carteira sem o cliente.
    expect(read("../pages/CalendarPage.tsx")).not.toContain("/customers?id=");
  });
  it("nenhuma tela usa a confirmação nativa do navegador", () => {
    const offenders = ["../pages/", "../components/"].flatMap(dir =>
      readdirSync(new URL(dir, import.meta.url)).filter(file => file.endsWith(".tsx") && !file.includes(".test.") && read(dir + file).includes("!window.confirm(")));
    expect(offenders).toEqual([]);
  });
});
