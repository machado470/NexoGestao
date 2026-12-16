import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildActivityGroups, groupByDay, type ActivitySource } from "./activity-feed";

const source: ActivitySource = {
  overdueOrders: { items: [{ id: "o1", title: "Troca de filtro", dueDate: "2026-12-10T12:00:00Z", customer: { name: "Ana" } }] },
  overdueCharges: { items: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, dueDate: null, customer: { name: "Beto" } })) },
  operationalQueue: [
    { id: "c0", type: "OVERDUE_CHARGE", title: "Beto", context: "100 centavos pendentes" },
    { id: "m1", type: "FAILED_MESSAGE", title: "Caio", context: "Número inválido" },
    { id: "w1", type: "CUSTOMER_AWAITING_RESPONSE", title: "Duda", conversationId: "conv 1" },
    { id: "a1", type: "UNCONFIRMED_APPOINTMENT", title: "Visita", appointmentId: "a1", startsAt: "2026-12-16T12:00:00Z" },
  ],
};

describe("Atividade: pendências", () => {
  it("liga cada item ao registro de origem", () => {
    const routes = Object.fromEntries(buildActivityGroups(source, "ADMIN").map(group => [group.key, group.items[0].route]));
    expect(routes).toEqual({
      OVERDUE_CHARGE: "/finances?chargeId=c0",
      OVERDUE_SERVICE_ORDER: "/service-orders?id=o1",
      FAILED_MESSAGE: "/whatsapp",
      CUSTOMER_AWAITING_RESPONSE: "/whatsapp?conversationId=conv%201",
      UNCONFIRMED_APPOINTMENT: "/appointments?appointmentId=a1",
    });
  });
  it("não transforma o corte da fonte em total: teto vira '10+' e a fila não tem contagem", () => {
    const labels = Object.fromEntries(buildActivityGroups(source, "ADMIN").map(group => [group.key, group.countLabel]));
    expect(labels).toEqual({ OVERDUE_CHARGE: "10+", OVERDUE_SERVICE_ORDER: "1", FAILED_MESSAGE: null, CUSTOMER_AWAITING_RESPONSE: null, UNCONFIRMED_APPOINTMENT: null });
  });
  it("com os totais da API, conta tudo e mostra até o tipo que não coube na amostra", () => {
    const totals = { OVERDUE_CHARGE: 40, OVERDUE_SERVICE_ORDER: 1, FAILED_MESSAGE: 5, CUSTOMER_AWAITING_RESPONSE: 1, UNCONFIRMED_APPOINTMENT: 8 };
    const groups = buildActivityGroups({ ...source, operationalQueue: [], operationalQueueTotals: totals }, "ADMIN");
    expect(Object.fromEntries(groups.map(group => [group.key, group.countLabel]))).toEqual({ OVERDUE_CHARGE: "40", OVERDUE_SERVICE_ORDER: "1", FAILED_MESSAGE: "5", CUSTOMER_AWAITING_RESPONSE: "1", UNCONFIRMED_APPOINTMENT: "8" });
  });
  it("respeita o papel e aceita a redação financeira da API (overdueCharges nulo)", () => {
    expect(buildActivityGroups(source, "STAFF").map(group => group.key)).not.toContain("OVERDUE_CHARGE");
    expect(buildActivityGroups({ ...source, overdueCharges: null }, "ADMIN").map(group => group.key)).not.toContain("OVERDUE_CHARGE");
    expect(buildActivityGroups(source, null)).toEqual([]);
    expect(buildActivityGroups(undefined, "ADMIN")).toEqual([]);
  });
  it("agrupa por dia sem reordenar o que a API devolveu", () => {
    expect(groupByDay(["a1", "a2", "b1", "a3"], value => value[0])).toEqual([{ day: "a", items: ["a1", "a2"] }, { day: "b", items: ["b1"] }, { day: "a", items: ["a3"] }]);
  });
  it("a tela distingue falha de ausência e leitura de resolução", () => {
    const page = readFileSync(new URL("../pages/ActivityPage.tsx", import.meta.url), "utf8");
    expect(page).toContain("Isso não significa que não haja pendências.");
    expect(page).toContain("Marcar como lido não resolve a pendência de origem.");
    expect(page).toContain("isSafeNotificationRouteHint(item.routeHint) && canVisitMobileRoute(role, item.routeHint)");
  });
});
