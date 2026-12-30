import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pickDrawer } from "./ReturnForm";

const read = (path: string) => readFileSync(`client/src/${path}`, "utf8");
const page = read("pages/PosPage.tsx"), sell = read("components/pos/SellPanel.tsx"), refund = read("components/pos/ReturnForm.tsx"), css = read("index.css");

describe("Comercial · Lote 7 — PDV", () => {
  it("records the attempt before sending and only leaves a doubt through the check", () => {
    expect(sell.indexOf("save(trying);")).toBeGreaterThan(0);
    expect(sell.indexOf("save(trying);")).toBeLessThan(sell.indexOf("sell.mutateAsync(payload)"));
    expect(sell).toContain("if (!wasRefused(failure)) save({ ...trying, uncertain: true });");
    // Sem rede, nenhuma escrita do PDV fica na fila para sair sozinha depois.
    for (const file of ["SellPanel", "ReturnForm", "SaleDetail", "MyRegister", "CloseRegister", "Movements"]) {
      const text = read(`components/pos/${file}.tsx`);
      expect(text.match(/\.useMutation\(/g)?.length).toBe(text.match(/useMutation\(\{ networkMode: "always" \}\)/g)?.length);
    }
  });
  it("keeps the sale mounted while other parts of the PDV are open", () => {
    expect(page).toContain('{panel("sell", register(() => (');
    expect(page).not.toMatch(/panel\("sell", view/);
  });
  it("returns and refunds in one request, with the amount decided by the server", () => {
    expect(refund).toContain("expectedCents: quote.data!.totalCents");
    expect(refund).not.toMatch(/method:/);
  });
  it("takes cash from the person's own register when it is enough, otherwise from one that is", () => {
    const parts = [{ method: "CASH" as const, amountCents: 500 }];
    const drawer = (sessionId: string, own: boolean, enough: boolean) => ({ sessionId, own, enough, operatorName: null });
    expect(pickDrawer({ parts, drawers: [drawer("a", false, true), drawer("b", true, true)] }, "").drawer?.sessionId).toBe("b");
    expect(pickDrawer({ parts, drawers: [drawer("a", false, true), drawer("b", true, false)] }, "").drawer?.sessionId).toBe("a");
    expect(pickDrawer({ parts, drawers: [drawer("a", false, true), drawer("b", true, true)] }, "a").drawer?.sessionId).toBe("a");
    expect(pickDrawer({ parts: [{ method: "PIX", amountCents: 500 }], drawers: [drawer("a", true, true)] }, "")).toMatchObject({ cash: false, drawer: undefined });
  });
  it("has one PDV only: the previous screens are gone", () => {
    for (const file of ["pages/posCart.ts", "pages/PosRefunds.tsx", "pages/CashReportSection.tsx", "pages/PosReceipt.tsx", "components/pos/PosTerminal.tsx"]) expect(existsSync(`client/src/${file}`)).toBe(false);
    expect(page).not.toMatch(/usePremiumSkin|premiumSkin/);
    expect(css.match(/\.pos-mobile-summary \{ left: auto/)).toBeNull();
  });
});
