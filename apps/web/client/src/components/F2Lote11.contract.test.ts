import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isSafeNotificationRouteHint } from "../../../../../packages/common/src/notification-route";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 11 — notificações relevantes, central de atividades e executor", () => {
  it("notifies whoever received the work instead of the person who created it", () => {
    const orders = read("../api/src/service-orders/service-orders.service.ts");
    expect(orders).toContain("type: 'SERVICE_ORDER_ASSIGNED'");
    expect(orders).not.toContain("eventKey: `service-order.created:");
    expect(read("../api/src/customers/customers.service.ts")).not.toContain("eventKey: `customer.created:");
    const appointments = read("../api/src/appointments/appointments.service.ts");
    expect(appointments).toContain("notifyAppointmentPerson(params.orgId, params.createdBy, created, 'ASSIGNED')");
    expect(appointments).toContain("updated.status === 'CONFIRMED' || updated.status === 'NO_SHOW'");
    expect(read("../api/src/people/responsibility-transfer.service.ts")).toContain("type: 'RESPONSIBILITIES_TRANSFERRED'");
    const service = read("../api/src/notifications/notifications.service.ts");
    expect(service).toContain("userId === input.actorUserId) return 'SKIPPED'");
    expect(service).toContain("ASSIGNMENT_NOTIFICATION_TYPES");
  });

  it("opens the visit from the notification and filters financial notices by the current role", () => {
    expect(isSafeNotificationRouteHint("/appointments?appointmentId=a1")).toBe(true);
    expect(isSafeNotificationRouteHint("/appointments?id=a1")).toBe(false);
    const controller = read("../api/src/notifications/notifications.controller.ts");
    expect(controller.match(/req\.user\.role \?\? null/g)?.length).toBe(3);
  });

  it("lets the user clear the activity list without resolving the pending work", () => {
    const page = read("client/src/pages/ActivityPage.tsx");
    expect(page).toContain("data-activity-read-all");
    expect(page).toContain("markAllAsRead.mutate()");
    expect(read("server/routers/dashboard.ts")).toContain("markAllAsRead: protectedProcedure");
    expect(read("server/_core/operationalNotifications.ts")).toContain('"/notifications/read-all", { method: "POST" }');
  });

  it("skips organizations in manual mode in the scheduled execution cycle", () => {
    const runner = read("../api/src/execution/execution.runner.ts");
    expect(runner).toContain("organizationsWithAutomation(orgs)");
    expect(runner).toContain("!== 'manual'");
  });
});
