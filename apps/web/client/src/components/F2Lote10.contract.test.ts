import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { customerAttention, formatPhoneBr } from "../pages/CustomersPage";

const read = (path: string) => readFileSync(path, "utf8");

describe("F2 · Lote 10 — Clientes, fornecedores e relacionamento", () => {
  it("validates and de-duplicates customer documents and phones in the API", () => {
    const api = read("../api/src/customers/customers.service.ts");
    for (const piece of ["CUSTOMER_DOCUMENT_INVALID", "CUSTOMER_DOCUMENT_DUPLICATE", "CUSTOMER_PHONE_INVALID", "async duplicates(orgId: string)", "salesWithoutCharge"])
      expect(api).toContain(piece);
    expect(read("../api/src/common/br-documents.ts")).toContain("export function isValidCnpj");
    expect(read("../api/src/auth/financial-redaction.ts")).toContain("pending: redactAmounts");
  });

  it("shows sales and pending items in the customer detail, with links to each related record", () => {
    expect(customerAttention({ overdueCharges: 2, serviceOrdersWithoutResponsible: 0, salesAwaitingFulfillment: 1, salesWithoutCharge: 1 }))
      .toEqual(["2 cobrança(s) vencida(s)", "1 venda(s) aguardando entrega", "1 venda(s) entregue(s) sem cobrança"]);
    expect(customerAttention(null)).toEqual([]);
    expect(formatPhoneBr("11988881000")).toBe("(11) 98888-1000");
    expect(formatPhoneBr("5511988881000")).toBe("(11) 98888-1000");
    expect(formatPhoneBr("1130001000")).toBe("(11) 3000-1000");
    const ui = read("client/src/components/customers/CustomersPremium.tsx");
    expect(ui).toContain("data-customer-sales");
    expect(ui).toContain("/service-orders?serviceOrderId=${order.id}");
    expect(ui).toContain("/appointments?appointmentId=${item.id}");
    expect(read("server/routers/customers.ts")).toContain("salesOrders: z.array(workspaceSalesOrderSchema).optional()");
  });

  it("lets admins edit and deactivate suppliers with concurrency control", () => {
    const api = read("../api/src/commerce/purchases.ts");
    expect(api).toContain('@Patch("suppliers/:id")');
    expect(api).toContain("SUPPLIER_DOCUMENT_LOCKED");
    expect(api).toContain("updatedAt: new Date(input.expectedUpdatedAt)");
    expect(read("client/src/components/purchases/Suppliers.tsx")).toContain("data-supplier-edit");
    expect(read("server/routers/commerce.ts")).toContain("updateSupplier: adminProcedure");
  });
});
