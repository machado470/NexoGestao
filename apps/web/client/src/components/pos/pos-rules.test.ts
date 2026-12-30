import { describe, expect, it } from "vitest";
import { addProduct, canReturn, differenceText, discountInput, drawerFacts, emptySale, isConflict, lineProblem, moneyInput, returnedLines, settleSale, unitsInput, wasRefused, when, type SaleDraft } from "./pos-rules";

const money = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;
const cable = { productId: "p1", sku: "CABO", name: "Cabo", priceCents: 1250, available: 3 };
const lamp = { productId: "p2", sku: "LUZ", name: "Lâmpada", priceCents: 999, available: 10 };
const sale = (change: Partial<SaleDraft> = {}): SaleDraft => ({ ...addProduct(addProduct(emptySale, cable), lamp), ...change });

describe("Comercial · Lote 7 — a conta da venda", () => {
  it("reads typed money, units and discounts, and refuses what is not a number", () => {
    expect([moneyInput("0"), moneyInput("0,00"), moneyInput("12,34"), moneyInput(""), moneyInput("abc")]).toEqual([0, 0, 1234, null, null]);
    expect([unitsInput("12"), unitsInput(""), unitsInput("1,5"), unitsInput("-1")]).toEqual([12, null, null, null]);
    expect([discountInput("", 999), discountInput("5%", 999), discountInput("2,5 %", 1000), discountInput("1,00", 999), discountInput("10,00", 999), discountInput("101%", 999), discountInput("x", 999)]).toEqual([0, 50, 25, 100, null, null, null]);
  });

  it("adds the same product to its line and never lets the quantity pass the balance", () => {
    const twice = addProduct(sale(), cable);
    expect(twice.lines.map(line => line.quantity)).toEqual(["2", "1"]);
    expect(lineProblem({ ...cable, quantity: "4" })).toBe("Só há 3 disponíveis.");
    expect(lineProblem({ ...cable, quantity: "" })).toBe("Informe a quantidade.");
    expect(settleSale(sale({ method: "PIX", lines: [{ ...cable, quantity: "4" }] }), true, money).problem).toBe("Revise as quantidades.");
  });

  it("settles one form, cash with change, and a split that must match the total", () => {
    expect(settleSale(sale({ method: "PIX" }), true, money)).toMatchObject({ units: 2, totalCents: 2249, problem: null, payments: [{ method: "PIX", amountCents: 2249 }] });
    expect(settleSale(sale({ method: "CASH", tendered: "50,00" }), true, money)).toMatchObject({ problem: null, changeCents: 2751, payments: [{ method: "CASH", amountCents: 2249, tenderedCents: 5000 }] });
    expect(settleSale(sale({ method: "CASH", tendered: "20,00" }), true, money).problem).toBe("O dinheiro recebido não cobre o valor.");
    expect(settleSale(sale(), true, money).problem).toBe("Escolha como o cliente vai pagar.");
    expect(settleSale(sale({ split: { CASH: "10,00" } }), true, money).problem).toBe("Faltam R$ 12,49.");
    expect(settleSale(sale({ split: { CASH: "10,00", PIX: "13,00" } }), true, money).problem).toBe("Passaram R$ 0,51.");
    expect(settleSale(sale({ split: { CASH: "10,00", PIX: "12,49" }, tendered: "20" }), true, money)).toMatchObject({
      problem: null, changeCents: 1000, payments: [{ method: "CASH", amountCents: 1000, tenderedCents: 2000 }, { method: "PIX", amountCents: 1249 }],
    });
  });

  it("applies the discount for supervisors only and never sells for zero", () => {
    expect(settleSale(sale({ method: "PIX", discount: "10%" }), true, money)).toMatchObject({ discountCents: 225, totalCents: 2024 });
    expect(settleSale(sale({ method: "PIX", discount: "10%" }), false, money)).toMatchObject({ discountCents: 0, totalCents: 2249 });
    expect(settleSale(sale({ method: "PIX", discount: "100%" }), true, money).problem).toBe("O total precisa ser maior que zero.");
  });

  it("only treats an answer from the server as a refusal; everything else is a doubt", () => {
    const failure = (code?: string) => Object.assign(new Error("x"), code ? { data: { code } } : {});
    for (const code of ["BAD_REQUEST", "CONFLICT", "FORBIDDEN", "NOT_FOUND"]) expect(wasRefused(failure(code))).toBe(true);
    for (const code of [undefined, "INTERNAL_SERVER_ERROR", "TIMEOUT", "BAD_GATEWAY"]) expect(wasRefused(failure(code))).toBe(false);
    expect(isConflict(failure("CONFLICT"))).toBe(true);
  });
});

describe("Comercial · Lote 7 — caixa e devolução", () => {
  const drawer = { openingCents: 10000, suppliesCents: 5000, withdrawalsCents: 2000, reversedSuppliesCents: 5000, reversedWithdrawalsCents: 0 };
  it("keeps the count blind while the register is open", () => {
    expect(drawerFacts({ drawer, cash: null }, money).map(fact => `${fact.label}: ${fact.value}`)).toEqual(["Fundo de troco: R$ 100,00", "Retiradas: −R$ 20,00"]);
  });
  it("shows the whole account once it is closed", () => {
    const cash = { ...drawer, cashSalesCents: 3000, changeGivenCents: 0, cashRefundsCents: 1000, expectedCents: 10000, countedCents: 9950, differenceCents: -50 };
    expect(drawerFacts({ drawer, cash }, money).map(fact => `${fact.label}: ${fact.value}`)).toEqual([
      "Fundo de troco: R$ 100,00", "Vendas em dinheiro: R$ 30,00", "Retiradas: −R$ 20,00", "Reembolsos em dinheiro: −R$ 10,00", "Esperado na gaveta: R$ 100,00", "Contado: R$ 99,50", "Diferença: Falta de R$ 0,50",
    ]);
    expect([differenceText(0, money), differenceText(50, money)]).toEqual(["Sem diferença", "Sobra de R$ 0,50"]);
  });
  it("only sends what can still come back", () => {
    const sold = { lines: [{ id: "a", sku: "A", name: "A", quantity: 3, returnedQuantity: 1, unitPriceCents: 1 }, { id: "b", sku: "B", name: "B", quantity: 1, returnedQuantity: 1, unitPriceCents: 1 }] };
    expect(returnedLines(sold, { a: "2" }).chosen).toEqual([{ orderLineId: "a", quantity: 2 }]);
    expect(returnedLines(sold, { a: "3" })).toMatchObject({ invalid: true, chosen: [], lines: [{ problem: "No máximo 2." }, { problem: null }] });
    expect(returnedLines(sold, { a: "0" }).chosen).toEqual([]);
    expect([canReturn(sold), canReturn({ lines: [sold.lines[1]] })]).toEqual([true, false]);
  });
  it("says the day in the company's clock", () => {
    const now = new Date("2026-12-31T01:30:00Z");
    expect(when("2026-12-31T01:10:00Z", "America/Sao_Paulo", now)).toBe("hoje às 22:10");
    expect(when("2026-12-30T01:10:00Z", "America/Sao_Paulo", now)).toBe("ontem às 22:10");
    expect(when("2026-12-20T15:00:00Z", "America/Sao_Paulo", now)).toBe("20/12 às 12:00");
    expect(when("2025-12-20T15:00:00Z", "America/Sao_Paulo", now)).toBe("20/12/2025 às 12:00");
  });
});
