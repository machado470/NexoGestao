import { formatRecordedMoney } from "@/lib/organization-locale";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("./FinancesPage.tsx", import.meta.url),
  "utf8"
);
/**
 * Lote E: recebimento e cancelamento saíram da página para o componente compartilhado com a tela
 * de OS (`useChargeSettlement`). As garantias do pagamento são verificadas no componente, e a
 * página não pode voltar a ter uma segunda implementação.
 */
const settlement = readFileSync(
  new URL("../components/ChargeSettlementDialogs.tsx", import.meta.url),
  "utf8"
);

describe("FinancesPage authoritative finance contract", () => {
  it("consome carteira, indicadores e fila oficiais sem motor financeiro local", () => {
    expect(source).toContain("finance.charges.list.useQuery");
    expect(source).toContain("finance.charges.stats.useQuery");
    expect(source).toContain("finance.operationalQueue.useQuery");
    for (const forbidden of [
      "computeDaysOverdue",
      "computeDaysUntilDue",
      "getFinanceOperationalStatus",
      "getChargePriority",
      "getChargeRisk",
      "getChargePrimaryAction",
      "aggregateOperationalHealth",
      "compareOperationalPriority",
      "Date.now()",
      "new Date()",
      "overdueCount >=",
      "overdueDays >=",
      "amountCents >= 500000",
    ])
      expect(source).not.toContain(forbidden);
  });

  it("mostra ausência honestamente e preserva retry independente", () => {
    expect(source).toContain('"Moeda ou valor indisponível"');
    expect(source).toContain('"Atraso não calculado"');
    expect(source).toContain('"Não classificada"');
    expect(source).toContain('"Não informado"');
    expect(source).toContain('"Sem recomendação oficial"');
    expect(source).toContain("Sua sessão continua válida");
    expect(source).toContain("Indicadores indisponíveis");
    expect(source).toContain("Fila indisponível");
  });

  it("envia pagamento exato e idempotente sem identidade do navegador", () => {
    expect(settlement).toContain("amountCents: exactAmount");
    expect(settlement).toContain("createManualPaymentFlow()");
    for (const file of [source, settlement]) {
      expect(file).not.toMatch(/\borgId\s*:/);
      expect(file).not.toMatch(/\brole\s*:/);
    }
  });

  it("usa os diálogos compartilhados com a OS, sem segunda implementação (Lote E)", () => {
    expect(source).toContain("useChargeSettlement({ refresh })");
    expect(source).toContain("{settlement.dialogs}");
    expect(source).toContain("settlement.openCancellation(charge)");
    for (const duplicate of [
      "finance.charges.pay.useMutation",
      "finance.charges.cancel.useMutation",
      "createManualPaymentFlow",
      "parseManualPaymentCents",
      "useFormDiscardGuard",
      "cancellationReason",
    ])
      expect(source).not.toContain(duplicate);
  });

  it("usa composição, tabela, filtros e formulários modais canônicos", () => {
    for (const primitive of [
      "AppPageShell",
      "AppOperationalHeader",
      "AppSectionBlock",
      "AppFiltersBar",
      "AppDataTable",
      "AppStatusBadge",
    ])
      expect(source).toContain(primitive);
    // Formulários modais canônicos: nos diálogos compartilhados.
    for (const primitive of ["AppForm", "AppField", "AppFieldGroup", "AppFormActions", "FormModal"])
      expect(settlement).toContain(primitive);
    expect(source).not.toMatch(/className="fixed\s+inset/);
    expect(source).not.toContain("window.prompt");
    expect(settlement).not.toContain("window.prompt");
  });

  it("mantém zero distinto de indisponibilidade e usa formatação monetária canônica", () => {
    expect(source).toContain("return formatRecordedMoney(value, currency");
    expect(formatRecordedMoney(0, "BRL").replace(/\s/g, "")).toBe("R$0,00");
    expect(formatRecordedMoney(1000, "USD")).toContain("US$");
    expect(formatRecordedMoney(undefined, "BRL", "Indisponível")).toBe("Indisponível");
    expect(formatRecordedMoney(1000, undefined, "Indisponível")).toBe("Indisponível");
    expect(source).toContain('typeof (metric as any)?.count === "number"');
    expect(source).not.toMatch(
      /(?:amountCents|balanceCents|paidAmountCents)\s*\|\|\s*0/
    );
  });

  it("preserva a ordem oficial e não introduz Billing ou armazenamento local", () => {
    expect(source).toContain("queue.map(");
    expect(source).not.toContain("queue.sort(");
    expect(source).not.toMatch(
      /billing\.(?:status|plans|limits)|checkout|subscriptionStatus/i
    );
    for (const file of [source, settlement]) expect(file).not.toMatch(/localStorage|sessionStorage/);
  });

  it("preserva os dados após erro e fecha somente depois da confirmação do backend", () => {
    expect(settlement).toContain("pay.mutateAsync(payload)");
    expect(settlement).toMatch(/onConfirmed: result => \{\s*setPaying\(null\)/);
    expect(settlement).toContain(
      'outcome.status === "confirmed" && !outcome.refreshed'
    );
    expect(settlement).toContain(
      "Não foi possível confirmar o resultado do pagamento."
    );
    expect(settlement).toContain(
      'aria-describedby={paymentError ? "settlement-payment-error" : undefined}'
    );
    expect(settlement).toContain("initialFocusRef={paymentInputRef}");
  });

  it("usa cartões nas larguras intermediárias Premium e preserva tabelas amplas e fallback legado", () => {
    expect(source).toContain("const premiumSkin = isPremiumSkinEnabled()");
    expect(source).toContain("grid min-w-0 gap-3 lg:grid-cols-2 2xl:hidden");
    expect(source).toContain("hidden min-w-0 2xl:block");
    expect(source).toContain('"space-y-3 md:hidden"');
    expect(source).toContain('"hidden md:block"');
    expect(source.match(/className=\{cardListClass\}/g)).toHaveLength(2);
    expect(source.match(/className=\{tableListClass\}/g)).toHaveLength(2);
    expect(source).toContain("visibleCharges.length} de {charges.length} cobranças carregadas");
    expect(source).toContain('setSearch(""); setStatus("all");');
    expect(source).toContain("formatRecordedTotal((metric as any)?.amountCents, stats?.currencies, currency)");
  });

  it("só navega quando a fila fornece alvo oficial", () => {
    expect(source).toContain('recommendedActionTarget === "CUSTOMER"');
    expect(source).toContain('recommendedActionTarget === "CHARGE"');
    expect(source).not.toContain("customerById");
    expect(source).not.toContain("serviceOrderById");
  });
});
