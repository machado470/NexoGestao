import { describe, expect, it } from "vitest";
import { refundCeiling, refundableMethods } from "./PosRefunds";

const info = {
  orderId: "o", receiptNumber: "PDV-1", currency: "BRL", totalCents: 2350, refunds: [], lines: [],
  byMethod: [{ method: "CASH", paidCents: 1350, refundedCents: 1350 }, { method: "PIX", paidCents: 1000, refundedCents: 600 }, { method: "CARD", paidCents: 500, refundedCents: 0 }],
  returns: [{ id: "r1", createdAt: "x", reason: "x", creditCents: 2000, refundedCents: 1950, remainingCents: 50 }, { id: "r2", createdAt: "x", reason: "x", creditCents: 1000, refundedCents: 0, remainingCents: 1000 }],
} as any;

describe("POS refund limits in the screen (ADR 0005 phase 1)", () => {
  it("offers only methods with paid value left", () => {
    expect(refundableMethods(info)).toEqual([{ method: "PIX", availableCents: 400 }, { method: "CARD", availableCents: 500 }]);
  });
  it("caps the refund by the returned value and by what was paid in the method", () => {
    expect(refundCeiling(info, "r1", "PIX")).toBe(50); // return remaining
    expect(refundCeiling(info, "r2", "PIX")).toBe(400); // paid in Pix
    expect(refundCeiling(info, "r2", "CASH")).toBe(0); // cash fully refunded
    expect(refundCeiling(info, "unknown", "CARD")).toBe(0);
  });
});
