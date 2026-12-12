import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const orders = readFileSync(new URL("./ServiceOrdersPage.tsx", import.meta.url), "utf8");
const agenda = readFileSync(new URL("./AppointmentsPage.tsx", import.meta.url), "utf8");
const catalog = readFileSync(new URL("./ServiceCatalogPage.tsx", import.meta.url), "utf8");

describe("Premium service workspace", () => {
  it("labels orders by the official portfolio scope and keeps execution contracts", () => {
    expect(orders).toContain('note={urlCustomerId || urlServiceOrderId || urlAppointmentId ? "Recorte" : "Carteira total"}');
    expect(orders).toContain("Total da carteira, em todas as páginas.");
    expect(orders).toContain("Total no recorte desta rota.");
    expect(orders).toContain("const metricScope = { page: 1, limit: 1, id: urlServiceOrderId || undefined, appointmentId: urlAppointmentId || undefined, customerId: urlCustomerId || undefined }");
    for (const filter of ["open", "in_progress", "overdue", "done"]) {
      expect(orders).toContain('trpc.serviceOrders.page.useQuery({ ...metricScope, operationalFilter: "' + filter + '" }, metricOptions)');
    }
    expect(orders).toContain('query.isError ? "Indisponível" : !query.isSuccess || query.isFetching ? "…" : String(query.data.meta.total)');
    expect(orders).not.toContain('pageCountsReady ? metric.value : "—"');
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
