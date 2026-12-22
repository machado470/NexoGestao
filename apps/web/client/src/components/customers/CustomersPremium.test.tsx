import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CustomerOperationsGrid,
  CustomerWallet,
  CustomersPremiumHero,
  PortfolioIndicators,
  customerInitials,
  type CustomerOperations,
  type CustomerRow,
} from "./CustomersPremium";

const premiumSource = readFileSync(new URL("./CustomersPremium.tsx", import.meta.url), "utf8");
const pageSource = readFileSync(new URL("../../pages/CustomersPage.tsx", import.meta.url), "utf8");
const premiumBranch = pageSource.slice(pageSource.indexOf("// ─── Clientes Premium V1"), pageSource.indexOf('<AppPageShell className="customers-page mobile-module-page'));

const noop = () => undefined;
const ops = (overrides: Partial<CustomerOperations> = {}): CustomerOperations => ({
  canEdit: true, onEdit: noop, canSchedule: true, onSchedule: noop, canCreateOrder: true, onCreateOrder: noop,
  canCharge: true, onCharge: noop, canWhatsApp: true, onWhatsApp: noop, canReadFinance: true, onOpenModule: noop, ...overrides,
});
const row: CustomerRow = {
  id: "c1", name: "Ana Lima", contact: "(11) 90000-0000", statusBadges: null, signal: "Sinal oficial",
  nextAction: "Cobrar valores vencidos", nextAppointment: "Sem agenda futura", lastService: "Sem serviço concluído", finance: "R$ 10,00",
};
const walletProps = {
  rows: [row], search: "", onSearch: noop, activeFilter: "all" as const, onActiveFilter: noop, priorityFilter: "all", onPriorityFilter: noop,
  riskFilter: "all", onRiskFilter: noop, onClear: noop, hasFilters: false, resultLabel: "1 cliente na carteira", loading: false, error: null,
  onRetry: noop, emptyAll: false, canCreate: true, onOpen: noop, currentPage: 1, totalItems: 1, pageSize: 8, onPageChange: noop,
};

describe("Clientes Premium V1 — presentation", () => {
  it("uses up to two initials for the avatar", () => {
    expect(customerInitials("Ana Lima Souza")).toBe("AL");
    expect(customerInitials("pedro")).toBe("P");
    expect(customerInitials("   ")).toBe("?");
  });

  it("highlights Novo cliente only when the user can create customers", () => {
    expect(renderToStaticMarkup(<CustomersPremiumHero total="14" canCreate onCreate={noop} />)).toContain("Novo cliente");
    expect(renderToStaticMarkup(<CustomersPremiumHero total="14" canCreate={false} onCreate={noop} />)).not.toContain("Novo cliente");
  });

  it("renders the four portfolio indicators with their scope", () => {
    const html = renderToStaticMarkup(
      <PortfolioIndicators
        onOpen={noop}
        indicators={[
          { key: "registered", label: "Clientes cadastrados", value: "14", note: "toda a carteira" },
          { key: "active", label: "Clientes ativos", value: "12", note: "toda a carteira" },
          { key: "inactive", label: "Clientes inativos", value: "2", note: "toda a carteira" },
          { key: "risk", label: "Clientes em risco", value: "3", note: "risco ou crítico" },
        ]}
      />
    );
    for (const label of ["Clientes cadastrados", "Clientes ativos", "Clientes inativos", "Clientes em risco", "toda a carteira", "risco ou crítico"]) expect(html).toContain(label);
    expect(html).toContain('aria-label="Indicadores da carteira"');
  });

  it("shows only the operations the user may run", () => {
    const all = renderToStaticMarkup(<CustomerOperationsGrid ops={ops()} />);
    for (const label of ["Abrir WhatsApp", "Agendar", "Nova O.S.", "Cobrar", "Editar cadastro"]) expect(all).toContain(label);
    const restricted = renderToStaticMarkup(<CustomerOperationsGrid ops={ops({ canSchedule: false, canCreateOrder: false, canCharge: false, canEdit: false })} />);
    expect(restricted).toContain("Abrir WhatsApp");
    for (const label of ["Agendar", "Nova O.S.", "Cobrar", "Editar cadastro"]) expect(restricted).not.toContain(label);
  });

  it("wallet keeps search, filters, list, table and pagination", () => {
    const html = renderToStaticMarkup(<CustomerWallet {...walletProps} />);
    expect(html).toContain("Nome, telefone ou e-mail");
    expect(html).toContain('aria-label="Situação cadastral"');
    expect(html).toContain("customer-priority-filter");
    expect(html).toContain("customer-risk-filter");
    expect(html).toContain("<table");
    expect(html).toContain('aria-label="Clientes"');
    expect(html).toContain("Ana Lima");
  });

  it("wallet distinguishes loading, error, empty portfolio and empty filter result", () => {
    expect(renderToStaticMarkup(<CustomerWallet {...walletProps} loading />)).toContain("Carregando clientes");
    expect(renderToStaticMarkup(<CustomerWallet {...walletProps} error="Falha" />)).toContain("Não foi possível carregar os clientes");
    expect(renderToStaticMarkup(<CustomerWallet {...walletProps} rows={[]} emptyAll />)).toContain("Nenhum cliente cadastrado");
    expect(renderToStaticMarkup(<CustomerWallet {...walletProps} rows={[]} hasFilters />)).toContain("Nenhum resultado para os filtros");
  });

  it("is presentation only: no thresholds, rankings, clocks or invented numbers", () => {
    expect(premiumSource).not.toMatch(/riskScore\s*[<>]=?/);
    expect(premiumSource).not.toMatch(/sort\([^)]*priority/);
    expect(premiumSource).not.toContain("Date.now(");
    expect(premiumSource).not.toContain("Math.random");
    expect(premiumSource).not.toContain("trpc.");
  });
});

describe("Clientes Premium V1 — page wiring", () => {
  it("is rendered only with the premium skin, keeping the legacy layout", () => {
    expect(pageSource).toContain("if (premiumSkin) {");
    expect(pageSource).toContain('<AppPageShell className="customers-page mobile-module-page');
  });

  it("counts the whole portfolio from the official list contract without repeating the scope label", () => {
    expect(premiumBranch).toContain('label: "Clientes cadastrados"');
    expect(premiumBranch).toContain('label: "Clientes em risco"');
    // F2 · Lote 4: os três totais são sempre da carteira inteira; a legenda repetida saiu (P3-4).
    expect(premiumBranch).not.toContain('note: "toda a carteira"');
    expect(pageSource).toContain('trpc.customers.page.useQuery({ page: 1, limit: 1, active: "active" }');
    expect(pageSource).toContain('trpc.customers.page.useQuery({ page: 1, limit: 1, active: "inactive" }');
    // Risk list = official operational status only.
    expect(premiumBranch).toContain('item.operationalStatus === "RISCO" || item.operationalStatus === "CRÍTICO"');
  });

  it("reuses the modules' official forms, gated by permission and module", () => {
    expect(pageSource).toContain('const canChargeCustomer = Boolean(role && can(role, "finance:update")) && servicesAvailable;');
    expect(pageSource).toContain("isOpen={chargeOpen && canChargeCustomer}");
    expect(premiumBranch).toContain("canSchedule: canCreateAppointment");
    expect(premiumBranch).toContain("canCreateOrder: canCreateOrder");
    expect(premiumBranch).toContain("canEdit: canEditCustomer");
    expect(premiumBranch).toContain('canWhatsApp: canVisitMobileRoute(role ?? null, "/whatsapp")');
    expect(premiumBranch).toContain("{sharedModals}");
  });
});

describe("Clientes Premium V1 — portfolio freshness", () => {
  it("refreshes the portfolio counts after creating or editing a customer", () => {
    expect(pageSource).toContain("trpcUtils.customers.page.invalidate()");
    expect(pageSource.match(/await refreshPortfolioReads\(\);/g)?.length).toBe(2);
  });
});
