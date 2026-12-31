import { transientReadOptions } from "@/lib/read-query-retry";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FinancesPage from "./FinancesPage";
import { CommercialEntitlementsProvider } from "@/lib/commercial-module-gate";
import type { TenantEntitlements } from "@/lib/commercial-navigation";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ role: "ADMIN" }) }));
vi.mock("@/hooks/useCreateFromRoute", () => ({ useCreateFromRoute: () => {} }));

const flags = vi.hoisted(() => ({ hides: true }));
vi.mock("@/lib/commercial-navigation", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/commercial-navigation")>()),
  get COMMERCIAL_NAVIGATION_HIDES_ITEMS() {
    return flags.hides;
  },
}));

const state = vi.hoisted(() => ({
  listCall: vi.fn(),
  focused: {} as any,
  list: {} as any,
  getById: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    finance: {
      charges: {
        getById: {
          useQuery: (...args: unknown[]) => {
            state.getById(...args);
            return state.focused;
          },
        },
        list: { useQuery: (...args: unknown[]) => (state.listCall(...args), state.list) },
        stats: { useQuery: () => ({ data: {} }) },
        receivedByOrigin: { useQuery: () => ({ isLoading: false, isError: false, data: undefined }) },
        pay: { useMutation: () => ({}) },
        cancel: { useMutation: () => ({}) },
      },
      operationalQueue: { useQuery: () => ({ data: [] }) },
      suspendedCharges: { useQuery: () => ({ data: [] }) },
      reconcileCharge: { useMutation: () => ({}) },
    },
    // F2 · Lote 7: próximas ações (pedidos enviados e tesouraria) sem dados neste teste.
    commerce: { salesOrders: { useQuery: () => ({ data: undefined, isSuccess: false }) } },
    treasury: { overview: { useQuery: () => ({ data: undefined, isSuccess: false }) } },
  },
}));
vi.mock("@/components/CreateChargeModal", () => ({
  CreateChargeModal: () => null,
}));
vi.mock("@/components/app-modal-system", () => ({ FormModal: () => null }));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) => (
    <button {...props}>{children}</button>
  ),
}));
vi.mock("@/components/internal-page-system", () => ({
  AppDataTable: ({ children }: any) => <table>{children}</table>,
  AppFiltersBar: ({ children }: any) => <div>{children}</div>,
  AppOperationalHeader: () => <h1>Financeiro</h1>,
  AppPageErrorState: ({ title, description }: any) => (
    <p role="alert">
      {title}
      {description}
    </p>
  ),
  AppPageLoadingState: ({ title }: any) => <p>{title}</p>,
  AppSectionBlock: ({ children, title }: any) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));
vi.mock("@/components/app-system", () => {
  const Box = ({ children }: any) => <div>{children}</div>;
  return {
    AppAlert: Box,
    AppAlertDescription: Box,
    AppField: Box,
    AppFieldGroup: Box,
    AppForm: Box,
    AppFormActions: Box,
    AppInfoCard: Box,
    AppPageShell: Box,
    AppInput: () => null,
    AppSelect: () => null,
    AppStatusBadge: ({ label }: any) => <span>{label}</span>,
    AppEmptyState: ({ title, action }: any) => <p>{title}{action}</p>,
  };
});
const entitlements = (servicesGranted: boolean): TenantEntitlements => ({
  enforcement: { active: true },
  policy: { key: "QA_RESTRICTED" },
  catalogVersion: "test",
  plan: { code: "CUSTOM", name: "Personalizado" },
  modules: [{ id: "gestao_servicos", name: "Gestão de serviços", availability: "available", routes: [], granted: servicesGranted, roleAllowed: true, allowed: servicesGranted }],
});
const render = (url: string, servicesGranted: boolean) =>
  renderToStaticMarkup(
    <CommercialEntitlementsProvider value={entitlements(servicesGranted)}>
      <Router ssrPath={url}>
        <FinancesPage />
      </Router>
    </CommercialEntitlementsProvider>
  );

/** Lote F: Financeiro sem Gestão de serviços (interruptor ligado só neste teste). */
describe("Financeiro sem Gestão de serviços: a carteira degrada e o restante continua", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flags.hides = true;
    state.focused = { data: { id: "c1", customer: { name: "Ana" }, balanceCents: 7500, status: "PENDING" } };
    state.list = { isLoading: true, data: undefined };
  });

  it("não consulta cobranças, não oferece nova cobrança e mostra o aviso com o caminho de contratação", () => {
    const html = render("/finances?chargeId=c1&action=pay", false);
    expect(state.listCall).toHaveBeenCalledWith({ page: 1, limit: 500 }, { ...transientReadOptions, enabled: false });
    expect(state.getById).toHaveBeenCalledWith({ id: "c1" }, { enabled: false, ...transientReadOptions });
    expect(html).toContain("Carteira de cobranças no módulo Gestão de serviços");
    expect(html).toContain("Ver planos");
    expect(html).toContain("Resumo financeiro");
    expect(html).toContain("Cobranças que pedem atenção");
    expect(html).not.toContain("Nova cobrança");
    expect(html).not.toContain("Cobrança selecionada");
    expect(html).not.toContain("Carregando cobranças");
  });

  it("com o módulo concedido, a tela é a de hoje", () => {
    state.list = { data: [] };
    const html = render("/finances?chargeId=c1", true);
    expect(state.listCall).toHaveBeenCalledWith({ page: 1, limit: 500 }, { ...transientReadOptions, enabled: true });
    expect(html).toContain("Cobrança selecionada");
    expect(html).not.toContain("Carteira de cobranças no módulo Gestão de serviços");
  });

  it("interruptor desligado (produção): nada muda, mesmo sem o módulo concedido", () => {
    flags.hides = false;
    state.list = { data: [] };
    const html = render("/finances?chargeId=c1", false);
    expect(state.listCall).toHaveBeenCalledWith({ page: 1, limit: 500 }, { ...transientReadOptions, enabled: true });
    expect(html).toContain("Cobrança selecionada");
  });
});
