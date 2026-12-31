import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../_core/nexoClient", () => ({ nexoFetch: vi.fn() }));
import { nexoFetch } from "../_core/nexoClient";
import { commerceRouter } from "./commerce";
import { financeRouter } from "./finance";

const fetch = vi.mocked(nexoFetch);
const context = (role: string) => ({ user: { token: "local-audit-token", validated: true, role }, req: { headers: {}, cookies: {} }, res: {} }) as any;
const id = "0b000000-0000-4000-8000-000000000001", line = "0b000000-0000-4000-8000-000000000002";
const money = {
  originalCents: 19000, canceledCents: 7200, returnedCents: 0, netCents: 11800, receivedCents: 0, refundedCents: 0, toChargeCents: 11800, toReturnCents: 0, refundToCheckCents: 0,
  charge: { id: "ch", status: "PENDING", amountCents: 19000, paidCents: 0, correctCents: 11800, suspended: true },
};
const settlement = { orderId: id, money, manualRefundsEnabled: true, link: null, payments: [] };
beforeEach(() => fetch.mockReset());

describe("Comercial · Lote A na BFF", () => {
  it("encaminha a prévia e o cancelamento com a escolha sobre a cobrança e o valor visto", async () => {
    const lines = [{ orderLineId: line, quantity: 4 }];
    fetch.mockResolvedValue({ data: { valueCents: 7200, status: "OPEN", before: { ...money, charge: null }, after: money } });
    expect((await commerceRouter.createCaller(context("ADMIN")).closingPreview({ id, action: "CANCEL", lines })).after.charge?.correctCents).toBe(11800);
    expect(fetch.mock.calls[0].slice(1)).toEqual([`/commerce/sales-orders/${id}/closing-preview`, { method: "POST", body: JSON.stringify({ action: "CANCEL", lines }) }]);
    fetch.mockResolvedValue({ data: {} });
    const body = { entryKey: "chave-unica", reason: "Cliente desistiu", lines, adjustCharge: true, expectedChargeCents: 11800 };
    await commerceRouter.createCaller(context("ADMIN")).cancelSalesOrderItems({ id, ...body }).catch(() => undefined); // a resposta vazia não passa no contrato
    expect(fetch.mock.calls[1][1]).toBe(`/commerce/sales-orders/${id}/cancellations`);
    expect(JSON.parse((fetch.mock.calls[1][2] as any).body)).toEqual(body);
  });

  it("deixa cancelar só o Administrador; ajustar e reembolsar, também o Gerente", async () => {
    fetch.mockResolvedValue({ data: settlement });
    const lines = [{ orderLineId: line, quantity: 1 }];
    for (const role of ["MANAGER", "STAFF"]) {
      const caller = commerceRouter.createCaller(context(role));
      await expect(caller.cancelSalesOrderItems({ id, entryKey: "chave-unica", reason: "Teste", lines, adjustCharge: false })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller.adjustSalesOrderCharge({ id, chargeId: line, expectedChargeCents: 11800 })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(caller.setSalesOrderCustomer({ id, customerId: id, expectedVersion: 0 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    const refund = { paymentId: "p1", entryKey: "chave-unica", amountCents: 5400, refundedOn: "2026-12-31", reason: "Pix devolvido" };
    await expect(financeRouter.createCaller(context("STAFF")).registerRefund(refund)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetch).not.toHaveBeenCalled();
    const manager = financeRouter.createCaller(context("MANAGER"));
    expect((await manager.reconcileCharge({ chargeId: "ch", expectedChargeCents: 11800 })).money.netCents).toBe(11800);
    await manager.registerRefund(refund);
    await manager.undoRefund({ refundId: "r1", reason: "Lançado errado" });
    expect(fetch.mock.calls.map(call => call[1])).toEqual(["/finance/charges/ch/reconcile", "/finance/payments/p1/refunds", "/finance/payments/refunds/r1/reverse"]);
    await expect(manager.registerRefund({ ...refund, refundedOn: "31/12/2026" })).rejects.toThrow();
  });

  it("recusa valores do pedido fora do contrato", async () => {
    fetch.mockResolvedValue({ data: { ...settlement, money: { ...money, netCents: -1 } } });
    await expect(financeRouter.createCaller(context("ADMIN")).orderSettlement({ orderId: id })).rejects.toThrow();
  });
});
