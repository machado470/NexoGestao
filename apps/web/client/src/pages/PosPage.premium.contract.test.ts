import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pos = readFileSync(new URL("./PosPage.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

describe("Premium POS presentation", () => {
  it("preserves legacy layout and displays the authoritative current session status", () => {
    expect(pos).toContain('data-sales={premiumSkin ? "premium" : undefined}');
    expect(pos).toContain("<AppPageHeader");
    expect(pos).toContain("nexo-dash-hero");
    expect(pos).toContain("trpc.pos.currentSession.useQuery");
    expect(pos).toContain('current.isError ? "Caixa indisponível"');
    expect(pos).toContain('session ? "Caixa aberto" : "Caixa fechado"');
    expect(css).toContain('[data-sales="premium"]');
  });

  it("reuses the existing cart and checkout calculations, permissions and idempotency", () => {
    for (const marker of ["cartTotals(cart, discountCents)", "settlePayments(payments, totals.totalCents)", "trpc.pos.sell.useMutation()", "entryKey,", "expectedCurrency: currency", "payments: settled.payload", "PosReceiptButton", "searchRef.current?.focus()", 'can(role, "pos:supervise")']) {
      expect(pos).toContain(marker);
    }
    expect(pos).toContain("disabled={sell.isPending || !cart.length || Boolean(settled.error)}");
    expect(pos).toContain("cart.reduce((sum, line) => sum + line.quantity, 0)");
  });

  it("does not add expected cash values to the premium header and keeps blind closure", () => {
    const header = pos.slice(pos.indexOf('<section aria-label="PDV"'), pos.indexOf("<OpenCashForm"));
    expect(header).not.toContain("expectedCashCents");
    expect(header).not.toContain("session.cash");
    expect(header).not.toContain("totalSoldCents");
    expect(pos).toContain("trpc.pos.recordMovement.useMutation()");
    expect(pos).toContain("trpc.pos.closeSession.useMutation()");
    expect(pos).toContain("countedCashCents: cents");
    expect(pos).toContain("Conte o dinheiro da gaveta antes de ver o esperado.");
    expect(pos).toContain("session.cash ? <CashSummary");
    expect(pos).toContain("supervisor ? <PendingRefundsSection");
    expect(pos).toContain("supervisor ? <CashReportSection");
  });

  it("keeps the sale mounted while the cash drawer is consulted and protects an open cart", () => {
    expect(pos).toContain('panelProps("sale")');
    expect(pos).toContain("hidden: view !== key");
    expect(pos).toContain("dirty: cart.length > 0");
    expect(pos).toContain("guardNavigation: true");
  });

  it("charges exactly the current total when a single method is chosen", () => {
    expect(pos).toContain("amount: centsInput(totals.totalCents)");
    expect(pos).toContain("const payments: PaymentDraft[] = autoMethod");
  });
});
