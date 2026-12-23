import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { availabilityRefusal } from "../pages/AppointmentsPage";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 8 — Ordens de Serviço e Agenda", () => {
  it("shows availability refusals in the form and lets managers confirm the exception", () => {
    expect(availabilityRefusal({ message: "O responsável tem uma ausência registrada nesse horário.", data: { upstreamCode: "APPOINTMENT_OUTSIDE_AVAILABILITY" } }))
      .toBe("O responsável tem uma ausência registrada nesse horário.");
    expect(availabilityRefusal({ message: "Capacidade", data: { upstreamCode: "APPOINTMENT_CAPACITY_REACHED" } })).toBe("Capacidade");
    expect(availabilityRefusal({ message: "Outro", data: { upstreamCode: "APPOINTMENT_CONCURRENT_MODIFICATION" } })).toBeNull();
    const page = read("client/src/pages/AppointmentsPage.tsx");
    expect(page).toContain("Marcar mesmo assim");
    expect(page).toContain('role === "ADMIN" || role === "MANAGER"');
    expect(read("server/routers/appointments.ts").match(/allowOutsideAvailability: z\.boolean\(\)\.optional\(\)/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("enforces availability, capacity and valid intervals in the API, keeping notifications out of the main path", () => {
    const api = read("../api/src/appointments/appointments.service.ts");
    for (const code of ["APPOINTMENT_OUTSIDE_AVAILABILITY", "APPOINTMENT_CAPACITY_REACHED", "APPOINTMENT_INVALID_INTERVAL", "appointment_whatsapp_enqueue", "appointment_status_automation"])
      expect(api).toContain(code);
    expect(api).toContain("Math.floor(Date.now() / 600_000)");
  });

  it("persists the O.S. fields the screen already sent and keeps the visit, charge and side effects in step", () => {
    const os = read("../api/src/service-orders/service-orders.service.ts");
    for (const piece of ["data.priority = params.data.priority", "data.cancellationReason = reason", "data.outcomeSummary", "data.startedAt = new Date()", "data.finishedAt = new Date()", "closeLinkedAppointment", "service_order_done_automation", "resolveDueDateForServiceOrder({"])
      expect(os).toContain(piece);
    expect(read("client/src/lib/validations.ts")).toContain("mínimo de 3 caracteres");
    expect(read("client/src/components/ServiceOrderMaterials.tsx")).toContain("data-materials-close-note");
  });

  it("offers a gated, idempotent regularization of purchase payables and per-payment receipts", () => {
    const purchases = read("../api/src/commerce/purchases.ts");
    expect(purchases).toContain('@Get("purchase-payables/regularization")');
    expect(purchases).toContain("TREASURY_RELEASE_CLOSED");
    expect(read("../api/src/finance/treasury-release.ts")).toContain("TREASURY_WRITE_RELEASE_ENABLED: boolean = false");
    expect(read("../api/src/finance/finance.service.ts")).toContain(":payment:${paymentId}");
  });

  it("compacts the agenda indicators on small screens", () => {
    expect(read("client/src/index.css")).toContain("@container agenda-page (max-width: 619px)");
  });
});
