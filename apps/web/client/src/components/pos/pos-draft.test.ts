import { describe, expect, it } from "vitest";
import { draftKey, freshSale, readDraft, writeDraft, type StoredSale } from "./pos-draft";
import { addProduct } from "./pos-rules";

const id = "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e", HOUR = 3_600_000;
const memory = () => {
  const items = new Map<string, string>();
  return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) };
};
const withItem = (): StoredSale => { const fresh = freshSale(); return { ...fresh, sale: { ...addProduct(fresh.sale, { productId: id, sku: "A", name: "A", priceCents: 100, available: 2 }), split: { CASH: "1,00" } } }; };
const sent = (): StoredSale => { const draft = withItem(); return { ...draft, attempt: { totalCents: 100, payload: { entryKey: draft.key, expectedCurrency: "BRL", lines: [{ productId: id, quantity: 1 }], payments: [{ method: "CASH", amountCents: 100 }] } } }; };

describe("Comercial · Lote 7 — venda guardada no navegador", () => {
  const key = draftKey("org-1", "user-1");
  it("comes back equal after a reload, only for the same person and company", () => {
    const store = memory(), draft = withItem();
    expect(writeDraft(key, draft, store)).toBe(true);
    expect(readDraft(key, store)).toEqual(draft);
    expect(readDraft(draftKey("org-1", "user-2"), store)).toBeNull();
    expect(readDraft(draftKey("org-2", "user-1"), store)).toBeNull();
  });
  it("expires in 12 hours, except when an attempt still needs to be checked", () => {
    const store = memory();
    writeDraft(key, withItem(), store, 0);
    expect(readDraft(key, store, 11 * HOUR)).not.toBeNull();
    expect(readDraft(key, store, 13 * HOUR)).toBeNull();
    const attempt = sent();
    writeDraft(key, attempt, store, 0);
    expect(readDraft(key, store, 200 * HOUR)?.attempt?.payload.entryKey).toBe(attempt.key);
    writeDraft(key, { ...withItem(), uncertain: true }, store, 0);
    expect(readDraft(key, store, 200 * HOUR)?.uncertain).toBe(true);
  });
  it("leaves nothing behind after the sale and ignores damaged or missing storage", () => {
    const store = memory();
    writeDraft(key, withItem(), store);
    writeDraft(key, freshSale(), store);
    expect(store.items.size).toBe(0);
    store.setItem(key, "{quebrado");
    expect(readDraft(key, store)).toBeNull();
    store.setItem(key, JSON.stringify({ ...withItem(), v: 9, savedAt: 0 }));
    expect(readDraft(key, store)).toBeNull();
    expect(readDraft(key, null)).toBeNull();
    expect(writeDraft(key, withItem(), null)).toBe(false);
    expect(writeDraft(key, withItem(), { ...store, setItem: () => { throw new Error("cheio"); } })).toBe(false);
  });
});
