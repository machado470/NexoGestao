import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/trpc", () => ({trpc:{}}));
import { reviewCheck } from "./FinanceReviewSection";
import { agendaReceivables } from "./ReceivablesAgenda";

describe("V9 — preparação operacional", () => {
  it("não confunde ausência de resposta com ausência de pendências", () => {
    for (const count of [undefined, null, NaN, -1, 0.5]) expect(reviewCheck("Teste","#x",count,"registros").state).toBe("unknown");
    expect(reviewCheck("Teste","#x",0,"registros").state).toBe("clear");
    expect(reviewCheck("Teste","#x",1,"registros").state).toBe("review");
  });
  it("agenda preserva status oficial, ordena vencimentos sem alterar a carteira e exclui quitadas/canceladas", () => {
    const items = [{id:"a",status:"PENDING",dueDate:"2026-12-20"},{id:"b",status:"PAID",dueDate:"2026-12-10"},{id:"c",status:"OVERDUE",dueDate:"2026-12-01"},{id:"d",status:"CANCELED"},{id:"e",status:"PENDING"}];
    expect(agendaReceivables(items).map(x=>x.id)).toEqual(["c","a","e"]);
    expect(items.map(x=>x.id)).toEqual(["a","b","c","d","e"]);
  });
});
