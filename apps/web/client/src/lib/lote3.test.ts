import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fiscalChecklist, fiscalClipboardText } from "@/pages/FiscalPage";
import { healthSignals } from "./health-diagnosis";
import { ledgerAreaOf } from "./ledger-areas";
import { monthLabel, shiftMonth } from "./month-nav";
import { searchDestinations } from "./search-destinations";
import { normalizeGlobalSearchResults } from "./global-search-results";
import { serviceDuration } from "./service-duration";
import { agendaPeriodOf } from "@/components/AgendaViewSwitch";
import { withChosen } from "@/components/commerce/SearchPicker";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("Lote 3: regras de tela", () => {
  it("navega entre meses, inclusive na virada do ano", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("", 1)).toBe("");
    expect(monthLabel("2026-12")).toBe("dezembro de 2026");
  });
  it("mostra a duração como as pessoas falam", () => {
    expect(serviceDuration(45)).toBe("45 min");
    expect(serviceDuration(90)).toBe("1 h 30 min");
    expect(serviceDuration(1500)).toBe("1 dia 1 h");
    expect(serviceDuration(null)).toBeNull();
  });
  it("o item escolhido nunca some da lista quando a busca muda", () => {
    const chosen = { value: "a", label: "Escolhido" };
    expect(withChosen([{ value: "b", label: "Outro" }], [chosen])).toEqual([chosen, { value: "b", label: "Outro" }]);
    expect(withChosen([chosen], [chosen, undefined])).toEqual([chosen]);
  });
});

describe("Saúde financeira: sinais", () => {
  const row = { currency: "BRL", receivedCents: 1000, expensesCents: 400, recordedResultCents: 600, openCents: 0, overdueCents: 0 };
  it("só afirma o que os números mostram", () => {
    expect(healthSignals(row).map(s => s.key)).toEqual(["ok"]);
    expect(healthSignals({ ...row, recordedResultCents: -1, overdueCents: 50, openCents: 100 }).map(s => s.key)).toEqual(["result", "overdue"]);
    expect(healthSignals({ ...row, expensesCents: 0 }).map(s => s.key)).toEqual(["expenses"]);
  });
  it("sem movimento ou sem dado, não inventa diagnóstico", () => {
    expect(healthSignals({ ...row, receivedCents: 0, expensesCents: 0, recordedResultCents: 0 })).toEqual([]);
    expect(healthSignals({ currency: "BRL", receivedCents: null, expensesCents: null, recordedResultCents: null, openCents: null, overdueCents: null })).toEqual([]);
  });
});

describe("Fiscal: preparo", () => {
  const draft = { customer: { name: "Ana", cpfCnpj: null }, serviceOrderId: null, description: "Pintura da sala", amountCents: 15000, currency: "BRL" };
  it("aponta o que falta e nunca diz que a nota foi emitida", () => {
    expect(fiscalChecklist(draft).filter(item => !item.ready).map(item => item.key)).toEqual(["document"]);
    expect(fiscalClipboardText(draft)).toContain("CPF/CNPJ: não informado");
    expect(read("../pages/FiscalPage.tsx")).toContain("Emissão fiscal indisponível");
  });
});

describe("Conciliação em áreas", () => {
  it("todo atalho da conferência mensal abre a área que tem a seção", () => {
    const anchors = [...read("../pages/FinanceReviewSection.tsx").matchAll(/"(#[a-z-]+)"/g)].map(match => match[1]);
    expect(anchors.length).toBeGreaterThan(3);
    for (const anchor of anchors) expect(ledgerAreaOf(anchor)).not.toBeNull();
    expect(ledgerAreaOf("#toString")).toBeNull();
  });
});

describe("Agenda e Calendário", () => {
  it("a Lista abre no período que o Calendário mostra agora", () => {
    expect(["timeGridDay", "timeGridWeek", "dayGridMonth"].map(agendaPeriodOf)).toEqual(["day", "week", "month"]);
    expect(read("../pages/CalendarPage.tsx")).toContain("day={shownDay}");
  });
});

describe("Busca universal", () => {
  it("leva às páginas e formulários que o papel pode abrir", () => {
    expect(searchDestinations("fornecedores", "ADMIN", null).map(item => item.route)).toEqual(["/purchases"]);
    expect(searchDestinations("fornecedores", "STAFF", null)).toEqual([]);
    expect(searchDestinations("saude", "ADMIN", null).map(item => item.label)).toContain("Saúde financeira");
    expect(searchDestinations("novo cliente", "STAFF", null).map(item => item.route)).toEqual(["/customers?action=create"]);
    expect(searchDestinations("a", "ADMIN", null)).toEqual([]);
  });
  it("agrupa os novos tipos e respeita o papel", () => {
    const payload = { ok: true, data: {
      customers: [], serviceOrders: [],
      products: [{ id: "p1", name: "Filtro", sku: "FLT-01" }],
      services: [{ id: "s1", name: "Revisão", code: "REV" }],
      charges: [{ id: "c1", status: "OVERDUE", amountCents: 1000, currency: "BRL", customerName: "Ana", serviceOrderTitle: null }],
      unavailable: ["products", "outra"],
    } };
    const admin = normalizeGlobalSearchResults(payload, "ADMIN");
    expect(admin.results.map(item => item.route)).toEqual(["/finances?chargeId=c1", "/service-catalog?q=REV", "/inventory?q=FLT-01"]);
    expect(admin.results[0].subtitle).toBe("Vencida");
    expect(admin.unavailable).toEqual(["produtos"]);
    expect(normalizeGlobalSearchResults(payload, "STAFF").results.some(item => item.type === "charge" || item.type === "product")).toBe(false);
  });
});
