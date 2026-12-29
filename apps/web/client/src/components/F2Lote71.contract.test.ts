import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { paymentTermsHint, purchasePaymentTerms } from "./purchases/purchase-rules";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 7.1 — integridade e evolução financeira", () => {
  it("accepts partial payments up to the balance, in the API and in the settlement dialog", () => {
    const api = read("../api/src/finance/finance.service.ts");
    expect(api).toContain("PAYMENT_AMOUNT_EXCEEDS_BALANCE");
    expect(api).toContain("CHARGE_HAS_PAYMENTS");
    expect(api).toContain("CHARGE_AMOUNT_BELOW_PAID");
    expect(api).not.toContain("PAYMENT_AMOUNT_MISMATCH");
    const dialog = read("client/src/components/ChargeSettlementDialogs.tsx");
    expect(dialog).toContain("amountCents: exactAmount");
    expect(dialog).toContain("exactAmount > input.charge.balanceCents");
    expect(dialog).not.toContain("Pagamento em partes ainda não é aceito");
    expect(read("client/src/pages/FinancesPage.tsx")).toContain("Number(charge.paidAmountCents ?? 0) > 0 ? null");
  });

  it("maps the purchase payment condition without inventing obligations", () => {
    const base = { installments: "1", firstDue: "30", interval: "30" };
    expect(purchasePaymentTerms({ ...base, condition: "" })).toBeUndefined();
    expect(purchasePaymentTerms({ ...base, condition: "PREPAID" })).toEqual({ condition: "PREPAID" });
    expect(purchasePaymentTerms({ ...base, condition: "ON_RECEIPT" })).toEqual({ condition: "ON_RECEIPT", installmentCount: 1, firstDueDays: 30 });
    expect(purchasePaymentTerms({ condition: "ON_RECEIPT", installments: "3", firstDue: "0", interval: "15" })).toEqual({ condition: "ON_RECEIPT", installmentCount: 3, firstDueDays: 0, intervalDays: 15 });
    expect(() => purchasePaymentTerms({ ...base, condition: "ON_RECEIPT", installments: "0" })).toThrow(/Parcelas/);
    expect(paymentTermsHint("")).toMatch(/nenhuma conta a pagar/);
    const api = read("../api/src/commerce/purchases.ts");
    expect(api).toContain("batchKey = `purchase-receipt:${input.receiptId}`");
    expect(api).toContain("treasuryWritesReleased()");
  });

  it("keeps the versioned treasury gate closed and the O.S. creation independent of WhatsApp", () => {
    expect(read("../api/src/finance/treasury-release.ts")).toContain("TREASURY_WRITE_RELEASE_ENABLED: boolean = false");
    expect(read("shared/treasury.ts")).toContain("TREASURY_WRITE_RELEASE_ENABLED: boolean = false");
    expect(read("../api/src/service-orders/service-orders.service.ts")).toContain("service_order_whatsapp_enqueue_failed");
  });
});
