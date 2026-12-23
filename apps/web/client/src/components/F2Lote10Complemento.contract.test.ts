import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isMaskedDocument, sharedPhoneMessage, canReadCustomerDocument } from "../lib/customer-identity";
import { customerSchema } from "../lib/validations";
import { describeMergeMoves } from "./customers/CustomerDuplicatesDialog";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 10 (complemento) — documento, telefone compartilhado e unificação", () => {
  it("restricts the document to admins and managers in the API and keeps masked values out of edits", () => {
    const api = read("../api/src/customers/customer-document.ts");
    expect(api).toContain("new Set(['ADMIN', 'MANAGER'])");
    const controller = read("../api/src/customers/customers.controller.ts");
    expect(controller.match(/presentCustomerForRole\(/g)?.length).toBeGreaterThanOrEqual(5);
    expect(read("../api/src/customers/customers.service.ts")).toContain("CUSTOMER_DOCUMENT_FORBIDDEN");
    expect(canReadCustomerDocument("MANAGER")).toBe(true);
    expect(canReadCustomerDocument("STAFF")).toBe(false);
    expect(isMaskedDocument("***.***.***-25")).toBe(true);
    expect(isMaskedDocument("52998224725")).toBe(false);
    expect(customerSchema.safeParse({ name: "Maria", phone: "11988881000", cpfCnpj: "***.***.***-25" }).success).toBe(true);
    const modal = read("client/src/components/EditCustomerModal.tsx");
    expect(modal).toContain("disabled={documentLocked}");
    expect(modal).toContain("onClick={() => void submit()}");
  });

  it("asks before sharing a phone instead of forbidding it", () => {
    expect(sharedPhoneMessage({ message: "Este telefone já está no cadastro de Maria.", data: { upstreamCode: "CUSTOMER_PHONE_SHARED" } })).toContain("Maria");
    expect(sharedPhoneMessage({ message: "outro", data: { upstreamCode: "CUSTOMER_CONCURRENT_MODIFICATION" } })).toBeNull();
    for (const file of ["client/src/components/CreateCustomerModal.tsx", "client/src/components/EditCustomerModal.tsx"]) {
      const source = read(file);
      expect(source).toContain("allowSharedPhone: true");
      expect(source).toContain("Usar o mesmo telefone");
    }
    const migration = read("../../prisma/migrations/20270105090000_customer_shared_phone_and_merge/migration.sql");
    expect(migration).toContain('DROP INDEX "Customer_orgId_phone_key"');
    expect(migration).toContain('CREATE INDEX "Customer_orgId_phone_idx"');
    expect(read("../api/src/whatsapp/whatsapp.service.ts")).toContain("exact.length === 1 ? exact[0] : null");
  });

  it("merges duplicates only as admin, with preview, confirmation and a link from the merged record", () => {
    const router = read("server/routers/customers.ts");
    expect(router).toContain("mergePreview: adminProcedure");
    expect(router).toContain("merge: adminProcedure");
    expect(router).toContain("confirm: z.literal(true)");
    const controller = read("../api/src/customers/customers.controller.ts");
    expect(controller).toMatch(/@Get\(':id\/merge-preview'\)\s*@Roles\('ADMIN'\)/);
    expect(controller).toMatch(/@Post\(':id\/merge'\)\s*@Roles\('ADMIN'\)/);
    expect(read("../api/src/customers/customer-merge.service.ts")).toContain("FOR UPDATE");
    expect(describeMergeMoves({ serviceOrders: 2, charges: 1, timelineEvents: 0 })).toEqual(["2 O.S.", "1 cobranças"]);
    expect(read("client/src/components/customers/CustomersPremium.tsx")).toContain("Abrir cliente principal");
    expect(read("client/src/pages/CustomersPage.tsx")).toContain('canMerge={role === "ADMIN"}');
  });
});
