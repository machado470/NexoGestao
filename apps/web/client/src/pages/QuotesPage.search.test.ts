import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const quotesPage = readFileSync("client/src/pages/QuotesPage.tsx", "utf8");

describe("Quote editor searches", () => {
  it("uses the debounced customer search in the customer query", () => {
    expect(quotesPage).toMatch(/customerQuery\s*=\s*useDebouncedValue\(customerSearch\.trim\(\)\)/);
    expect(quotesPage).toMatch(/trpc\.customers\.page\.useQuery\(\s*\{[^}]*\bsearch:\s*customerQuery\b/);
  });

  it("uses the debounced service search in the catalog query", () => {
    expect(quotesPage).toMatch(/serviceQuery\s*=\s*useDebouncedValue\(serviceSearch\.trim\(\)\)/);
    expect(quotesPage).toMatch(/trpc\.serviceCatalog\.list\.useQuery\(\s*\{[^}]*\bq:\s*serviceQuery\b/);
  });
});
