import { describe, expect, it } from "vitest";
import type { ClosingPreview, OrderMoney, SalesOrder } from "@shared/commerce";
import { adjustedCharge, closingEffect, closingLabel, closingLimit, lineFacts, moneyFacts, previewLines, readRows, returnLines, valueParts } from "./order-closing";

const money = (cents: number) => `R$ ${(cents / 100).toFixed(2)}`;
const line = (id: string, values: object = {}) => ({ id, name: id, quantity: 10, shippedQuantity: 6, returnedQuantity: 1, canceledQuantity: 1, ...values }) as SalesOrder["lines"][number];
const state = (values: object = {}): OrderMoney => ({ originalCents: 19000, canceledCents: 0, returnedCents: 0, netCents: 19000, receivedCents: 0, refundedCents: 0, toChargeCents: 19000, toReturnCents: 0, refundToCheckCents: 0, charge: null, ...values });
const charge = (values: object = {}) => ({ id: "c", status: "PENDING" as const, amountCents: 19000, paidCents: 0, correctCents: 11800, suspended: true, ...values });
const preview = (after: OrderMoney, status: ClosingPreview["status"] = "OPEN"): ClosingPreview => ({ valueCents: 7200, status, before: state(), after });

describe("fechamento do pedido: o que a pessoa informa", () => {
  it("limita cada item ao que falta enviar ou ao que ainda pode voltar", () => {
    expect([closingLimit("CANCEL", line("a")), closingLimit("RETURN", line("a"))]).toEqual([3, 5]);
    expect(readRows("CANCEL", [line("a")], { a: { units: "4", damaged: "" } })).toMatchObject({ valid: false, problems: { a: "Até 3 no total." } });
    expect(readRows("RETURN", [line("a")], { a: { units: "3", damaged: "3" } }).problems.a).toBe("Até 5 no total.");
    for (const units of ["1,5", "-1", "x", "1 0"]) expect(readRows("CANCEL", [line("a")], { a: { units, damaged: "" } }).valid).toBe(false);
  });
  it("separa vendável e avariado no registro e soma os dois na prévia", () => {
    const choice = readRows("RETURN", [line("a"), line("b"), line("c")], { a: { units: "2", damaged: "1" }, b: { units: "", damaged: "" }, c: { units: "0", damaged: "2" } });
    expect(choice).toMatchObject({ valid: true, units: 5, damaged: 3 });
    expect(previewLines(choice)).toEqual([{ orderLineId: "a", quantity: 3 }, { orderLineId: "c", quantity: 2 }]);
    expect(returnLines(choice)).toEqual([{ orderLineId: "a", quantity: 2, condition: "SELLABLE" }, { orderLineId: "a", quantity: 1, condition: "DAMAGED" }, { orderLineId: "c", quantity: 2, condition: "DAMAGED" }]);
  });
});

describe("fechamento do pedido: o que a tela promete", () => {
  const four = readRows("CANCEL", [line("a", { shippedQuantity: 0, returnedQuantity: 0, canceledQuantity: 0 })], { a: { units: "4", damaged: "" } });
  it("diz no botão o que acontece com o pedido e com a cobrança", () => {
    expect(closingLabel("CANCEL", four, null)).toBe("Cancelar 4 un.");
    expect(closingLabel("CANCEL", four, preview(state({ charge: charge() })))).toBe("Cancelar 4 un. e ajustar cobrança");
    expect(closingLabel("CANCEL", four, preview(state({ charge: charge({ correctCents: 0 }) }), "CANCELED"))).toBe("Cancelar pedido e a cobrança");
    expect(closingLabel("RETURN", four, preview(state({ charge: charge({ suspended: false }) })))).toBe("Devolver 4 un.");
  });
  it("mostra estoque, valor, cobrança e saldo a devolver com os números da API", () => {
    expect(closingEffect("CANCEL", four, preview(state({ netCents: 11800, charge: charge() })), money).map(fact => [fact.label, fact.value])).toEqual([
      ["Estoque liberado", "4 un."], ["Valor líquido", "R$ 190.00 → R$ 118.00"], ["Cobrança, com o ajuste", "R$ 190.00 → R$ 118.00"],
    ]);
    const paid = closingEffect("CANCEL", four, preview(state({ netCents: 11800, toReturnCents: 3200, charge: charge({ paidCents: 15000, correctCents: 15000 }) })), money);
    expect(paid.slice(-2).map(fact => fact.value)).toEqual(["R$ 190.00 → R$ 150.00, paga", "R$ 32.00"]);
  });
  it("nomeia o ajuste pelo resultado", () => {
    expect(adjustedCharge(charge({ correctCents: 0 }), money).action).toBe("Cancelar a cobrança");
    expect(adjustedCharge(charge({ correctCents: 7000, paidCents: 7000 }), money).action).toBe("Fechar a cobrança em R$ 70.00");
    expect(adjustedCharge(charge(), money).action).toBe("Ajustar para R$ 118.00");
  });
  it("vai do valor original ao líquido só com as parcelas que existem", () => {
    const order = { subtotalCents: 20000, discountCents: 2000, shippingCents: 1000, totalCents: 19000 };
    expect(valueParts({ ...order, money: state() }, money).map(fact => fact.label)).toEqual(["Itens", "Desconto", "Frete", "Valor original"]);
    expect(valueParts({ ...order, money: state({ canceledCents: 7200, netCents: 11800 }) }, money).map(fact => fact.label)).toEqual(["Itens", "Desconto", "Frete", "Valor original", "Cancelado", "Valor líquido"]);
    expect(valueParts({ ...order, money: null }, money).at(-1)).toMatchObject({ label: "Total", value: "R$ 190.00" }); // PDV
    expect(lineFacts(line("a"), "OPEN", 1)).toBe("6 enviada(s), 1 devolvida(s) (1 com avaria), 1 cancelada(s), 3 por enviar");
    expect(moneyFacts(state({ toChargeCents: 11800, charge: charge() }), money).find(fact => fact.label === "Saldo a cobrar")).toMatchObject({ value: "R$ 118.00, suspenso", tone: "warning" });
  });
});
