import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FinanceNextActions, financeNextActions } from "./FinanceNextActions";

const noop = () => {};
const base = { today: "2026-12-22", in7days: "2026-12-29", currency: "BRL", onOverdue: noop, onDueSoon: noop, onPartial: noop };

describe("próximas ações do financeiro (F2 · Lote 7)", () => {
  it("usa só os números registrados e não conta carteira incompleta", () => {
    expect(financeNextActions({ ...base, overdue: { count: 0, amountCents: 0 } })).toEqual([]);
    const overdue = financeNextActions({ ...base, overdue: { count: 2, amountCents: 45000 } });
    expect(overdue.map(item => item.key)).toEqual(["overdue"]);
    expect(overdue[0].title).toBe("2 cobranças vencidas");
    // Sem carteira completa, vencimentos próximos e parciais não aparecem.
    expect(financeNextActions({ ...base, portfolio: undefined }).length).toBe(0);
  });

  it("separa vencimentos próximos e pagamentos parciais da carteira", () => {
    const keys = financeNextActions({ ...base, portfolio: [
      { status: "PENDING", dueDate: "2026-12-25T12:00:00.000Z", balanceCents: 18000, paidAmountCents: 12000, currency: "BRL" },
      { status: "PENDING", dueDate: "2027-01-30T12:00:00.000Z", balanceCents: 5000, paidAmountCents: 0, currency: "BRL" },
      { status: "PAID", dueDate: "2026-12-24T12:00:00.000Z", balanceCents: 0, paidAmountCents: 9000, currency: "BRL" },
    ] }).map(item => `${item.key}:${item.title}`);
    expect(keys).toEqual(["due-soon:1 cobrança vence em até 7 dias", "partial:1 cobrança paga em parte"]);
  });

  it("F2 · Lote 13: soma por moeda, sem juntar moedas diferentes num total", () => {
    const [soon] = financeNextActions({ ...base, portfolio: [
      { status: "PENDING", dueDate: "2026-12-25T12:00:00.000Z", balanceCents: 10000, paidAmountCents: 0, currency: "BRL" },
      { status: "PENDING", dueDate: "2026-12-26T12:00:00.000Z", balanceCents: 10000, paidAmountCents: 0, currency: "USD" },
      { status: "PENDING", dueDate: "2026-12-27T12:00:00.000Z", balanceCents: 5000, paidAmountCents: 0, currency: "brl" },
    ] });
    expect(soon.title).toBe("3 cobranças vencem em até 7 dias");
    expect(soon.detail.replace(/\s/g, " ")).toBe("R$ 150,00 + US$ 100,00 a receber.");
  });

  it("aponta vendas enviadas sem cobrança só com cliente, fora do PDV e com o campo da API", () => {
    const orders = [
      { status: "FULFILLED", channel: "MANUAL", customer: { id: "c" }, charge: null },
      { status: "FULFILLED", channel: "POS", customer: null, charge: null },
      { status: "FULFILLED", channel: "MANUAL", customer: null, charge: null },
      { status: "FULFILLED", channel: "MANUAL", customer: { id: "c" }, charge: { status: "PENDING" } },
    ];
    const items = financeNextActions({ ...base, shippedOrders: orders });
    expect(items.map(item => item.title)).toEqual(["1 venda enviada sem cobrança"]);
    expect(items[0].action?.href).toBe("/sales-orders?status=FULFILLED");
  });

  it("mostra contas a pagar vencidas e próximas, avisando quando a lista é parcial", () => {
    const items = financeNextActions({ ...base, payables: { complete: false, items: [
      { balanceCents: 120000, dueDate: "2026-12-20", currency: "BRL" },
      { balanceCents: 120000, dueDate: "2026-12-27", currency: "BRL" },
      { balanceCents: 0, dueDate: "2026-12-01", currency: "BRL" },
    ] } });
    expect(items.map(item => item.key)).toEqual(["payables-late", "payables-soon"]);
    expect(items[0].title).toBe("1 conta a pagar vencida (primeira página da tesouraria)");
  });

  it("F2 · Lote 13: com a carteira completa, vencidas em qualquer moeda geram a ação", () => {
    const [overdue] = financeNextActions({ ...base, overdue: { count: 0, amountCents: 0 }, portfolio: [
      { status: "OVERDUE", dueDate: "2026-12-10T12:00:00.000Z", balanceCents: 10000, paidAmountCents: 0, currency: "USD" },
    ] });
    expect(overdue.key).toBe("overdue");
    expect(overdue.title).toBe("1 cobrança vencida");
    expect(overdue.detail.replace(/\s/g, " ")).toBe("US$ 100,00 em atraso. Contate o cliente ou registre o pagamento.");
  });

  it("F2 · Lote 13: só afirma ausência de pendências com a leitura completa", () => {
    expect(renderToStaticMarkup(createElement(FinanceNextActions, { items: [], coverage: "complete" }))).toContain("Nada pendente agora");
    const partial = renderToStaticMarkup(createElement(FinanceNextActions, { items: [], coverage: "partial" }));
    expect(partial).toContain("Não foi possível conferir toda a carteira");
    expect(partial).not.toContain("Nada pendente");
    expect(renderToStaticMarkup(createElement(FinanceNextActions, { items: [], coverage: "loading" }))).not.toContain("Nada pendente");
  });
});
