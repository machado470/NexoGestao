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
  it("põe o dinheiro do cliente antes da próxima etapa, até em pedido cancelado (Lote A)", () => {
    const money = { netCents: 11800, toReturnCents: 0, toChargeCents: 11800, charge: null };
    const next = (values: Record<string, unknown>) => salesNextStep(order({ currency: "BRL", customer: { id: "c", name: "C" }, ...values }));
    expect(next({ status: "CANCELED", money: { ...money, netCents: 0, charge: { suspended: true, amountCents: 19000 } } })).toMatchObject({ kind: "adjust-charge", detail: expect.stringContaining("não tem mais valor a cobrar") });
    expect(next({ status: "CANCELED", money: { ...money, toReturnCents: 7200 } })).toMatchObject({ kind: "refund", label: expect.stringContaining("72,00") });
    expect(next({ status: "FULFILLED", money })).toMatchObject({ kind: "charge", label: expect.stringContaining("118,00") });
    expect(next({ status: "FULFILLED", money: { ...money, toChargeCents: 0 } })?.kind).toBe("done");
  });
  it("não conta peça cancelada como pendente nem como parte do envio", () => {
    const lines = [{ quantity: 10, shippedQuantity: 4, returnedQuantity: 0, canceledQuantity: 3 }];
    expect(salesNextStep(order({ lines }))?.detail).toMatch(/^3 un\./);
    expect(salesJourney(order({ lines }))?.[1].detail).toBe("4 de 7 un.");
    expect(view({ money: { charge: { suspended: true } }, charges: [{ status: "PENDING" }] })).toEqual(["Registrado:done", "Enviado:current", "Cobrança suspensa:alert"]);
  });
});
