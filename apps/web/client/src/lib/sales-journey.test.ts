import { describe, expect, it } from "vitest";
import type { SalesOrder } from "@shared/commerce";
import { salesJourney } from "./sales-journey";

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
});
