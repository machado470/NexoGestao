import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("client/src/pages/ServiceOrdersPage.tsx", "utf8");
const css = readFileSync("client/src/index.css", "utf8");

describe("ServiceOrders Premium V1 presentation contract", () => {
  it("reuses the premium visual kit without removing the legacy page", () => {
    expect(source).toContain('data-orders={premiumSkin ? "premium" : undefined}');
    expect(source).toContain("nexo-dash-hero");
    expect(source).toContain("<MetricCard");
    expect(source).toContain("<DetailModal");
    expect(source).toContain("<MobileModuleHeader");
    expect(source).toContain("<AppOperationalHeader");
    expect(css).toContain('[data-orders="premium"]');
  });

  it("reads authoritative totals independently of list pagination and filters", () => {
    expect(source).toContain("const metricScope = { page: 1, limit: 1, id: urlServiceOrderId || undefined, appointmentId: urlAppointmentId || undefined, customerId: urlCustomerId || undefined }");
    for (const filter of ["open", "in_progress", "overdue", "done"]) {
      expect(source).toContain('trpc.serviceOrders.page.useQuery({ ...metricScope, operationalFilter: "' + filter + '" }, metricOptions)');
    }
    expect(source).toContain('enabled: premiumSkin && Boolean(role && can(role, "orders:read"))');
    expect(source).toContain("String(query.data.meta.total)");
    expect(source).toContain('query.isError ? "Indisponível"');
    expect(source).toContain("utils.serviceOrders.page.invalidate()");
  });

  it("keeps the detail target explicit and does not render another order after filtering", () => {
    expect(source).toContain("setDetailId(id)");
    expect(source).toContain("selectedOrder?.id === detailId && selectedOrderId === detailId");
    expect(source).toContain("detailMatches ? orderDetail");
    expect(source).toContain("A ordem selecionada não está disponível no resultado atual.");
    expect(source).toContain("if (!open) setDetailId(null)");
  });

  it("reuses the official operational forms and execution actions", () => {
    for (const component of ["CreateServiceOrderModal", "EditServiceOrderModal", "ServiceOrderMaterials", "ServiceOrderEvidence", "ServiceOrderChecklist", "ServiceOrderAcceptance", "ServiceOrderReturns", "EntityTimelineCard"]) {
      expect(source).toContain("<" + component);
    }
    expect(source).toContain("trpc.executions.start.useMutation()");
    expect(source).toContain("trpc.executions.complete.useMutation()");
    expect(source).toContain("settlement.dialogs");
    expect(source).toContain('can(role, "orders:create")');
    expect(source).toContain('can(role, "orders:update")');
  });
});
