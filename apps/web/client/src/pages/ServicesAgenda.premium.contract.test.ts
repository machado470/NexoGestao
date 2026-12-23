import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const orders = readFileSync(new URL("./ServiceOrdersPage.tsx", import.meta.url), "utf8");
const agenda = readFileSync(new URL("./AppointmentsPage.tsx", import.meta.url), "utf8");
const catalog = readFileSync(new URL("./ServiceCatalogPage.tsx", import.meta.url), "utf8");

describe("Premium service workspace", () => {
  it("labels orders by the official portfolio scope and keeps execution contracts", () => {
    // F2 · Lote 4: a legenda só aparece quando o recorte difere do total.
    expect(orders).toContain('note={urlCustomerId || urlServiceOrderId || urlAppointmentId ? "Filtrado" : undefined}');
    expect(orders).toContain("Total da carteira, em todas as páginas.");
    expect(orders).toContain("Total com os filtros atuais.");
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
    expect(agenda).toContain("agenda-workspace");
    expect(agenda).toContain("useMobileDetailNavigation");
    expect(agenda).toContain("organizationDayRange");
    expect(agenda).toContain("<CreateServiceOrderModal");
    expect(agenda).toContain("Cancelar esta e as próximas visitas?");
  });
  it("keeps premium agenda rows readable at narrow widths without an auto-sized content column", () => {
    const rowStart = agenda.indexOf('className={cn("module-list-item module-appointment-row');
    expect(rowStart).toBeGreaterThan(-1);
    const rowClass = agenda.slice(rowStart, agenda.indexOf("\n", rowStart));
    expect(rowClass).toContain("grid-cols-1 gap-2");
    expect(rowClass).toContain("agenda-appointment-card");
    expect(rowClass).not.toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(rowClass).toContain('lg:grid-cols-[minmax(130px,160px)_minmax(0,1fr)_minmax(120px,160px)_auto]');
    expect(agenda).toContain("agenda-appointment-time flex min-w-0 flex-wrap");
    expect(agenda).toContain("agenda-appointment-actions");
    const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
    expect(css).toContain("@container agenda-page (min-width: 850px)");
    expect(css).toContain("@container agenda-page (min-width: 1170px)");
    expect(css).toContain("@container agenda-content (min-width: 480px)");
    expect(css).toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr)");
    expect(css).toContain('[data-agenda="premium"] .agenda-appointment-card');
    expect(agenda).toContain('hasTodayAppointments={todayTotal.isSuccess && !todayTotal.isError && !todayTotal.isFetching');
    expect(agenda).toContain('selectedPersonId={responsibleFilter}');
    expect(agenda).toContain("aria-pressed={active}");
  });
  it("labels catalog metrics by scope and keeps official prices and permissions", () => {
    expect(catalog).toContain("Total filtrado");
    expect(catalog).toContain("Catálogo inteiro");
    expect(catalog).toContain('list.isSuccess && !list.isFetching && !list.isError');
    expect(catalog).toContain('can(role, "catalog:manage")');
    expect(catalog).toContain("formatRecordedMoney");
    expect(catalog).toContain("Preços são referências.");
    expect(catalog).toContain("<CatalogPhoto");
    expect(catalog).toContain("<History");
  });
});
