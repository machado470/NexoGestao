import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { PRESENTATION_LABELS, presentationLabel } from "./presentation-labels";
describe("labels preserve technical contracts", () => {
  it.each([
    ["UNKNOWN", "Não informado"],
    ["NORMAL", "Operação normal"],
    ["CUSTOMER_UPDATED", "Cliente atualizado"],
    ["SHIPMENT_TRACKING_UPDATED", "Rastreio do envio corrigido"],
    ["Shipment", "Envio"],
    ["UNDER_CAPACITY", "Abaixo da capacidade"],
    ["UNAVAILABLE_NOW", "Indisponível agora"],
    ["UNAVAILABLE_SOON", "Indisponível em breve"],
  ])("translates %s for display only", (code, label) => {
    expect(presentationLabel(code)).toBe(label);
  });
  it("names every audited PDV event (Comercial · Lote 7)", () => {
    const source = ["pos", "pos-refunds", "pos-reports"].map(file => readFileSync(new URL(`../../../../api/src/commerce/${file}.ts`, import.meta.url), "utf8")).join("\n");
    const audited = [...new Set([...source.matchAll(/action: ([^,\n]+(?:\? [^,\n]+)?),/g)].flatMap(match => [...match[1].matchAll(/"((?:POS|CASH)_[A-Z_]+)"/g)].map(code => code[1])))];
    expect(audited).toEqual(expect.arrayContaining(["POS_SALE_COMPLETED", "POS_REFUND_CANCELED", "CASH_SESSION_CLOSED", "CASH_WITHDRAWAL_RECORDED", "CASH_REPORT_EXPORTED"]));
    expect(audited.filter(code => !PRESENTATION_LABELS[code])).toEqual([]);
    expect(presentationLabel("CashRegisterSession")).toBe("Caixa");
  });
  it("names every audited operation of the order closing (Comercial · Lote A)", () => {
    const source = ["commerce/order-cancel", "commerce/order-closing", "commerce/sales-orders", "finance/order-charges", "payments/payments.service"].map(file => readFileSync(new URL(`../../../../api/src/${file}.ts`, import.meta.url), "utf8")).join("\n");
    const audited = [...new Set([...source.matchAll(/action: ([^\n]+?)entityType/g)].flatMap(match => [...match[1].matchAll(/["']([A-Z_]+)["']/g)].map(code => code[1])))];
    expect(audited).toEqual(expect.arrayContaining(["SALES_ORDER_CANCELED", "SALES_ORDER_ITEMS_CANCELED", "SALES_ORDER_RETURNED", "SALES_ORDER_CUSTOMER_SET", "CHARGE_ADJUSTED", "PAYMENT_LINK_ISSUED", "PAYMENT_LINK_CLOSED"]));
    expect(audited.filter(code => !(code in PRESENTATION_LABELS))).toEqual([]);
  });
  it("names membership, session and stock events seen in the audit list", () => {
    for (const code of ["EXECUTION_STARTED", "QUOTE_UPDATED", "ORGANIZATION_MEMBER_ACCESS_UPDATED", "INVITE_ACCEPTED", "SERVICE_CATALOG_CHANGED", "SESSION_REVOKED", "INVENTORY_PRODUCT_UPDATED"]) expect(presentationLabel(code)).not.toContain("Não reconhecido");
  });
  it("keeps unknown values readable and accepts absent metadata", () => {
    expect(presentationLabel("NEW_EVENT")).toBe("Não reconhecido (NEW_EVENT)");
    expect(presentationLabel(null)).toBe("Não informado");
    expect(presentationLabel(12)).toBe("12");
    expect(presentationLabel("Nome da pessoa")).toBe("Nome da pessoa");
  });
});
