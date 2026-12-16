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
    expect(source).toContain("if (!open) { orderDetailClosingRef.current = true; setDetailId(null); }");
  });

  it("opens all official select actions in premium and only fetches return coverage for DONE", () => {
    expect(source).toContain("if (item.nextAction.type === 'select' && (premiumSkin || item.status === 'DONE')) {");
    expect(source).toContain("openOrderDetail(item.id, trigger);");
    expect(source).toMatch(/if \(item\.nextAction\.type === 'select' && item\.status === 'DONE'\) \{\s*void utils\.serviceOrders\.returns\.fetch/);
  });

  it("restores row or primary-button focus without scrolling and falls back to search", () => {
    expect(source).toContain("orderDetailOriginRef.current = trigger ?? document.getElementById");
    expect(source).toContain("openOrderDetail(item.id, event.currentTarget)");
    expect(source).toContain("runPrimaryAction(item, event.currentTarget)");
    expect(source).toContain("onCloseAutoFocus={restoreOrderDetailFocus}");
    expect(source).toContain("if (!orderDetailClosingRef.current) return;");
    expect(source).toContain("origin.focus({ preventScroll: true })");
    expect(source).toContain('document.getElementById("service-order-search")?.focus({ preventScroll: true })');
    const detailModal = readFileSync("client/src/components/nexo-ui/DetailModal.tsx", "utf8");
    expect(detailModal).toContain("onCloseAutoFocus={onCloseAutoFocus}");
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

  it("pede confirmação antes de concluir e não conclui direto de nenhum botão", () => {
    expect(source.match(/void handleComplete\(/g)).toHaveLength(1);
    expect(source).toContain("const completionChecklistReady = benchChecklistQuery.isSuccess && !benchChecklistQuery.isFetching && !benchChecklistQuery.isError;");
    expect(source).toContain("confirmDisabled={!completionChecklistReady}");
    expect(source).toContain("onConfirm={() => { if (!completionChecklistReady) return; const id = completingId;");
    expect(source).toContain("Não foi possível consultar o checklist. Volte e tente novamente antes de concluir a O.S.");
  });
});
