import { describe, expect, it } from "vitest";
import { chargeBalance, upcomingAppointment } from "./customer-facts";

const now = Date.parse("2026-12-16T15:00:00Z");
describe("fatos do cliente", () => {
  it("mostra o próximo agendamento válido, nunca um passado ou cancelado", () => {
    const items = [
      { id: "antigo", startsAt: "2026-11-01T12:00:00Z", status: "DONE" },
      { id: "esquecido", startsAt: "2026-12-15T12:00:00Z", status: "SCHEDULED" },
      { id: "depois", startsAt: "2026-12-20T12:00:00Z", status: "CONFIRMED" },
      { id: "cancelado", startsAt: "2026-12-17T12:00:00Z", status: "CANCELED" },
      { id: "proximo", startsAt: "2026-12-18T12:00:00Z", status: "SCHEDULED" },
    ];
    expect(upcomingAppointment(items, now)?.id).toBe("proximo");
    expect(upcomingAppointment(items.slice(0, 2), now)).toBeUndefined();
  });
  it("usa o saldo oficial quando existe", () => {
    expect(chargeBalance({ id: "a", amountCents: 1000, balanceCents: 400 })).toBe(400);
    expect(chargeBalance({ id: "a", amountCents: 1000 }, new Map([["a", 300]]))).toBe(300);
    expect(chargeBalance({ id: "b", amountCents: 1000 }, new Map())).toBe(1000);
  });
});
