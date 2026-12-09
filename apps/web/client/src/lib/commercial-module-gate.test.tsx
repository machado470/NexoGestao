/**
 * Lote F: o gate das seções que consultam outro módulo.
 *
 * Com o interruptor da navegação desligado (hoje), todo módulo está disponível e nada muda.
 * Os testes de componente ligam o interruptor só aqui (mock) para provar a degradação.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantEntitlements } from "./commercial-navigation";

const flags = vi.hoisted(() => ({ hides: true }));
vi.mock("./commercial-navigation", async importOriginal => ({
  ...(await importOriginal<typeof import("./commercial-navigation")>()),
  get COMMERCIAL_NAVIGATION_HIDES_ITEMS() {
    return flags.hides;
  },
}));

const calls = vi.hoisted(() => ({
  reservations: vi.fn(),
  operationalSummary: vi.fn(),
  stockAging: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    commerce: {
      reservations: { useQuery: (...args: unknown[]) => (calls.reservations(...args), { data: { items: [] }, refetch: () => undefined }) },
      products: { useQuery: () => ({ data: { items: [] } }) },
      reserve: { useMutation: () => ({}) },
      consumeReservation: { useMutation: () => ({}) },
      releaseReservation: { useMutation: () => ({}) },
      stockAging: { useQuery: (...args: unknown[]) => (calls.stockAging(...args), { data: undefined }) },
      productCategories: { useQuery: () => ({ data: [] }) },
      productBrands: { useQuery: () => ({ data: [] }) },
    },
    people: {
      operationalSummary: { useQuery: (...args: unknown[]) => (calls.operationalSummary(...args), { data: { people: [{ personId: "p1", loadStatus: "OVERLOADED" }] } }) },
    },
  },
}));

import { CommercialEntitlementsProvider, isModuleFeatureAvailable } from "./commercial-module-gate";
import { ServiceOrderMaterials } from "@/components/ServiceOrderMaterials";
import { PersonAssignmentWarning } from "@/components/PersonAssignmentWarning";

const entitlements = (granted: Record<string, boolean>, active = true): TenantEntitlements => ({
  enforcement: { active },
  policy: { key: active ? "QA_RESTRICTED" : "LEGACY_FULL_ACCESS" },
  catalogVersion: "test",
  plan: { code: "FREE", name: "Free" },
  modules: Object.entries(granted).map(([id, isGranted]) => ({
    id, name: id, availability: "available", routes: [], granted: isGranted, roleAllowed: true, allowed: isGranted,
  })),
});

const withEntitlements = (value: TenantEntitlements | null, node: React.ReactNode) =>
  renderToStaticMarkup(<CommercialEntitlementsProvider value={value}>{node}</CommercialEntitlementsProvider>);

describe("isModuleFeatureAvailable (regra pura)", () => {
  const denied = entitlements({ estoque_produtos: false, gestao_equipe: false, gestao_servicos: false });

  it("interruptor desligado (padrão de produção): todo módulo disponível, mesmo não concedido", () => {
    for (const id of ["estoque_produtos", "gestao_equipe", "gestao_servicos"] as const) {
      expect(isModuleFeatureAvailable(id, denied, false)).toBe(true);
    }
  });

  it("interruptor ligado, mas a API não aplica restrições: disponível", () => {
    expect(isModuleFeatureAvailable("estoque_produtos", entitlements({ estoque_produtos: false }, false), true)).toBe(true);
  });

  it("falha aberta: sem direitos lidos ou módulo ausente do catálogo, disponível", () => {
    expect(isModuleFeatureAvailable("estoque_produtos", null, true)).toBe(true);
    expect(isModuleFeatureAvailable("estoque_produtos", entitlements({ gestao_equipe: false }), true)).toBe(true);
  });

  it("interruptor ligado e API aplicando: segue o direito concedido", () => {
    expect(isModuleFeatureAvailable("estoque_produtos", denied, true)).toBe(false);
    expect(isModuleFeatureAvailable("estoque_produtos", entitlements({ estoque_produtos: true }), true)).toBe(true);
  });
});

describe("degradação das seções (interruptor ligado só neste teste)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    flags.hides = true;
  });

  it("OS sem Estoque: a seção de materiais some e não consulta a API", () => {
    const html = withEntitlements(entitlements({ estoque_produtos: false }), <ServiceOrderMaterials serviceOrderId="os-1" status="OPEN" />);
    expect(html).toBe("");
    expect(calls.reservations).not.toHaveBeenCalled();
  });

  it("OS com Estoque concedido: a seção consulta as reservas como hoje", () => {
    withEntitlements(entitlements({ estoque_produtos: true }), <ServiceOrderMaterials serviceOrderId="os-1" status="OPEN" />);
    expect(calls.reservations).toHaveBeenCalledWith({ serviceOrderId: "os-1" }, expect.anything());
  });

  it("sem Gestão de equipe: o aviso de carga não consulta nem aparece; a atribuição segue", () => {
    const html = withEntitlements(entitlements({ gestao_equipe: false }), <PersonAssignmentWarning personId="p1" />);
    expect(html).toBe("");
    expect(calls.operationalSummary).toHaveBeenCalledWith(undefined, expect.objectContaining({ enabled: false }));
  });

  it("com Gestão de equipe: o aviso aparece como hoje", () => {
    const html = withEntitlements(entitlements({ gestao_equipe: true }), <PersonAssignmentWarning personId="p1" />);
    expect(calls.operationalSummary).toHaveBeenCalledWith(undefined, expect.objectContaining({ enabled: true }));
    expect(html).toContain("Pessoa com carga operacional alta");
  });

  it("interruptor desligado: mesmo sem o módulo concedido, tudo funciona como hoje", () => {
    flags.hides = false;
    withEntitlements(entitlements({ estoque_produtos: false, gestao_equipe: false }), (
      <>
        <ServiceOrderMaterials serviceOrderId="os-1" status="OPEN" />
        <PersonAssignmentWarning personId="p1" />
      </>
    ));
    expect(calls.reservations).toHaveBeenCalled();
    expect(calls.operationalSummary).toHaveBeenCalledWith(undefined, expect.objectContaining({ enabled: true }));
  });

  it("fora do layout (sem provedor): disponível", () => {
    renderToStaticMarkup(<ServiceOrderMaterials serviceOrderId="os-1" status="OPEN" />);
    expect(calls.reservations).toHaveBeenCalled();
  });
});
