import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/trpc", () => ({ trpc: {} }));

import { createManualPaymentFlow } from "@/lib/manual-payment-flow";
import {
  isChargeSettleable,
  pickServiceOrderCharge,
  paymentFailureMessage,
  submitSettlementCancellation,
  submitSettlementPayment,
} from "./ChargeSettlementDialogs";

// FI-1, decisão 5.4: recebimento e cancelamento da cobrança na tela de OS, pré-requisito do MOD-06b.
// Mesmos contratos da tela Finanças, pelo BFF existente.
const charge = { id: "ch_1", status: "PENDING", balanceCents: 12345, currency: "BRL", updatedAt: "2026-12-09T10:00:00.000Z" };
const confirmation = (idempotent = false) => ({ ok: true as const, paymentId: "pay_1", idempotent });
const trpcError = (code: string, message: string) => Object.assign(new Error(message), { data: { code } });

describe("isChargeSettleable", () => {
  it("só cobrança pendente ou vencida aceita recebimento ou cancelamento", () => {
    expect(isChargeSettleable({ id: "1", status: "PENDING" })).toBe(true);
    expect(isChargeSettleable({ id: "1", status: "overdue" })).toBe(true);
    for (const status of ["PAID", "CANCELED", "", undefined]) expect(isChargeSettleable({ id: "1", status })).toBe(false);
    expect(isChargeSettleable({ id: "", status: "PENDING" })).toBe(false);
    expect(isChargeSettleable(null)).toBe(false);
  });
});

describe("submitSettlementPayment", () => {
  it("envia o valor exato em centavos, o método e uma chave de idempotência; fecha só depois da confirmação", async () => {
    const pay = vi.fn().mockResolvedValue(confirmation());
    const refresh = vi.fn().mockResolvedValue(true);
    const onConfirmed = vi.fn();
    const outcome = await submitSettlementPayment({ charge, amountInput: "12345", method: "PIX", flow: createManualPaymentFlow(() => "key-1"), pay, refresh, onConfirmed });
    expect(pay).toHaveBeenCalledWith({ chargeId: "ch_1", amountCents: 12345, method: "PIX", idempotencyKey: "key-1" });
    expect(onConfirmed).toHaveBeenCalledWith(confirmation());
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ status: "confirmed", refreshed: true });
  });

  it("valor que não é inteiro positivo em centavos não é enviado", async () => {
    for (const amountInput of ["", "0", "12,50", "-5", "1e3", "abc"]) {
      const pay = vi.fn();
      const outcome = await submitSettlementPayment({ charge, amountInput, method: "PIX", flow: createManualPaymentFlow(), pay, refresh: vi.fn(), onConfirmed: vi.fn() });
      expect(outcome).toEqual({ status: "invalid", message: "Informe um valor inteiro maior que zero, em centavos." });
      expect(pay).not.toHaveBeenCalled();
    }
  });

  it("falha mantém o formulário aberto e a nova tentativa reaproveita a mesma chave (sem pagamento duplicado)", async () => {
    const pay = vi.fn().mockRejectedValueOnce(new Error("rede")).mockResolvedValueOnce(confirmation(true));
    const onConfirmed = vi.fn();
    const flow = createManualPaymentFlow((() => { let n = 0; return () => `key-${++n}`; })());
    const first = await submitSettlementPayment({ charge, amountInput: "100", method: "CASH", flow, pay, refresh: vi.fn().mockResolvedValue(true), onConfirmed });
    expect(first).toEqual({ status: "failed", message: "Não foi possível confirmar o resultado do pagamento. Mantenha os dados e tente novamente." });
    expect(onConfirmed).not.toHaveBeenCalled();
    const second = await submitSettlementPayment({ charge, amountInput: "100", method: "CASH", flow, pay, refresh: vi.fn().mockResolvedValue(true), onConfirmed });
    expect(second.status).toBe("confirmed");
    expect(pay.mock.calls.map(([payload]) => payload.idempotencyKey)).toEqual(["key-1", "key-1"]);
  });

  it("recusa do serviço mostra a mensagem dele; atualização que falha não desfaz a confirmação", async () => {
    expect(paymentFailureMessage(trpcError("CONFLICT", "Saldo menor que o valor informado."))).toBe("Saldo menor que o valor informado.");
    expect(paymentFailureMessage(trpcError("INTERNAL_SERVER_ERROR", "stack"))).toBe("Não foi possível confirmar o resultado do pagamento. Mantenha os dados e tente novamente.");
    const outcome = await submitSettlementPayment({
      charge, amountInput: "10", method: "PIX", flow: createManualPaymentFlow(),
      pay: vi.fn().mockResolvedValue(confirmation()), refresh: vi.fn().mockRejectedValue(new Error("x")), onConfirmed: vi.fn(),
    });
    expect(outcome).toEqual({ status: "confirmed", refreshed: false });
  });
});

describe("submitSettlementCancellation", () => {
  it("exige motivo auditável de 3+ caracteres", async () => {
    const cancel = vi.fn();
    for (const reasonInput of ["", "  ", " ab "]) {
      expect(await submitSettlementCancellation({ charge, reasonInput, cancel, refresh: vi.fn() })).toEqual({ status: "invalid", message: "Informe um motivo com pelo menos 3 caracteres." });
    }
    expect(cancel).not.toHaveBeenCalled();
  });

  it("envia o motivo normalizado e a versão lida da cobrança (concorrência otimista)", async () => {
    const cancel = vi.fn().mockResolvedValue({ ok: true });
    const outcome = await submitSettlementCancellation({ charge, reasonInput: "  Serviço refeito sem custo  ", cancel, refresh: vi.fn().mockResolvedValue(true) });
    expect(cancel).toHaveBeenCalledWith({ chargeId: "ch_1", cancellationReason: "Serviço refeito sem custo", expectedUpdatedAt: "2026-12-09T10:00:00.000Z" });
    expect(outcome).toEqual({ status: "done", refreshed: true });
  });

  it("falha do serviço mantém o diálogo com a mensagem", async () => {
    const outcome = await submitSettlementCancellation({ charge, reasonInput: "motivo", cancel: vi.fn().mockRejectedValue(new Error("Cobrança alterada por outra pessoa.")), refresh: vi.fn() });
    expect(outcome).toEqual({ status: "failed", message: "Cobrança alterada por outra pessoa." });
  });
});

describe("contratos de reaproveitamento (sem rota nova, sem motor paralelo)", () => {
  const component = readFileSync(new URL("./ChargeSettlementDialogs.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../pages/ServiceOrdersPage.tsx", import.meta.url), "utf8");

  it("o componente usa só os procedimentos existentes do BFF e o fluxo oficial de pagamento", () => {
    expect(component).toContain("trpc.finance.charges.pay.useMutation()");
    expect(component).toContain("trpc.finance.charges.cancel.useMutation()");
    expect(component).toContain("createManualPaymentFlow()");
    expect(component).not.toMatch(/nexoFetch|fetch\(/);
    expect(component).not.toContain("window.prompt");
    for (const primitive of ["FormModal", "AppForm", "AppField", "AppFieldGroup", "AppFormActions"]) expect(component).toContain(primitive);
  });

  it("a tela de OS oferece as duas ações só a quem já pode atualizar o financeiro e só para cobrança em aberto", () => {
    expect(page).toContain("useChargeSettlement(");
    expect(page).toContain("canManageFinance && isChargeSettleable(selectedSettlementCharge)");
    expect(page).toContain("Registrar recebimento");
    expect(page).toContain("Cancelar cobrança");
    expect(page).toContain("{settlement.dialogs}");
    expect(page).not.toContain("finance.charges.pay.useMutation");
    expect(page).not.toContain("finance.charges.cancel.useMutation");
  });
});

describe("pickServiceOrderCharge (cobrança da OS fora da primeira página global)", () => {
  const old = { id: "c-old", serviceOrderId: "os-1", status: "PAID", updatedAt: "2026-01-01T00:00:00Z" };
  const recent = { id: "c-new", serviceOrderId: "os-1", status: "PENDING", updatedAt: "2026-02-01T00:00:00Z" };

  it("usa a consulta dedicada mesmo quando a lista global não tem a cobrança da OS", () => {
    expect(pickServiceOrderCharge("os-1", [recent], undefined)).toBe(recent);
  });

  it("entre as cobranças da OS, escolhe a mais recente, como o mapa da página", () => {
    expect(pickServiceOrderCharge("os-1", [recent, old], null)).toBe(recent);
    expect(pickServiceOrderCharge("os-1", [old, recent], null)).toBe(recent);
  });

  it("ignora cobranças de outra OS na resposta", () => {
    const other = { id: "c-x", serviceOrderId: "os-2", status: "PENDING", updatedAt: "2026-03-01T00:00:00Z" };
    expect(pickServiceOrderCharge("os-1", [other], null)).toBeNull();
  });

  it("sem resposta da consulta dedicada, usa a da lista global", () => {
    expect(pickServiceOrderCharge("os-1", undefined, old)).toBe(old);
    expect(pickServiceOrderCharge("os-1", null, null)).toBeNull();
  });
});

describe("contrato: cobrança da OS selecionada buscada pelo filtro serviceOrderId", () => {
  const page = readFileSync(new URL("../pages/ServiceOrdersPage.tsx", import.meta.url), "utf8");

  it("consulta dedicada com serviceOrderId, só para quem pode receber", () => {
    expect(page).toMatch(/selectedOrderChargesQuery = trpc\.finance\.charges\.list\.useQuery\(\s*\{ serviceOrderId: String\(selectedOrderId/);
    expect(page).toMatch(/enabled: canManageFinance && Boolean\(selectedOrderId\)/);
  });

  it("a escolha passa pela consulta dedicada e ela é recarregada após o recebimento", () => {
    expect(page).toContain("pickServiceOrderCharge(");
    expect(page).toContain("selectedOrderChargesQuery.refetch({ throwOnError })");
  });
});
