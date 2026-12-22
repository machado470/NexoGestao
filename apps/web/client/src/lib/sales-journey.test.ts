import { describe, expect, it } from "vitest";
import type { SalesOrder } from "@shared/commerce";
import { salesJourney, salesNextStep } from "./sales-journey";

const order = (values: Record<string, unknown>) => ({ status: "OPEN", channel: "MANUAL", charges: [], lines: [{ quantity: 5, shippedQuantity: 0, returnedQuantity: 0 }], ...values }) as unknown as SalesOrder;
const view = (values: Record<string, unknown>) => salesJourney(order(values))?.map(step => `${step.label}:${step.state}`);

describe("jornada do pedido", () => {
  it("mostra só o que foi registrado", () => {
    expect(view({})).toEqual(["Registrado:done", "Enviado:current", "Cobrança:todo"]);
    expect(salesJourney(order({ lines: [{ quantity: 5, shippedQuantity: 2, returnedQuantity: 0 }] }))?.[1].detail).toBe("2 de 5 un.");
    expect(view({ status: "FULFILLED", charges: [{ status: "CANCELED" }, { status: "PAID" }] })).toEqual(["Registrado:done", "Enviado:done", "Pago:done"]);
  });
  it("trata PDV, devolução e cancelamento sem inventar etapa", () => {
    expect(view({ status: "FULFILLED", channel: "POS", lines: [{ quantity: 1, shippedQuantity: 1, returnedQuantity: 1 }] })).toEqual(["Registrado:done", "Enviado:done", "Recebido:done", "Devolvido:alert"]);
    expect(view({ status: "CANCELED" })).toBeUndefined();
  });
  it("aponta a próxima ação só pelos fatos registrados", () => {
    const next = (values: Record<string, unknown>) => salesNextStep(order({ customer: { id: "c", name: "C" }, ...values }))?.kind;
    expect(next({})).toBe("pick");
    expect(next({ lines: [{ quantity: 5, shippedQuantity: 2, returnedQuantity: 0 }] })).toBe("ship-rest");
    expect(salesNextStep(order({ lines: [{ quantity: 5, shippedQuantity: 2, returnedQuantity: 0 }] }))?.detail).toMatch(/^3 un\./);
    expect(next({ status: "FULFILLED" })).toBe("charge");
    expect(salesNextStep(order({ status: "FULFILLED", customer: null }))?.kind).toBe("identify-customer");
    expect(next({ status: "FULFILLED", charges: [{ status: "PENDING" }] })).toBe("await-payment");
    expect(next({ status: "FULFILLED", charges: [{ status: "CANCELED" }, { status: "OVERDUE" }] })).toBe("overdue");
    expect(next({ status: "FULFILLED", charges: [{ status: "PAID" }] })).toBe("done");
    expect(next({ status: "FULFILLED", channel: "POS" })).toBe("done");
    expect(next({ status: "CANCELED" })).toBeUndefined();
  });
});
