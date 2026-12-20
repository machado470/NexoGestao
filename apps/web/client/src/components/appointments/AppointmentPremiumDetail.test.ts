import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { appointmentOrderState, splitAppointmentHistory, type DetailHistoryEvent } from "./AppointmentPremiumDetail";

describe("Agenda V2-04 detail scope", () => {
  it("does not treat an incomplete or mismatched order response as no linkage", () => {
    expect(appointmentOrderState(undefined,"a")).toEqual({state:"unknown"});
    expect(appointmentOrderState({items:[],meta:{total:0}},"a")).toEqual({state:"none"});
    expect(appointmentOrderState({items:[],meta:{total:1}},"a")).toEqual({state:"unknown"});
    expect(appointmentOrderState({items:[{id:"o",appointmentId:"b"}],meta:{total:1}},"a")).toEqual({state:"unknown"});
    expect(appointmentOrderState({items:[{id:"o",appointmentId:"a"}],meta:{total:1}},"a")).toMatchObject({state:"linked",order:{id:"o"}});
  });
  it("separates exact appointment events from customer context", () => {
    const event = (id:string, entity:DetailHistoryEvent["entity"]): DetailHistoryEvent => ({id,title:null,description:null,actor:null,occurredAt:"2026-12-13T12:00:00Z",entity});
    const events = [event("one",{type:"appointment",id:"a"}),event("two",{type:"appointment",id:"b"}),event("three",{type:"charge",id:"a"}),event("four",null)];
    expect(splitAppointmentHistory(events,"a").direct.map(e=>e.id)).toEqual(["one"]);
    expect(splitAppointmentHistory(events,"a").context.map(e=>e.id)).toEqual(["two","three","four"]);
  });
  it("uses scoped linkage, preserves role and version checks, and restores focus only on real close", () => {
    const source=readFileSync(new URL("../../pages/AppointmentsPage.tsx",import.meta.url),"utf8");
    expect(source).toContain("appointmentId: selected?.id || undefined, page: 1, limit: 2");
    expect(source).toContain('detailOrder.state === "none" && canCreateOrder');
    expect(source).toContain("onCloseAutoFocus={restoreAppointmentDetailFocus}");
    expect(source).toContain("if (!detailClosingRef.current) return;");
    expect(source).toContain("expectedUpdatedAt: appointment?.updatedAt");
    expect(source).toContain('setCancelFollowing(selected.item)');
  });
});
