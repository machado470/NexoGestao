import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReceivedByOrigin } from "@shared/pos";
import { ReceivedByOriginSection } from "./ReceivedByOriginSection";

const data: ReceivedByOrigin = {
  total: {
    paidAmountCents: 500,
    posReceipts: { origin: "POS", receivedCents: 3350, paymentsCount: 3, refundedCents: 1950, pendingRefundCents: 400, pendingRefundCount: 1, netCents: 1400 },
    receivedByOrigin: [{ origin: "CHARGES", netCents: 500 }, { origin: "POS", netCents: 1400 }],
    totalReceivedAmountCents: 1900,
    kpiSource: "LEGACY",
    currency: "BRL",
    otherCurrencies: [],
    reconciled: false,
  },
  currentMonth: { month: "2026-12", netAmountCents: 500, posAmountCents: 3350, posRefundedAmountCents: 1950, posNetAmountCents: 1400, totalNetAmountCents: 1900 },
};

describe("Recebimentos V9", () => {
  it("exibe o total oficial e mantém alertas de reembolso e divergência", () => {
    const html = renderToStaticMarkup(<ReceivedByOriginSection data={data} loading={false} error={false} />);
    expect(html).toContain("19,00");
    expect(html).toContain("2026-12");
    expect(html).toContain("ainda não descontados");
    expect(html).toContain("Documentos e razão divergem");
    expect(html).toContain("não é saldo bancário");
  });
  it("não inventa moeda quando o contrato não a informa", () => {
    const html = renderToStaticMarkup(<ReceivedByOriginSection data={{...data, total: {...data.total, currency: undefined}}} loading={false} error={false} />);
    expect(html).toContain("Moeda ou valor não informado");
    expect(html).not.toContain("19,00");
  });
  it("distingue erro de saldo zerado", () => {
    const html = renderToStaticMarkup(<ReceivedByOriginSection loading={false} error={true} />);
    expect(html).toContain("indisponíveis");
    expect(html).not.toContain("0,00");
  });
});
