import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agingText, bestDay, calculation, comparison, listText, orderAlerts, orderHistory, originLink, recordNote } from "./indicator-rules";

const brl = (cents: number) => (cents / 100).toFixed(2);
const entry = (value: Record<string, unknown>) =>
  ({ metric: "shipped", kind: "SHIPMENT", id: "e1", at: "2026-12-10T12:00:00Z", month: "2026-12", cents: 2403, grossCents: 2670, method: null, chargeId: null, units: 3, damagedUnits: 0, pieces: [], ...value }) as any;

describe("Indicadores: comparação com o mês anterior", () => {
  it("menos devolução é bom; menos do resto, não", () => {
    expect(comparison("received", { changePct: -11.3, previousCents: 100 }, "2026-11")).toEqual({ text: "−11,3% sobre nov.", tone: "var(--danger)" });
    expect(comparison("returned", { changePct: -19.1, previousCents: 100 }, "2026-11").tone).toBe("var(--success)");
    expect(comparison("registered", { changePct: 49.2, previousCents: 100 }, "2026-11")).toEqual({ text: "+49,2% sobre nov.", tone: "var(--success)" });
  });
  it("sem base não inventa percentual", () => {
    expect(comparison("shipped", { changePct: null, previousCents: 0 }, "2026-11")).toEqual({ text: "Nada em novembro", tone: undefined });
    expect(comparison("received", { changePct: null, previousCents: -300 }, "2026-11").text).toBe("Sem base em novembro");
  });
  it("o melhor dia ignora dia futuro e saldo negativo", () => {
    const day = (cents: number | null) => ({ date: "x", cents, previousCents: null });
    expect(bestDay([day(5), day(9), day(9), day(null)])).toEqual({ day: 2, cents: 9 });
    expect(bestDay([day(0), day(-9), day(null)])).toBeNull();
  });
});

describe("Indicadores: a conta de cada registro", () => {
  const order = { subtotalCents: 5340, discountCents: 534, shippingCents: 2400, pos: false };
  const last = (value: Record<string, unknown>, from = order) => calculation(from, entry(value), brl);
  it("envio parcial desconta a parte que cabe a ele e deixa o frete de fora", () => {
    expect(last({}).map(line => [line.label, line.value])).toEqual([["Peças enviadas", "26.70"], ["Desconto proporcional", "-2.67"], ["Frete do pedido", "não entra"], ["Conta em Enviadas", "24.03"]]);
  });
  it("pedido soma itens, desconto e frete", () => {
    expect(last({ metric: "registered", kind: "ORDER", cents: 7206 }).map(line => line.value)).toEqual(["53.40", "-5.34", "24.00", "72.06"]);
  });
  it("estorno desconta e recebimento do PDV diz de onde veio", () => {
    expect(last({ metric: "received", kind: "REFUND", cents: -400, grossCents: 0, method: "PIX" })).toEqual([
      { label: "Devolvido ao cliente", value: "4.00", total: false }, { label: "Forma", value: "Pix", total: false }, { label: "Desconta de Recebidas", value: "-4.00", total: true },
    ]);
    expect(last({ metric: "received", kind: "POS_PAYMENT", cents: 800, method: "CASH" }, { ...order, pos: true })[0].label).toBe("Recebido no caixa");
  });
});

describe("Indicadores: rastreabilidade", () => {
  it("cada origem abre o próprio registro", () => {
    const order = { id: "o1", pos: false };
    expect(originLink(order, entry({ id: "s1" })).href).toBe("/picking?shipment=s1");
    expect(originLink(order, entry({ kind: "REFUND", chargeId: "c1" })).href).toBe("/finances?chargeId=c1");
    expect(originLink(order, entry({ kind: "RETURN" })).href).toBe("/sales-orders?order=o1");
    expect(originLink(order, entry({ kind: "ORDER" })).href).toBe("/sales-orders?order=o1");
    expect(originLink({ id: "o2", pos: true }, entry({ id: "s2" }))).toMatchObject({ href: "/pos?view=sales&sale=o2", isOrder: false });
  });
  it("a história diz em que mês cada fato conta, e o estorno a confirmar ainda não conta", () => {
    const history = [
      entry({ metric: "registered", kind: "ORDER", id: "o", at: "2026-11-28T12:00:00Z", month: "2026-11" }), entry({ id: "s1", at: "2026-12-01T12:00:00Z" }), entry({ id: "s2", at: "2026-12-05T12:00:00Z" }),
    ];
    const pendingRefunds = [{ id: "r", at: "2026-12-06T12:00:00Z", cents: 100, method: "PIX" as const }];
    const facts = orderHistory({ history, pendingRefunds, units: 6, pos: false }, "2026-12");
    expect(facts.map(fact => [fact.label, fact.counts, fact.here, fact.cents])).toEqual([
      ["Registrado", "Conta em novembro", false, 2403], ["Enviado em parte", "Conta em dezembro", true, 2403], ["Enviado o restante", "Conta em dezembro", true, 2403], ["Estorno a confirmar", "Ainda não conta", false, -100],
    ]);
    expect(orderHistory({ history, pendingRefunds: [], units: 6, pos: false }, "2027-01")[0].counts).toBe("Conta em novembro de 2026");
    expect(orderAlerts({ history, pendingRefunds, pendingUnits: 4, status: "OPEN" })).toEqual(["Faltam enviar 4 un.", "Ainda não recebido.", "Há um estorno a confirmar."]);
    expect(orderAlerts({ history: [entry({ metric: "received", kind: "PAYMENT" })], pendingRefunds: [], pendingUnits: 0, status: "FULFILLED" })).toEqual([]);
  });
  it("a linha explica o registro", () => {
    const record = { kind: "SHIPMENT" as const, units: 3, orderUnits: 6, damagedUnits: 0, method: null };
    expect(recordNote("shipped", record)).toEqual({ text: "Envio parcial, 3 de 6 un.", tone: "var(--warning)" });
    expect(recordNote("shipped", { ...record, units: 6 }).text).toBe("6 un.");
    expect(recordNote("returned", { ...record, kind: "RETURN", damagedUnits: 1 }).text).toBe("3 un., 1 com avaria");
    expect(recordNote("received", { ...record, kind: "POS_REFUND", method: "PIX" }).text).toBe("Estorno confirmado, Pix");
    expect(listText("received", { records: 17, refunds: 2 }, "R$ 10,00")).toBe("17 recebimentos e 2 estornos, R$ 10,00 líquidos");
    expect(listText("shipped", { records: 1, refunds: 0 }, "R$ 10,00")).toBe("1 envio, R$ 10,00");
  });
  it("o tempo parado nunca inventa data", () => {
    expect(agingText({ class: "STAGNANT", daysWithoutSale: 1200, daysSinceCreated: 2000 })).toBe("1.200 dias sem venda");
    expect(agingText({ class: "NEVER_SOLD", daysWithoutSale: null, daysSinceCreated: 200 })).toBe("Nunca vendido");
    expect(agingText({ class: "NEW", daysWithoutSale: null, daysSinceCreated: 1 })).toBe("Cadastrado há 1 dia");
  });
});

describe("Indicadores: contrato da tela", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const screen = ["../../pages/CommercialInsightsPage.tsx", "./SalesMonth.tsx", "./DailyBars.tsx", "./ValueOrigin.tsx", "./IdleStock.tsx", "./FigureFilter.tsx"].map(read).join("\n");
  it("tem leituras próprias: a consulta do Dashboard fica só no Dashboard", () => {
    expect(screen).not.toContain("commerce.insights");
    for (const path of ["../DashboardOverview.tsx", "../../pages/ExecutiveDashboard.tsx"]) expect(read(path)).not.toContain("salesIndicator");
    expect(read("../../pages/ExecutiveDashboard.tsx")).toContain("commerce.insights");
  });
  it("só consulta e não guarda uma segunda interface", () => {
    expect(screen).not.toContain("useMutation");
    expect(screen).not.toContain("isPremiumSkinEnabled");
  });
});
