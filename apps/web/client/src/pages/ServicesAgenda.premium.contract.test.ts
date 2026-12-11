import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const orders = readFileSync(new URL("./ServiceOrdersPage.tsx", import.meta.url), "utf8");
const agenda = readFileSync(new URL("./AppointmentsPage.tsx", import.meta.url), "utf8");
const catalog = readFileSync(new URL("./ServiceCatalogPage.tsx", import.meta.url), "utf8");

describe("Premium service workspace", () => {
  it("labels orders by the filtered page and keeps execution contracts", () => {
    expect(orders).toContain("Página filtrada atual");
    expect(orders).toContain('pageCountsReady ? metric.value : "—"');
    expect(orders).toContain("2xl:grid-cols-[minmax(0,1.1fr)");
    for (const marker of ["<ServiceOrderMaterials", "<ServiceOrderChecklist", "<ServiceOrderEvidence", "<ServiceOrderAcceptance", "<ServiceOrderReturns", "useChargeSettlement", "getChargeUnavailableReason", "<CreateServiceOrderModal", "<EditServiceOrderModal"]) expect(orders).toContain(marker);
  });
  it("uses the factual agenda counts and preserves mobile and linked-order behavior", () => {
    expect(agenda).toContain('premiumSkin ? "Nesta página" : "Total no escopo"');
    expect(agenda).toContain("Registros carregados na página");
    expect(agenda).toContain("2xl:grid-cols-[minmax(130px,160px)");
    expect(agenda).toContain("useMobileDetailNavigation");
    expect(agenda).toContain("organizationDayRange");
    expect(agenda).toContain("<CreateServiceOrderModal");
    expect(agenda).toContain("Cancelar esta e as próximas visitas?");
  });
  it("labels catalog metrics by scope and keeps official prices and permissions", () => {
    expect(catalog).toContain("Total filtrado");
    expect(catalog).toContain("Nesta página");
    expect(catalog).toContain('list.isSuccess && !list.isFetching && !list.isError');
    expect(catalog).toContain('can(role, "catalog:manage")');
    expect(catalog).toContain("formatRecordedMoney");
    expect(catalog).toContain("Preços são referências.");
    expect(catalog).toContain("<CatalogPhoto");
    expect(catalog).toContain("<History");
  });
});
